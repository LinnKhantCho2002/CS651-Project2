import {track} from './telemetry.js';
import {apiRequest} from './auth.jsx';
import {validPlacement, validRoom, validDoor, layoutSignature} from './room-layout.js';

// Client limits are usability guards. The backend must independently enforce them.
export const mediaLimits = {maxDurationMs: 120_000, minDurationMs: 1_000, maxAudioBytes: 10 * 1024 * 1024};
const segment = value => encodeURIComponent(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const number = value => Number.isFinite(value);
const strings = value => Array.isArray(value) && value.every(text);
const invalid = () => new Error('The server returned incomplete room information. Please try again.');
const voiceKeys = ['goals', 'retain', 'changes', 'priorities', 'measurements'];

// Copy only documented fields; unknown response properties never go back in a save.
function readInventory(items) {
  if (!Array.isArray(items) || items.length > 100) throw invalid();
  const ids = new Set();
  return items.map(item => {
    if (!object(item) || !text(item.id) || !item.id || ids.has(item.id) || !text(item.name) ||
        !text(item.observation) || !strings(item.sourcePhotoIds) || !text(item.uncertainty)) throw invalid();
    ids.add(item.id);
    const {id, name, observation, sourcePhotoIds, uncertainty, placement, dimensions} = item;
    if (placement != null && !validPlacement(placement)) throw invalid();
    if (dimensions != null && (!object(dimensions) || ![dimensions.width, dimensions.depth].every(n => number(n) && n > 0 && n <= 20) || typeof dimensions.confirmed !== 'boolean')) throw invalid();
    return {id, name, observation, sourcePhotoIds: [...sourcePhotoIds], uncertainty,
      placement: placement ? {x: placement.x, y: placement.y, width: placement.width, depth: placement.depth, angle: placement.angle} : null,
      ...(dimensions ? {dimensions: {width: dimensions.width, depth: dimensions.depth, confirmed: dimensions.confirmed}} : {})};
  });
}
function readVoice(value) {
  if (!object(value) || !text(value.transcript) || !voiceKeys.every(key => strings(value[key]))) throw invalid();
  return {transcript: value.transcript, ...Object.fromEntries(voiceKeys.map(key => [key, value[key]]))};
}
function readRequirements(value) {
  if (!object(value) || value.version !== 1 || !['ready', 'needs_resolution'].includes(value.status)) throw invalid();
  const readItems = (items, conflict = false) => {
    if (!Array.isArray(items) || items.length > 100) throw invalid();
    return items.map(item => {
      if (!object(item) || !text(item.id) || !item.id || !text(conflict ? item.message : item.statement) || !strings(item.sourcePaths) || !item.sourcePaths.length) throw invalid();
      return conflict ? {id: item.id, message: item.message, sourcePaths: [...item.sourcePaths], resolution: item.resolution} : {id: item.id, statement: item.statement, sourcePaths: [...item.sourcePaths]};
    });
  };
  const conflicts = readItems(value.conflicts, true);
  if (!conflicts.every(item => item.resolution === 'user_review_required') || (value.status === 'ready' && conflicts.length)) throw invalid();
  return {version: 1, status: value.status, constraints: readItems(value.constraints), mustHaves: readItems(value.mustHaves), preferences: readItems(value.preferences), conflicts};
}

// Validate response boundaries before displaying or loading a server-supplied layout.
export function readAnalysis(value) {
  if (!object(value) || !text(value.id) || !value.id || value.status !== 'completed' ||
      !object(value.photo) || !strings(value.photo.uncertainties)) throw invalid();
  return {id: value.id, status: 'completed', photo: {furniture: readInventory(value.photo.furniture), uncertainties: value.photo.uncertainties}, audio: readVoice(value.audio)};
}

function readLayoutItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw invalid();
  const ids = new Set();
  return items.map(item => {
    if (!object(item) || !text(item.id) || !item.id || ids.has(item.id) || !text(item.name) ||
        !['x', 'y', 'width', 'depth', 'angle'].every(key => number(item[key])) ||
        item.width <= 0 || item.depth <= 0 || item.width > 20 || item.depth > 20 ||
        item.x < 0 || item.y < 0 || ![0, 90].includes(item.angle) ||
        !/^#[0-9a-f]{6}$/i.test(item.color || '')) throw invalid();
    ids.add(item.id);
    const {id, name, x, y, width, depth, angle, color} = item;
    return {id, name, x, y, width, depth, angle, color};
  });
}
export function readProject(value) {
  if (!object(value) || !text(value.id) || !value.id || !text(value.name) || !value.name.trim() || !validRoom(value.room)) throw invalid();
  const items = readLayoutItems(value.items);
  let review = null;
  if (value.review != null) {
    if (!object(value.review)) throw invalid();
    const {analysisId, inventory, audio, geometry} = value.review;
    if (!text(analysisId) || !analysisId || !object(geometry) || !number(geometry.width) || !number(geometry.depth) ||
        typeof geometry.confirmed !== 'boolean' || !object(geometry.door) ||
        !['x', 'y', 'width', 'depth'].every(key => number(geometry.door[key])) || typeof geometry.door.confirmed !== 'boolean') throw invalid();
    const {width, depth, confirmed, door} = geometry;
    review = {analysisId, inventory: readInventory(inventory), audio: readVoice(audio), geometry: {width, depth, confirmed, door: {x: door.x, y: door.y, width: door.width, depth: door.depth, confirmed: door.confirmed}}};
  }
  let layout;
  if (value.layout != null) {
    const source = value.layout;
    if (!object(source) || source.source !== 'photo-estimate' || !text(source.analysisId) || !source.analysisId ||
        !validRoom(source.startingRoom) || !validDoor(source.door, source.startingRoom) || !review || review.analysisId !== source.analysisId ||
        !['photoPlacementCount', 'estimatedSizeCount'].every(key => Number.isInteger(source[key]) && source[key] >= 0 && source[key] <= 100)) throw invalid();
    const startingItems = readLayoutItems(source.startingItems);
    if (startingItems.length !== items.length || startingItems.some(item => !items.some(other => other.id === item.id))) throw invalid();
    const {x, y, width, depth} = source.door;
    layout = {source: 'photo-estimate', analysisId: source.analysisId, door: {x, y, width, depth},
      startingRoom: {width: source.startingRoom.width, depth: source.startingRoom.depth}, startingItems,
      photoPlacementCount: source.photoPlacementCount, estimatedSizeCount: source.estimatedSizeCount, reviewSignature: layoutSignature(review)};
  }
  const requirements = value.requirements == null ? null : readRequirements(value.requirements);
  return {id: value.id, name: value.name, room: {width: value.room.width, depth: value.room.depth}, items, review, ...(layout ? {layout} : {}), ...(requirements ? {requirements} : {}), updatedAt: value.updatedAt};
}

// Request injection is used by isolated tests only; production always uses Firebase.
export function createWorkspaceApi(request = apiRequest) {
  const json = (method, body, signal) => ({method, signal, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  async function call(path, options) {
    try {return await request(path, options);}
    catch (error) {
      if (error.status === 501) {
        const message = path.startsWith('/api/analyses') ? 'Photo and voice analysis is not available yet. Your inputs are still here; try again later.' : 'Saved projects are not available yet. Your current room is still here; try again later.';
        throw Object.assign(new Error(message), {status: 501, code: error.code});
      }
      throw error;
    }
  }
  return {
    async generateRequirements(id, signal) {
      const response = await call(`/api/projects/${segment(id)}/requirements`, {method: 'POST', signal});
      return readProject(response.project);
    },
    async analyze({photos, recording, signal, onStatus = () => {}}) {
      if (!photos?.sessionId || !photos.items?.length || !recording?.blob?.size) throw new Error('Choose room photos and record a fresh voice brief first.');
      if (recording.durationMs < mediaLimits.minDurationMs || recording.durationMs > mediaLimits.maxDurationMs || recording.blob.size > mediaLimits.maxAudioBytes) throw new Error('Record a brief between 1 second and 2 minutes, under 10 MB.');
      // Bound the whole request/poll sequence, including a server that never responds.
      track('analysis_started');
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, {once: true});
      if (signal?.aborted) abort();
      let timedOut = false;
      const timer = setTimeout(() => {timedOut = true; abort();}, 120_000);
      try {
        const form = new FormData();
        form.append('metadata', JSON.stringify({photoSelection: {sessionId: photos.sessionId, itemIds: photos.items.map(item => item.id)}, audio: {durationMs: recording.durationMs}}));
        form.append('audio', recording.blob, recording.blob.type.startsWith('audio/mp4') ? 'voice-brief.m4a' : 'voice-brief.webm');
        let body = await call('/api/analyses', {method: 'POST', body: form, signal: controller.signal});
        const id = body?.analysis?.id;
        if (!text(id) || !id) throw invalid();
        while (true) {
          const analysis = body?.analysis;
          if (!analysis || analysis.id !== id) throw invalid();
          if (analysis.status === 'completed') return readAnalysis(analysis);
          if (analysis.status === 'failed') throw new Error(typeof analysis.error?.message === 'string' ? analysis.error.message : 'The room analysis could not be completed. Your inputs are still here; try again.');
          if (!['queued', 'processing'].includes(analysis.status)) throw invalid();
          onStatus('Analyzing your photos and voice brief…');
          await new Promise((resolve, reject) => {
            const canceled = () => {clearTimeout(delay); reject(new DOMException('Canceled', 'AbortError'));};
            const delay = setTimeout(() => {controller.signal.removeEventListener('abort', canceled); resolve();}, 2000);
            controller.signal.addEventListener('abort', canceled, {once: true});
            if (controller.signal.aborted) canceled();
          });
          body = await call(`/api/analyses/${segment(id)}`, {signal: controller.signal});
        }
      } catch (error) {
        if (error.name !== 'AbortError') track('analysis_failed');
        if (timedOut) throw new Error('Analysis took too long. Your inputs are still here; try again.');
        throw error;
      } finally {clearTimeout(timer); signal?.removeEventListener('abort', abort);}
    },
    async list(signal) {
      const body = await call('/api/projects', {signal});
      if (!Array.isArray(body?.projects) || !body.projects.every(p => object(p) && text(p.id) && p.id && text(p.name)) || new Set(body.projects.map(p => p.id)).size !== body.projects.length) throw invalid();
      return body.projects;
    },
    async get(id, signal) {
      const result = readProject((await call(`/api/projects/${segment(id)}`, {signal}))?.project);
      if (result.id !== id) throw invalid();
      return result;
    },
    async save(id, body, signal) {
      track('project_save_started');
      const result = await call(id ? `/api/projects/${segment(id)}` : '/api/projects', json(id ? 'PATCH' : 'POST', body, signal));
      const project = readProject(result?.project);
      if (id && project.id !== id) throw invalid();
      return project;
    },
    async remove(id, signal) {await call(`/api/projects/${segment(id)}`, {method: 'DELETE', signal});},
  };
}

export const workspaceApi = createWorkspaceApi();
