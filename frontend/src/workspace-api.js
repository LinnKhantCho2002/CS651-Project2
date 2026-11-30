import {validAngle} from '../../shared/layout-geometry.js';
import {furnitureStyles,keepAppearance} from '../../shared/furniture-appearance.js';
import {track} from './telemetry.js';
import {apiRequest} from './auth.jsx';
import {validPlacement, validRoom, validDoor, layoutSignature} from './room-layout.js';
import {validateSuggestion, suggestionSignature} from '../../shared/layout-suggestions.js';
import {validOutline, validWindows} from '../../shared/layout-geometry.js';
import {hasValidExplanationLinks, copyExplanationRequirements} from '../../shared/explanation-links.js';
import {validItemShape} from '../../shared/layout-geometry.js';
import {sameOutline} from '../../shared/reviewed-footprints.js';

// Client limits are usability guards. The backend must independently enforce them.
export const mediaLimits = {maxDurationMs: 120_000, minDurationMs: 1_000, maxAudioBytes: 10 * 1024 * 1024};
const segment = value => encodeURIComponent(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const number = value => Number.isFinite(value);
const strings = value => Array.isArray(value) && value.every(text);
const knownShape = shape => shape === undefined || shape === 'round' || shape === 'rectangle';
const invalid = () => new Error('The server returned incomplete room information. Please try again.');
const voiceKeys = ['goals', 'retain', 'changes', 'priorities', 'measurements'];

// Copy only documented fields; unknown response properties never go back in a save.
import {validAnchor} from '../../shared/starting-position.js';
function readInventory(items) {
  if (!Array.isArray(items) || items.length > 100) throw invalid();
  const ids = new Set();
  return items.map(item => {
    if (!object(item) || !text(item.id) || !item.id || ids.has(item.id) || !text(item.name) ||
        !text(item.observation) || !strings(item.sourcePhotoIds) || !text(item.uncertainty)) throw invalid();
    ids.add(item.id);
    const {id, name, observation, sourcePhotoIds, uncertainty, placement, dimensions} = item;
    if ((item.anchor !== undefined && !validAnchor(item.anchor)) || (item.fixed !== undefined && (item.fixed !== true || !item.anchor))) throw invalid();
    const axes=item.measuredAxes;
    if(axes!==undefined && (!object(axes)||!Object.entries(axes).every(([axis,n])=>['width','depth'].includes(axis)&&number(n)&&n>0&&n<=20)))throw invalid();
    const front=item.photoFront;
    if (front !== undefined && (!object(front) || !['top','right','bottom','left'].includes(front.direction) || !text(front.cue) || !front.cue.trim() ||
        !Array.isArray(front.sourcePhotoIds) || !front.sourcePhotoIds.length || front.sourcePhotoIds.length>3 || !front.sourcePhotoIds.every(id=>sourcePhotoIds.includes(id)))) throw invalid();
    const estimate = item.sizeEstimate;
    if (estimate !== undefined && (!object(estimate) || ![estimate.width,estimate.depth].every(n=>number(n) && n>0 && n<=1)
        || !Array.isArray(estimate.sourcePhotoIds) || estimate.sourcePhotoIds.length<2 || estimate.sourcePhotoIds.length>3
        || new Set(estimate.sourcePhotoIds).size !== estimate.sourcePhotoIds.length || !estimate.sourcePhotoIds.every(id=>sourcePhotoIds.includes(id)))) throw invalid();
    if ((item.installed !== undefined && typeof item.installed !== 'boolean') || (item.allowRelocation !== undefined && item.allowRelocation !== true)) throw invalid();
    const custom = item.customFootprint;
    if (custom !== undefined && (!object(custom) || !validOutline(custom.outline) ||
        ![custom.width,custom.depth].every(n=>number(n) && n>0 && n<=20))) throw invalid();
    if (!knownShape(item.shape) || (item.diameter !== undefined && !(number(item.diameter) && item.diameter > 0 && item.diameter <= 20))) throw invalid();
    if (placement != null && !validPlacement(placement)) throw invalid();
    if (dimensions != null && (!object(dimensions) || ![dimensions.width, dimensions.depth].every(n => number(n) && n > 0 && n <= 20) || typeof dimensions.confirmed !== 'boolean')) throw invalid();
    return {id, name, observation, ...(axes?{measuredAxes:{...axes}}:{}), ...(front ? {photoFront:structuredClone(front)} : {}), ...(estimate ? {sizeEstimate:structuredClone(estimate)} : {}), ...(item.installed !== undefined ? {installed:item.installed} : {}), ...(item.allowRelocation ? {allowRelocation:true} : {}), ...(item.anchor ? {anchor:{...item.anchor}} : {}), ...(item.fixed ? {fixed:true} : {}), ...(custom ? {customFootprint:{width:custom.width,depth:custom.depth,outline:custom.outline.map(({x,y})=>({x,y}))}} : {}), ...(item.shape ? {shape:item.shape} : {}), ...(item.diameter !== undefined ? {diameter:item.diameter} : {}), sourcePhotoIds: [...sourcePhotoIds], uncertainty,
      placement: placement ? {x: placement.x, y: placement.y, width: placement.width, depth: placement.depth, angle: placement.angle,
        ...(placement.outline ? {outline: placement.outline.map(({x, y}) => ({x, y}))} : {})} : null,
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
    if (!Array.isArray(items) || items.length > 203) throw invalid();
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
function readPhotoViews(value) {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length > 12 || value.some(view => !view || !text(view.id) || !view.id || !['top','right','bottom','left'].includes(view.wall))
      || new Set(value.map(view => view.id)).size !== value.length) throw invalid();
  return {photoViews:value.map(({id,wall})=>({id,wall}))};
}
export function readAnalysis(value) {
  if (!object(value) || !text(value.id) || !value.id || value.status !== 'completed' ||
      !object(value.photo) || !strings(value.photo.uncertainties)) throw invalid();
  return {id: value.id, status: 'completed', ...readPhotoViews(value.photoViews), photo: {furniture: readInventory(value.photo.furniture), uncertainties: value.photo.uncertainties}, audio: readVoice(value.audio)};
}

function readLayoutItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw invalid();
  const ids = new Set();
  return items.map(item => {
    if (!object(item) || !text(item.id) || !item.id || ids.has(item.id) || !text(item.name) ||
        !['x', 'y', 'width', 'depth', 'angle'].every(key => number(item[key])) ||
        item.width <= 0 || item.depth <= 0 || item.width > 20 || item.depth > 20 ||
        (item.height !== undefined && (!number(item.height) || item.height < .01 || item.height > 20)) ||
        (item.facing !== undefined && !['top','right','bottom','left'].includes(item.facing) && !validAngle(item.facing)) ||
        (item.photoFacing !== undefined && !['top','right','bottom','left'].includes(item.photoFacing)) ||
        (item.faceTargetId !== undefined && (!text(item.faceTargetId) || !item.faceTargetId || item.faceTargetId===item.id)) ||
        (item.furnitureStyle !== undefined && !Object.hasOwn(furnitureStyles,item.furnitureStyle)) ||
        item.x < 0 || item.y < 0 || !validAngle(item.angle) ||
        !validItemShape(item) || !/^#[0-9a-f]{6}$/i.test(item.color || '') || (item.outline !== undefined && !validOutline(item.outline))) throw invalid();
    ids.add(item.id);
    const {id, name, x, y, width, depth, angle, color} = item;
    return {...keepAppearance({id, name, x, y, width, depth, angle, color,...(item.photoFacing?{photoFacing:item.photoFacing}:{}),...(item.faceTargetId?{faceTargetId:item.faceTargetId}:{})},item), ...(item.shape ? {shape:item.shape} : {}), ...(item.outline ? {outline: item.outline.map(({x, y}) => ({x, y}))} : {})};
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
        !validWindows(geometry.windows, geometry) || typeof geometry.confirmed !== 'boolean' || !object(geometry.door) ||
        !['x', 'y', 'width', 'depth'].every(key => number(geometry.door[key])) || typeof geometry.door.confirmed !== 'boolean') throw invalid();
    const {width, depth, confirmed, door} = geometry;
    review = {analysisId, ...readPhotoViews(value.review.photoViews), inventory: readInventory(inventory), audio: readVoice(audio), geometry: {width, depth, confirmed, ...(geometry.scaleMode === 'estimated' ? {scaleMode: 'estimated'} : {}), ...(geometry.windows ? {windows:geometry.windows.map(({wall,offset,length})=>({wall,offset,length}))} : {}), door: {x: door.x, y: door.y, width: door.width, depth: door.depth, confirmed: door.confirmed}}};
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
  if (value.recommendationId != null && (!text(value.recommendationId) || !value.recommendationId || !review)) throw invalid();
  return {id: value.id, name: value.name, room: {width: value.room.width, depth: value.room.depth}, items, review, ...(layout ? {layout} : {}),
    ...(value.recommendationId ? {recommendationId: value.recommendationId} : {}),
    ...(value.requirements == null ? {} : {requirements: readRequirements(value.requirements)}), updatedAt: value.updatedAt};
}

export function readPlanVersion(value, projectId) {
  if (!object(value) || !text(value.id) || !value.id || !text(value.label) || value.label.length > 80 || !Number.isSafeInteger(value.number) || value.number < 1 ||
      !text(value.createdAt) || !Number.isFinite(Date.parse(value.createdAt)) || !['manual', 'suggestion'].includes(value.source) || typeof value.editedSinceSuggestion !== 'boolean') throw invalid();
  const project = readProject({...value.project, id: projectId});
  if (value.analysisId !== (project.review?.analysisId || null)) throw invalid();
  const validation = value.validation;
  if (!object(validation) || !strings(validation.warnings) || validation.warnings.length > 100 || !Number.isSafeInteger(validation.warningCount) || validation.warningCount < validation.warnings.length || typeof validation.doorwayChecked !== 'boolean') throw invalid();
  let recommendation = null;
  if (value.recommendation != null) {
    const source = value.recommendation;
    if (!object(source) || source.id !== project.recommendationId || !validRoom(source.room) || !text(source.summary) || source.summary.length > 1000 ||
        !['steps', 'tradeoffs', 'unmetGoals', 'goals', 'cautions'].every(key => strings(source[key]) && source[key].length <= 30 && source[key].every(line => line.length <= (key === 'unmetGoals' ? 1200 : 1000))) ||
        !Array.isArray(source.changes) || source.changes.length > 100 || source.changes.some(change => !object(change) || !text(change.itemId) || !text(change.reason) || change.reason.length > 600)) throw invalid();
    if (!hasValidExplanationLinks(source)) throw invalid();
    const originalItems = readLayoutItems(source.items);
    if (originalItems.length !== project.items.length || project.items.some(item => !originalItems.some(original => original.id === item.id)) ||
        source.changes.length !== originalItems.length || new Set(source.changes.map(change => change.itemId)).size !== originalItems.length || source.changes.some(change => !originalItems.some(item => item.id === change.itemId))) throw invalid();
    recommendation = {id: source.id, room: {width: source.room.width, depth: source.room.depth}, items: originalItems, summary: source.summary,
      ...Object.fromEntries(['steps', 'tradeoffs', 'unmetGoals', 'goals', 'cautions'].map(key => [key, [...source[key]]])),
      ...copyExplanationRequirements(source), changes: source.changes.map(({itemId, reason, requirementIds}) => ({itemId, reason, ...(requirementIds ? {requirementIds: [...requirementIds]} : {})}))};
  }
  if ((value.source === 'suggestion') !== !!recommendation || (!!project.recommendationId !== !!recommendation)) throw invalid();
  return {id: value.id, label: value.label, number: value.number, createdAt: value.createdAt, project, analysisId: value.analysisId,
    source: value.source, recommendation, editedSinceSuggestion: value.editedSinceSuggestion,
    validation: {warnings: [...validation.warnings], warningCount: validation.warningCount, doorwayChecked: validation.doorwayChecked}};
}

// Request injection is used by isolated tests only; production always uses Firebase.
export function readSuggestion(value, draft) {
  const fail = () => new Error('The server returned an unreliable layout suggestion. Your current layout is unchanged.');
  if (!object(value) || !text(value.id) || !value.id || !text(value.summary) || !value.summary.trim() || value.summary.length > 1000 ||
      !['steps', 'tradeoffs', 'unmetGoals', 'goals', 'cautions'].every(key => strings(value[key]) && value[key].length <= 30 && value[key].every(line => line.length <= (key === 'unmetGoals' ? 1200 : 1000))) ||
      value.room?.width !== draft.room.width || value.room?.depth !== draft.room.depth || !Array.isArray(value.changes) || value.changes.length !== draft.items.length) throw fail();
  const items = readLayoutItems(value.items);
  if (items.some(item => {
    const old = draft.items.find(entry => entry.id === item.id);
    return !old || !sameOutline(item.outline, old.outline) || ['name', 'width', 'depth', 'color', 'shape'].some(key => item[key] !== old[key]);
  })) throw fail();
  let checked;
  try {checked = validateSuggestion(draft, items);} catch {throw fail();}
  if (value.changes.some(change => !object(change)) || !hasValidExplanationLinks(value) || new Set(value.changes.map(change => change.itemId)).size !== draft.items.length || value.changes.some(change => !draft.items.some(item => item.id === change.itemId) || !text(change.reason) || change.reason.length > 600)) throw fail();
  const {x, y, width, depth} = draft.review.geometry.door;
  return {id: value.id, summary: value.summary, items: checked, room: {...draft.room}, windows: structuredClone(draft.review.geometry.windows || []), door: {x, y, width, depth},
    steps: [...value.steps], tradeoffs: [...value.tradeoffs], unmetGoals: [...value.unmetGoals], goals: [...value.goals], cautions: [...value.cautions],
    ...copyExplanationRequirements(value), changes: value.changes.map(({itemId, reason, requirementIds}) => ({itemId, reason, ...(requirementIds ? {requirementIds: [...requirementIds]} : {})})), sourceSignature: suggestionSignature(draft), beforeItems: draft.items.map(item => ({...item}))};
}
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
    async generateRequirements(projectId, signal) {
      const project = readProject((await call(`/api/projects/${segment(projectId)}/requirements`, {method: 'POST', signal}))?.project);
      if (project.id !== projectId || !project.requirements) throw invalid();
      return project;
    },
    async listVersions(projectId, cursor, signal) {
      const body = await call(`/api/projects/${segment(projectId)}/plans${cursor ? `?cursor=${segment(cursor)}` : ''}`, {signal});
      if (!Array.isArray(body?.plans) || body.plans.length > 20 || new Set(body.plans.map(plan => plan.id)).size !== body.plans.length ||
          body.plans.some(plan => !object(plan) || !text(plan.id) || !plan.id || !text(plan.label) || !Number.isSafeInteger(plan.number) || plan.number < 1 || !Number.isFinite(Date.parse(plan.createdAt)) || !['manual', 'suggestion'].includes(plan.source) || !Number.isInteger(plan.itemCount)) ||
          !(body.nextCursor === null || (text(body.nextCursor) && body.nextCursor))) throw invalid();
      return {plans: body.plans.map(({id, label, number, createdAt, source, itemCount}) => ({id, label, number, createdAt, source, itemCount})), nextCursor: body.nextCursor};
    },
    async getVersion(projectId, versionId, signal) {
      const version = readPlanVersion((await call(`/api/projects/${segment(projectId)}/plans/${segment(versionId)}`, {signal}))?.version, projectId);
      if (version.id !== versionId) throw invalid();
      return version;
    },
    async saveVersion(projectId, requestId, label, draft, signal) {
      track('plan_version_save_started');
      const body = await call(`/api/projects/${segment(projectId)}/plans`, json('POST', {requestId, label, project: {name: 'Plan version', ...draft}}, signal));
      const project = readProject(body?.project), version = readPlanVersion(body?.version, projectId);
      if (project.id !== projectId || version.id !== requestId) throw invalid();
      return {project, version};
    },
    async suggest(draft, projectId, signal) {
      const controller = new AbortController(), abort = () => controller.abort(); let timedOut = false;
      signal?.addEventListener('abort', abort, {once: true}); if (signal?.aborted) abort();
      const timer = setTimeout(() => {timedOut = true; abort();}, 100000);
      track('plan_requested');
      try {
        const body = {project: {name: 'Room suggestion', ...draft}, ...(projectId ? {projectId} : {})};
        const result = await call('/api/plans', json('POST', body, controller.signal));
        return readSuggestion(result?.plan, draft);
      } catch (error) {
        if (timedOut) throw new Error('The suggestion took too long. Your current layout is unchanged; try again.');
        if (error.name !== 'AbortError') track('plan_failed');
        throw error;
      } finally {clearTimeout(timer); signal?.removeEventListener('abort', abort);}
    },
    async analyze({photos, recording, goal, signal, onStatus = () => {}}) {
      if (!photos?.items?.length) throw new Error('Choose a room photo first.');
      if (recording && (recording.durationMs < mediaLimits.minDurationMs || recording.durationMs > mediaLimits.maxDurationMs || recording.blob.size > mediaLimits.maxAudioBytes)) throw new Error('Record a brief between 1 second and 2 minutes, under 10 MB.');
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
        const views = photos.items.filter(item => item.wall).map(({id, wall}) => ({id,wall}));
        form.append('metadata', JSON.stringify({photoSelection: {sessionId: photos.sessionId || undefined, itemIds: photos.items.map(item => item.id), ...(views.length ? {views} : {})}, goal: goal?.trim() || undefined, audio: recording ? {durationMs: recording.durationMs} : undefined}));
        if (!photos.sessionId) for (const item of photos.items) form.append('photo', item.file);
        if (recording) form.append('audio', recording.blob, recording.blob.type.startsWith('audio/mp4') ? 'voice-brief.m4a' : 'voice-brief.webm');
        let body = await call('/api/analyses', {method: 'POST', body: form, signal: controller.signal});
        const id = body?.analysis?.id;
        if (!text(id) || !id) throw invalid();
        while (true) {
          const analysis = body?.analysis;
          if (!analysis || analysis.id !== id) throw invalid();
          if (analysis.status === 'completed') return readAnalysis(analysis);
          if (analysis.status === 'failed') throw new Error(typeof analysis.error?.message === 'string' ? analysis.error.message : 'The room analysis could not be completed. Your inputs are still here; try again.');
          if (!['queued', 'processing'].includes(analysis.status)) throw invalid();
          onStatus(recording ? 'Analyzing your photos and voice brief…' : 'Analyzing your room photos…');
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
