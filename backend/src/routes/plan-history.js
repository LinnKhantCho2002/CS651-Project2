import {Router} from 'express';
import {z} from 'zod';
import {identifier, planVersionSaveSchema, validate} from '../schemas.js';

export function planHistoryRoutes({store, telemetry}) {
  const router = Router();
  router.get('/projects/:projectId/plans', async (req, res) => {
    const {cursor} = validate(z.strictObject({cursor: identifier.optional()}), req.query);
    res.json(await store.listPlanVersions(req.user.uid, req.params.projectId, cursor));
  });
  router.get('/projects/:projectId/plans/:versionId', async (req, res) => {
    res.json({version: await store.getPlanVersion(req.user.uid, req.params.projectId, req.params.versionId)});
  });
  router.post('/projects/:projectId/plans', async (req, res) => {
    const input = validate(planVersionSaveSchema, req.body);
    const result = await store.savePlanVersion(req.user.uid, req.params.projectId, input);
    if (result.versionCreated) await telemetry.event('plan_version_saved', telemetry.context(req), {source: result.version.source,
      edited_after_suggestion: result.version.editedSinceSuggestion, first_recommendation_version: result.firstRecommendationVersion});
    res.status(201).json({project: result.project, version: result.version});
  });
  return router;
}
