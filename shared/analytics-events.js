export const activityLabels = Object.freeze({
  analysis_completed: 'Analyses completed',
  project_saved: 'Project saves',
  project_opened: 'Project opens',
  plan_suggested: 'Layout suggestions',
  plan_version_saved: 'Plan versions saved',
  requirements_generated: 'Requirements generated',
});

export const browserEventLabels = Object.freeze({
  workspace_signed_in: 'Signed-in workspace visits',
  photos_selected: 'Photo selections imported',
  voice_recorded: 'Voice briefs recorded',
  analysis_started: 'Analyses started',
  analysis_failed: 'Analysis failures',
  analysis_reviewed: 'Reviewed layouts built',
  project_save_started: 'Project saves started',
  plan_requested: 'Layout suggestions requested',
  plan_failed: 'Layout suggestion failures',
  plan_applied: 'Layout suggestions applied',
  plan_version_save_started: 'Plan version saves started',
  plan_version_opened: 'Plan versions reopened',
});

export const ga4EventLabels = Object.freeze({...activityLabels, ...browserEventLabels,
  page_view: 'Page views', session_start: 'Session starts', project_deleted: 'Projects deleted',
  gemini_api_call: 'Gemini API calls'});
