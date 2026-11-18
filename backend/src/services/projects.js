import {applicationDefault, getApps, initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {randomUUID, createHash} from 'node:crypto';
import {ApiError} from '../errors.js';
import {identifier, validate} from '../schemas.js';
const missing = () => new ApiError(404, 'PROJECT_NOT_FOUND', 'This project was not found in your account.');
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
  // Commit the layout, corrections and immutable original in one transaction.
  async save(uid, id, body) {
    const ref = this.project(uid, id || randomUUID()), staged = body.review && this.owner(uid).collection('analyses').doc(body.review.analysisId);
    const original = body.review && ref.collection('analyses').doc(body.review.analysisId);
    const updatedAt = new Date(this.now()).toISOString();
    await this.db().runTransaction(async transaction => {
      const existing = await transaction.get(ref);
      if (id && (!existing.exists || existing.data().deleting)) throw missing();
      let stage, saved;
      if (staged) {
        // Read everything before writing. Analysis IDs can only refer to this verified owner.
        stage = await transaction.get(staged); saved = await transaction.get(original);
        if (!saved.exists && (!stage.exists || stage.data().expiresAt.toMillis() <= this.now())) throw new ApiError(409, 'ANALYSIS_EXPIRED', 'This analysis is no longer available. Analyze your inputs again before saving.');
      }
      const persisted = {...body};
      if (existing.exists && JSON.stringify(existing.data().review || null) !== JSON.stringify(body.review || null)) delete persisted.requirements;
      transaction.set(ref, {...persisted, updatedAt, createdAt: existing.data()?.createdAt || updatedAt});
      if (staged && !saved.exists) {
        const {expiresAt, ...analysis} = stage.data();
        transaction.create(original, analysis); transaction.delete(staged);
      }
    });
    return this.get(uid, ref.id);
  }
  async updateRequirements(uid, id, requirements) {
    const ref = this.project(uid, id), updatedAt = new Date(this.now()).toISOString();
    await this.db().runTransaction(async transaction => {
      const existing = await transaction.get(ref);
      if (!existing.exists || existing.data().deleting) throw missing();
      transaction.update(ref, {requirements, updatedAt});
    });
    return this.get(uid, id);
  }
  async remove(uid, id) {
    const ref = this.project(uid, id);
    await this.db().runTransaction(async transaction => {
      const existing = await transaction.get(ref);
      if (!existing.exists) throw missing();
      transaction.update(ref, {deleting: true});
    });
    // A tombstone prevents writes from racing with deletion. Retrying DELETE resumes cleanup.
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
