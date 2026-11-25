import {planningItem} from '../../../shared/furniture-appearance.js';
import {applicationDefault, getApps, initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {randomUUID, createHash} from 'node:crypto';
import {ApiError} from '../errors.js';
import {identifier, validate, recommendationSchema, reviewedRequirementsSchema} from '../schemas.js';
import {checkRoomLayout} from '../../../shared/layout-geometry.js';
const missing = () => new ApiError(404, 'PROJECT_NOT_FOUND', 'This project was not found in your account.');
const missingVersion = () => new ApiError(404, 'PLAN_VERSION_NOT_FOUND', 'This plan version was not found in your project.');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function reviewDigest(review) {
  return digest(review ? {...review, inventory: review.inventory.map(item => ({...item, placement: item.placement ?? null}))} : null);
}
export const reviewsMatch = (left, right) => reviewDigest(left) === reviewDigest(right);
const recommendationFingerprint = project => digest({room: project.room, items: project.items.map(planningItem), analysisId: project.review?.analysisId,
  geometry: project.review?.geometry, brief: Object.fromEntries(['goals', 'retain', 'changes', 'priorities'].map(key => [key, project.review?.audio?.[key] || []]))});
export class ProjectStore {
  constructor(config, {db, now = Date.now} = {}) {this.config = config; this.database = db; this.now = now;}
  // Initialize lazily so the signed-out example works without cloud credentials.
  db() {
    if (!this.database) {
      if (!this.config.firebase.projectId || !this.config.databaseEnabled) throw new ApiError(503, 'DATABASE_NOT_CONFIGURED', 'Saved projects are not configured yet.');
      const app = getApps().find(app => app.name === 'roomwise') || initializeApp({projectId: this.config.firebase.projectId, credential: applicationDefault()}, 'roomwise');
      this.database = getFirestore(app);
    }
    return this.database;
  }
  // This UID must come from verified Firebase claims, never the request body.
  owner(uid) {
    if (typeof uid !== 'string' || !uid || uid.includes('/') || uid === '.' || uid === '..') throw new ApiError(401, 'INVALID_SESSION', 'Sign in again.');
    return this.db().collection('users').doc(uid);
  }
  project(uid, id) {return this.owner(uid).collection('projects').doc(validate(identifier, id));}
  // A per-owner collection scopes queries without filtering a shared global collection.
  async list(uid) {
    const result = await this.owner(uid).collection('projects').orderBy('updatedAt', 'desc').limit(100).get();
    return result.docs.filter(doc => !doc.data().deleting).map(doc => ({id: doc.id, name: doc.data().name, updatedAt: doc.data().updatedAt}));
  }
  async get(uid, id) {
    const snapshot = await this.project(uid, id).get();
    if (!snapshot.exists || snapshot.data().deleting) throw missing();
    const {deleting, ...data} = snapshot.data();
    return {id: snapshot.id, ...data};
  }
  // Project writes and optional immutable versions share one transaction. All
  // reads happen before writes; the parent tombstone fences deletion races.
  async commit(uid, id, body, versionRequest = null) {
    const ref = this.project(uid, id || randomUUID());
    const analysisId = body.review?.analysisId;
    const stagedAnalysis = analysisId && this.owner(uid).collection('analyses').doc(analysisId);
    const originalAnalysis = analysisId && ref.collection('analyses').doc(analysisId);
    const recId = body.recommendationId;
    const stagedRecommendation = recId && this.owner(uid).collection('planningDrafts').doc(recId);
    const originalRecommendation = recId && ref.collection('recommendations').doc(recId);
    const versionRef = versionRequest && ref.collection('plans').doc(versionRequest.requestId);
    const fingerprint = versionRequest && digest({label: versionRequest.label, project: body});
    const updatedAt = new Date(this.now()).toISOString();
    let firstRecommendationVersion = false, versionCreated = false;
    await this.db().runTransaction(async transaction => {
      firstRecommendationVersion = false;
      versionCreated = false;
      const existing = await transaction.get(ref), old = existing.data();
      if (id && (!existing.exists || old.deleting)) throw missing();
      if (versionRef) {
        const previous = await transaction.get(versionRef);
        if (previous.exists) {
          if (previous.data().requestFingerprint !== fingerprint) throw new ApiError(409, 'PLAN_VERSION_CONFLICT', 'This save was already used for a different snapshot. Refresh history before trying again.');
          return; // Idempotent retry never overwrites the version or current project.
        }
      }
      let stage, saved, recStage, recSaved, receipt;
      if (analysisId) {
        stage = await transaction.get(stagedAnalysis); saved = await transaction.get(originalAnalysis);
        if (!saved.exists && (!stage.exists || stage.data().expiresAt.toMillis() <= this.now())) throw new ApiError(409, 'ANALYSIS_EXPIRED', 'This analysis is no longer available. Analyze your inputs again before saving.');
      }
      if (recId) {
        recStage = await transaction.get(stagedRecommendation); recSaved = await transaction.get(originalRecommendation);
        receipt = recSaved.exists ? recSaved.data() : recStage.exists && recStage.data().expiresAt.toMillis() > this.now() ? recStage.data() : null;
        if (!receipt || receipt.analysisId !== analysisId || (receipt.projectId && receipt.projectId !== ref.id)) throw new ApiError(409, 'SUGGESTION_EXPIRED', 'This suggestion is no longer available for this project. Generate it again or undo it before saving.');
        const ids = receipt.plan.items.map(item => item.id);
        if (ids.length !== body.items.length || body.items.some(item => !ids.includes(item.id))) throw new ApiError(409, 'SUGGESTION_MISMATCH', 'The furniture inventory changed. Generate a new suggestion before saving its explanation.');
      }
      const requirements = old?.requirements && reviewsMatch(old.review, body.review) ? old.requirements : null;
      const project = {...body, ...(versionRef ? {name: old.name} : {}), ...(requirements ? {requirements} : {})};
      const count = Number.isSafeInteger(old?.planVersionCount) ? old.planVersionCount : 0;
      const metadata = { ...(count ? {planVersionCount: count} : {}), ...(old?.latestPlanId ? {latestPlanId: old.latestPlanId} : {}) };
      let version;
      if (versionRef) {
        const warnings = checkRoomLayout(body.items, body.room, body.review?.geometry.door || null);
        version = {number: count + 1, label: versionRequest.label || `Version ${count + 1}`, createdAt: updatedAt, project,
          analysisId: analysisId || null, source: receipt ? 'suggestion' : 'manual', recommendation: receipt?.plan || null,
          editedSinceSuggestion: !!receipt && (receipt.appliedFingerprint !== recommendationFingerprint(body) ||
            !!receipt.sourceReviewDigest && receipt.sourceReviewDigest !== reviewDigest(body.review)),
          validation: {warnings: warnings.slice(0, 100), warningCount: warnings.length, doorwayChecked: !!body.review?.geometry.door.confirmed},
          requestFingerprint: fingerprint};
        metadata.planVersionCount = count + 1; metadata.latestPlanId = versionRef.id;
      }
      transaction.set(ref, {...project, ...metadata, updatedAt, createdAt: old?.createdAt || updatedAt});
      if (analysisId && !saved.exists) {
        const {expiresAt, ...analysis} = stage.data();
        transaction.create(originalAnalysis, analysis); transaction.delete(stagedAnalysis);
      }
      if (receipt) {
        const {expiresAt, ...permanent} = receipt;
        firstRecommendationVersion = !!versionRef && !permanent.hasSavedVersion;
        const stored = {...permanent, ...(versionRef ? {hasSavedVersion: true} : {})};
        if (!recSaved.exists) {transaction.create(originalRecommendation, stored); transaction.delete(stagedRecommendation);}
        else if (versionRef && !permanent.hasSavedVersion) transaction.update(originalRecommendation, {hasSavedVersion: true});
      }
      if (versionRef) {
        transaction.create(versionRef, version);
        versionCreated = true;
      }
    });
    const project = await this.get(uid, ref.id);
    return versionRef ? {project, version: await this.getPlanVersion(uid, ref.id, versionRef.id), firstRecommendationVersion, versionCreated} : project;
  }
  async save(uid, id, body) {return this.commit(uid, id, body);}
  async updateRequirements(uid, id, review, requirements) {
    const ref = this.project(uid, id);
    const result = validate(reviewedRequirementsSchema, requirements);
    await this.db().runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || snapshot.data().deleting) throw missing();
      if (!reviewsMatch(snapshot.data().review, review)) {
        throw new ApiError(409, 'REVIEW_CHANGED', 'The saved review changed during generation. Reopen the project and generate requirements again.');
      }
      transaction.update(ref, {requirements: result, updatedAt: new Date(this.now()).toISOString()});
    });
    return this.get(uid, id);
  }
  async savePlanVersion(uid, projectId, {requestId, label, project}) {return this.commit(uid, validate(identifier, projectId), project, {requestId, label});}
  async listPlanVersions(uid, projectId, cursor) {
    await this.get(uid, projectId);
    const collection = this.project(uid, projectId).collection('plans');
    let query = collection.orderBy('number', 'desc');
    if (cursor) {
      const anchor = await collection.doc(validate(identifier, cursor)).get();
      if (!anchor.exists) throw missingVersion();
      query = query.startAfter(anchor);
    }
    const result = await query.limit(21).get(), docs = result.docs.slice(0, 20);
    return {plans: docs.map(doc => {const value = doc.data(); return {id: doc.id, number: value.number, label: value.label, createdAt: value.createdAt, source: value.source, itemCount: value.project.items.length};}),
      nextCursor: result.docs.length > 20 ? docs.at(-1).id : null};
  }
  async getPlanVersion(uid, projectId, versionId) {
    await this.get(uid, projectId);
    const snapshot = await this.project(uid, projectId).collection('plans').doc(validate(identifier, versionId)).get();
    if (!snapshot.exists) throw missingVersion();
    const {requestFingerprint, ...data} = snapshot.data();
    const warnings=checkRoomLayout(data.project.items,data.project.room,data.project.review?.geometry.door);
    return {id:snapshot.id,...data,validation:{...data.validation,warnings:warnings.slice(0,100),warningCount:warnings.length}};
  }
  async stagePlan(uid, draft, plan, projectId) {
    const safePlan = validate(recommendationSchema, plan);
    await this.owner(uid).collection('planningDrafts').doc(safePlan.id).create({plan: safePlan, analysisId: draft.review.analysisId,
      projectId: projectId || null, sourceReviewDigest: reviewDigest(draft.review), appliedFingerprint: recommendationFingerprint({...draft, items: safePlan.items}), hasSavedVersion: false,
      expiresAt: new Date(this.now() + 24 * 60 * 60 * 1000)});
  }
  async remove(uid, id) {
    const ref = this.project(uid, id);
    await this.db().runTransaction(async transaction => {
      const existing = await transaction.get(ref);
      if (!existing.exists) throw missing();
      transaction.update(ref, {deleting: true});
    });
    // A tombstone prevents writes from racing with deletion. Retrying DELETE resumes cleanup.
    await this.db().recursiveDelete(ref.collection('plans'));
    await this.db().recursiveDelete(ref.collection('recommendations'));
    await this.db().recursiveDelete(ref.collection('analyses'));
    // Remove the parent last so a failed child cleanup always remains retryable.
    await ref.delete();
  }
  // Stage only structured results. TTL expires abandoned reviews after a day.
  async saveAnalysis(uid, analysis) {
    const expiresAt = new Date(this.now() + 24 * 60 * 60 * 1000);
    await this.owner(uid).collection('analyses').doc(analysis.id).create({...analysis, expiresAt});
  }
  async getAnalysis(uid, id) {
    const doc = await this.owner(uid).collection('analyses').doc(validate(identifier, id)).get();
    if (!doc.exists || doc.data().expiresAt.toMillis() <= this.now()) throw new ApiError(404, 'ANALYSIS_NOT_FOUND', 'This analysis was not found. Analyze your inputs again.');
    const {expiresAt, ...analysis} = doc.data(); return analysis;
  }
  // Transactional caps survive process restarts and count failed paid attempts.
  async assertPlanningSource(uid, analysisId, projectId) {
    if (projectId) {
      const project = await this.get(uid, projectId);
      const original = await this.project(uid, projectId).collection('analyses').doc(validate(identifier, analysisId)).get();
      if (original.exists) return project;
    }
    // New analyses are staged; saved originals live below the owned project.
    await this.getAnalysis(uid, analysisId);
  }
  async reservePlan(uid) {
    const day = new Date(this.now()).toISOString().slice(0, 10), ref = this.db().collection('planUsage').doc(day);
    const owner = createHash('sha256').update(uid).digest('hex');
    await this.db().runTransaction(async transaction => {
      const data = (await transaction.get(ref)).data() || {count: 0, users: {}};
      if (data.count >= (this.config.planning?.dailyLimit || 5) || (data.users[owner] || 0) >= (this.config.planning?.userDailyLimit || 3)) throw new ApiError(429, 'PLANNING_DAILY_LIMIT', 'The daily suggestion limit has been reached. You can still edit and save your room manually.');
      transaction.set(ref, {count: data.count + 1, users: {...data.users, [owner]: (data.users[owner] || 0) + 1}});
    });
  }
  async reserveAnalysis(uid) {
    const day = new Date(this.now()).toISOString().slice(0, 10), ref = this.db().collection('analysisUsage').doc(day);
    const owner = createHash('sha256').update(uid).digest('hex');
    await this.db().runTransaction(async transaction => {
      const data = (await transaction.get(ref)).data() || {count: 0, users: {}};
      if (data.count >= this.config.analysisDailyLimit || (data.users[owner] || 0) >= 6) throw new ApiError(429, 'ANALYSIS_DAILY_LIMIT', 'The daily analysis limit has been reached. Saved projects and the manual editor are still available.');
      transaction.set(ref, {count: data.count + 1, users: {...data.users, [owner]: (data.users[owner] || 0) + 1}});
    });
  }
}
