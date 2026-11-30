import {Router} from 'express';
import multer from 'multer';
import {randomUUID} from 'node:crypto';
import {ApiError} from '../errors.js';
import {metadataSchema, projectSchema, validate} from '../schemas.js';
import {validateAudio} from '../services/media.js';

function deviceImage({buffer: bytes}) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return {bytes, mimeType: 'image/png'};
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return {bytes, mimeType: 'image/jpeg'};
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return {bytes, mimeType: 'image/webp'};
  throw new ApiError(415, 'MODEL_IMAGE_TYPE', 'Upload a JPEG, PNG or WebP room photo.');
}

export function workspaceRoutes({config, photos, store, model, telemetry, readAudio = validateAudio}) {
  const router = Router(); let active = false;
  // Authentication runs before multipart parsing; only one bounded upload is active.
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: 10 * 1024 * 1024, files: 4, fields: 1, fieldSize: 12000, parts: 6}}).fields([{name: 'audio', maxCount: 1}, {name: 'photo', maxCount: 3}]);
  const uploadAudio = (req, res, next) => {
    if (active) return next(new ApiError(429, 'ANALYSIS_BUSY', 'Another analysis is running. Try again shortly.'));
    if (!config.model?.enabled || !config.databaseEnabled) return next(new ApiError(503, 'ANALYSIS_NOT_CONFIGURED', 'Room analysis is not configured yet.'));
    active = true; let released = false;
    req.releaseAnalysis = () => {if (!released) {released = true; active = false;}};
    res.once('close', req.releaseAnalysis);
    upload(req, res, error => {
      if (error) {req.releaseAnalysis(); return next(new ApiError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_UPLOAD', 'Choose up to three device photos (7 MB each) and an optional voice memo under 10 MB.'));}
      next();
    });
  };
  // Keep the request open for request-based Cloud Run CPU while both calls run.
  router.post('/analyses', uploadAudio, async (req, res) => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 100000);
    const cancel = () => {if (!res.writableFinished) controller.abort();}; res.once('close', cancel);
    try {
      let metadata; try {metadata = JSON.parse(req.body?.metadata);} catch {throw new ApiError(400, 'INVALID_METADATA', 'Choose a room photo first.');}
      metadata = validate(metadataSchema, metadata);
      const selection = metadata.photoSelection;
      const uploads = req.files?.photo || [];
      const audioFile = req.files?.audio?.[0];
      if (Boolean(metadata.audio) !== Boolean(audioFile)) throw new ApiError(400, 'INVALID_AUDIO', 'Attach the selected voice memo again.');
      if (selection.sessionId ? uploads.length > 0 : uploads.length !== selection.itemIds.length) throw new ApiError(400, 'INVALID_PHOTOS', 'Choose one photo source per analysis.');
      const audio = audioFile ? await readAudio(audioFile) : null;
      const images = []; let total = 0;
      for (const [index, id] of selection.itemIds.entries()) {
        if (controller.signal.aborted) throw new ApiError(504, 'ANALYSIS_TIMEOUT', 'Analysis took too long or was canceled. Try again.');
        const image = selection.sessionId ? await photos.image(req.user.uid, selection.sessionId, id) : deviceImage(uploads[index]);
        if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(image.mimeType)) throw new ApiError(415, 'MODEL_IMAGE_TYPE', 'Select JPEG, PNG, WebP, HEIC or HEIF room photos for analysis.');
        total += image.bytes.length;
        if (image.bytes.length > 7 * 1024 * 1024 || total > 24 * 1024 * 1024) throw new ApiError(413, 'MODEL_IMAGE_LIMIT', 'Select fewer or smaller room photos (7 MB each, 24 MB total).');
        const view = metadata.photoSelection.views?.find(view => view.id === id);
        images.push({id, ...image, ...(view ? {wall:view.wall} : {})});
      }
      if (controller.signal.aborted) throw new ApiError(504, 'ANALYSIS_TIMEOUT', 'The request was canceled. Try again.');
      await store.reserveAnalysis(req.user.uid);
      const {photo, voice} = await telemetry.withGeminiCalls(req, async recordCall => {
        const photo = await model.photo(images, controller.signal, req.requestId, recordCall);
        const voice = audio ? await model.audio(audio, controller.signal, req.requestId, recordCall) :
          {transcript: '', goals: [], retain: [], changes: [], priorities: [], measurements: []};
        if (audio && !voice.transcript.trim()) throw new ApiError(422, 'NO_SPEECH', 'No clear speech was heard. Remove the memo or record it again.');
        if (metadata.goal) voice.goals = [metadata.goal, ...voice.goals.filter(goal => goal !== metadata.goal)].slice(0, 30);
        return {photo, voice};
      });
      const analysis = {id: randomUUID(), status: 'completed', photo, ...(metadata.photoSelection.views?.length ? {photoViews:metadata.photoSelection.views} : {}), audio: voice, model: config.model.name, createdAt: new Date().toISOString()};
      await store.saveAnalysis(req.user.uid, analysis);
      await telemetry.event('analysis_completed', telemetry.context(req), {photo_count: images.length});
      res.status(201).json({analysis});
    } finally {clearTimeout(timer); res.off('close', cancel); req.releaseAnalysis(); for (const file of Object.values(req.files || {}).flat()) file.buffer = null;}
  });
  router.get('/analyses/:id', async (req, res) => res.json({analysis: await store.getAnalysis(req.user.uid, req.params.id)}));
  // Persistence methods derive paths from verified identity on every operation.
  router.get('/projects', async (req, res) => res.json({projects: await store.list(req.user.uid)}));
  router.get('/projects/:id', async (req, res) => {
    const project = await store.get(req.user.uid, req.params.id);
    await telemetry.event('project_opened', telemetry.context(req)); res.json({project});
  });
  for (const method of ['post', 'patch']) router[method](method === 'post' ? '/projects' : '/projects/:id', async (req, res) => {
    const body = validate(projectSchema, req.body);
    const project = await store.save(req.user.uid, req.params.id, body);
    await telemetry.event('project_saved', telemetry.context(req), {has_analysis: body.review ? 1 : 0, operation: method === 'post' ? 'create' : 'update'});
    res.status(method === 'post' ? 201 : 200).json({project});
  });
  router.delete('/projects/:id', async (req, res) => {await store.remove(req.user.uid, req.params.id); await telemetry.event('project_deleted', telemetry.context(req)); res.status(204).end();});
  return router;
}
