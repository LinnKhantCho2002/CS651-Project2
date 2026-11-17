import {Router} from 'express';
import {z} from 'zod';
import {ApiError} from '../errors.js';
import {projectSchema, identifier, validate} from '../schemas.js';
import {planningProblem} from '../../../shared/layout-suggestions.js';

export const planningRequestSchema = z.strictObject({project: projectSchema, projectId: identifier.optional()});
function withinDeadline(action, signal) {
  const canceled = () => new ApiError(504, 'PLANNING_TIMEOUT', 'The suggestion was canceled or took too long. Your current layout is unchanged.');
  if (signal.aborted) throw canceled();
  return new Promise((resolve, reject) => {
    const abort = () => reject(canceled()); signal.addEventListener('abort', abort, {once: true});
    Promise.resolve().then(action).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
export function planningRoutes({config, store, planner, telemetry}) {
  const router = Router(); let active = false;
  router.post('/plans', async (req, res) => {
    if (!config.planning?.enabled || !config.model.enabled || !config.databaseEnabled) throw new ApiError(503, 'PLANNING_NOT_CONFIGURED', 'Layout suggestions are not configured on this server yet.');
    if (active) throw new ApiError(429, 'PLANNING_BUSY', 'Another suggestion is being generated. Try again shortly.');
    const {project, projectId} = validate(planningRequestSchema, req.body);
    const problem = planningProblem(project); if (problem) throw new ApiError(400, 'PLANNING_INPUT_REQUIRED', problem);
    active = true;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 90000);
    const cancel = () => {if (!res.writableFinished) controller.abort();}; res.once('close', cancel);
    try {
      await withinDeadline(() => store.assertPlanningSource(req.user.uid, project.review.analysisId, projectId), controller.signal);
      if (controller.signal.aborted) throw new ApiError(504, 'PLANNING_TIMEOUT', 'The suggestion was canceled. Your current layout is unchanged.');
      await withinDeadline(() => store.reservePlan(req.user.uid), controller.signal);
      const plan = await withinDeadline(() => planner.suggest(project, {signal: controller.signal, requestId: req.requestId}), controller.signal);
      if (controller.signal.aborted) throw new ApiError(504, 'PLANNING_TIMEOUT', 'The suggestion was canceled. Your current layout is unchanged.');
      await withinDeadline(() => store.stagePlan(req.user.uid, project, plan, projectId), controller.signal);
      await telemetry.event('plan_suggested', telemetry.context(req), {furniture_count: project.items.length});
      res.status(201).json({plan});
    } finally {clearTimeout(timer); res.off('close', cancel); active = false;}
  });
  return router;
}
