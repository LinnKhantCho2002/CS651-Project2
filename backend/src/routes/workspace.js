import {Router} from 'express';
import multer from 'multer';
import {randomUUID} from 'node:crypto';
import {ApiError} from '../errors.js';
import {metadataSchema, projectSchema, validate} from '../schemas.js';
import {validateAudio} from '../services/media.js';

export function workspaceRoutes({config, photos, store, model, telemetry, requirementsAgent, readAudio = validateAudio}) {
  const router = Router(); let active = false;
  // Authentication runs before multipart parsing; only one bounded upload is active.
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: 10 * 1024 * 1024, files: 1, fields: 1, fieldSize: 12000, parts: 2}}).single('audio');
  const uploadAudio = (req, res, next) => {
    if (active) return next(new ApiError(429, 'ANALYSIS_BUSY', 'Another analysis is running. Try again shortly.'));
    if (!config.model?.enabled || !config.databaseEnabled) return next(new ApiError(503, 'ANALYSIS_NOT_CONFIGURED', 'Room analysis is not configured yet.'));
    active = true; let released = false;
    req.releaseAnalysis = () => {if (!released) {released = true; active = false;}};
    res.once('close', req.releaseAnalysis);
    upload(req, res, error => {
      if (error) {req.releaseAnalysis(); return next(new ApiError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_UPLOAD', 'Use one voice recording under 10 MB and the selected room photos.'));}
      next();
    });
  };
  // Keep the request open for request-based Cloud Run CPU while both calls run.
  router.post('/analyses', uploadAudio, async (req, res) => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 100000);
    const cancel = () => {if (!res.writableFinished) controller.abort();}; res.once('close', cancel);
    try {
      let metadata; try {metadata = JSON.parse(req.body?.metadata);} catch {throw new ApiError(400, 'INVALID_METADATA', 'Choose room photos and record a voice brief first.');}
      metadata = validate(metadataSchema, metadata);
      const audio = await readAudio(req.file), images = []; let total = 0;
      for (const id of metadata.photoSelection.itemIds) {
        if (controller.signal.aborted) throw new ApiError(504, 'ANALYSIS_TIMEOUT', 'Analysis took too long or was canceled. Try again.');
        const image = await photos.image(req.user.uid, metadata.photoSelection.sessionId, id);
        if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(image.mimeType)) throw new ApiError(415, 'MODEL_IMAGE_TYPE', 'Select JPEG, PNG, WebP, HEIC or HEIF room photos for analysis.');
        total += image.bytes.length;
        if (image.bytes.length > 7 * 1024 * 1024 || total > 24 * 1024 * 1024) throw new ApiError(413, 'MODEL_IMAGE_LIMIT', 'Select fewer or smaller room photos (7 MB each, 24 MB total).');
        images.push({id, ...image});
      }
      if (controller.signal.aborted) throw new ApiError(504, 'ANALYSIS_TIMEOUT', 'The request was canceled. Try again.');
      await store.reserveAnalysis(req.user.uid);
      const photo = await model.photo(images, controller.signal, req.requestId);
      const voice = await model.audio(audio, controller.signal, req.requestId);
      if (!voice.transcript.trim()) throw new ApiError(422, 'NO_SPEECH', 'No clear speech was heard. Record your room goals again.');
      const analysis = {id: randomUUID(), status: 'completed', photo, audio: voice, model: config.model.name, createdAt: new Date().toISOString()};
      await store.saveAnalysis(req.user.uid, analysis);
      await telemetry.event('analysis_completed', telemetry.context(req), {photo_count: images.length});
      res.status(201).json({analysis});
    } finally {clearTimeout(timer); res.off('close', cancel); req.releaseAnalysis(); if (req.file) req.file.buffer = null;}
  });
  router.get('/analyses/:id', async (req, res) => res.json({analysis: await store.getAnalysis(req.user.uid, req.params.id)}));
  // Persistence methods derive paths from verified identity on every operation.
  router.get('/projects', async (req, res) => res.json({projects: await store.list(req.user.uid)}));
  router.get('/projects/:id', async (req, res) => {
    const project = await store.get(req.user.uid, req.params.id);
    await telemetry.event('project_opened', telemetry.context(req)); res.json({project});
  });
  router.post('/projects/:id/requirements', async (req, res) => {
    const existing = await store.get(req.user.uid, req.params.id);
    if (!existing.review) throw new ApiError(422, 'REVIEW_REQUIRED', 'Review the room analysis before generating requirements.');
    const requirements = await requirementsAgent.run(existing);
    const {id, updatedAt, ...body} = existing;
    const project = await store.save(req.user.uid, id, {...body, requirements});
    await telemetry.event('requirements_generated', telemetry.context(req), {status: requirements.status});
    res.json({project});
  });
  for (const method of ['post', 'patch']) router[method](method === 'post' ? '/projects' : '/projects/:id', async (req, res) => {
    const body = validate(projectSchema, req.body);
    const project = await store.save(req.user.uid, req.params.id, body);
    await telemetry.event('project_saved', telemetry.context(req), {has_analysis: Boolean(body.review), operation: method === 'post' ? 'create' : 'update'});
    res.status(method === 'post' ? 201 : 200).json({project});
  });
  router.delete('/projects/:id', async (req, res) => {await store.remove(req.user.uid, req.params.id); await telemetry.event('project_deleted', telemetry.context(req)); res.status(204).end();});
  return router;
}
