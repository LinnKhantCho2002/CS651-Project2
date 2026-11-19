import {Router} from 'express';
import {z} from 'zod';
import {ApiError} from '../errors.js';
import {projectSchema, identifier, validate} from '../schemas.js';
import {planningProblem} from '../../../shared/layout-suggestions.js';
import {reviewsMatch} from '../services/projects.js';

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
  async function withPlanningRequest(req, res, action) {
    if (!config.planning?.enabled || !config.model.enabled || !config.databaseEnabled) throw new ApiError(503, 'PLANNING_NOT_CONFIGURED', 'Room planning is not configured on this server yet.');
    if (active) throw new ApiError(429, 'PLANNING_BUSY', 'Another planning request is running. Try again shortly.');
    active = true;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 90000);
    const cancel = () => {if (!res.writableFinished) controller.abort();};
    res.once('close', cancel);
    const run = work => withinDeadline(work, controller.signal);
    const options = {signal: controller.signal, requestId: req.requestId};
    try {await action(run, options);}
    finally {clearTimeout(timer); res.off('close', cancel); active = false;}
  }
  router.post('/plans', (req, res) => withPlanningRequest(req, res, async (run, options) => {
    const {project, projectId} = validate(planningRequestSchema, req.body);
    const problem = planningProblem(project);
    if (problem) throw new ApiError(400, 'PLANNING_INPUT_REQUIRED', problem);
    const saved = await run(() => store.assertPlanningSource(req.user.uid, project.review.analysisId, projectId));
    const requirements = saved?.requirements && reviewsMatch(saved.review, project.review) ? saved.requirements : null;
    await run(() => store.reservePlan(req.user.uid));
    const plan = await telemetry.withGeminiCalls(req, recordCall => run(() => planner.suggest(project, {...options, requirements, recordCall})));
    await run(() => store.stagePlan(req.user.uid, project, plan, projectId));
    await telemetry.event('plan_suggested', telemetry.context(req), {furniture_count: project.items.length});
    res.status(201).json({plan});
  }));
  router.post('/projects/:id/requirements', (req, res) => withPlanningRequest(req, res, async (run, options) => {
    const saved = await run(() => store.get(req.user.uid, req.params.id));
    if (!saved.review) throw new ApiError(422, 'REVIEW_REQUIRED', 'Review the room analysis before generating requirements.');
    await run(() => store.reservePlan(req.user.uid));
    const requirements = await telemetry.withGeminiCalls(req, recordCall => run(() => planner.generateRequirements(saved, {...options, recordCall})));
    const project = await run(() => store.updateRequirements(req.user.uid, saved.id, saved.review, requirements));
    await telemetry.event('requirements_generated', telemetry.context(req), {status: requirements.status});
    res.json({project});
  }));
  return router;
}
