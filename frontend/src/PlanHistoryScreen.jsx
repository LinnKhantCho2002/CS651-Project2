import {SavedPositions} from './StartingPosition.jsx';
import {RoomViews} from './RoomPreview.jsx';
import {MovingPlan} from './MovingPlan.jsx';
import {PlacementReasons} from './PlacementReasons.jsx';
import React, {useEffect, useRef, useState} from 'react';
import {workspaceApi} from './workspace-api.js';
import {reportFailure, track} from './telemetry.js';

const title = plan => plan.label === `Version ${plan.number}` ? plan.label : `Version ${plan.number}: ${plan.label}`;
const date = value => new Date(value).toLocaleString();
const summary = version => ({id: version.id, number: version.number, label: version.label, createdAt: version.createdAt, source: version.source, itemCount: version.project.items.length});
export function PlanHistoryScreen({projectId, projectName, getDraft, disabled, onBusy, onSaved, onDiverged, onOpen, renderLayout}) {
  const [plans, setPlans] = useState([]), [cursor, setCursor] = useState(null), [detail, setDetail] = useState(null);
  const [label, setLabel] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [message, setMessage] = useState(''), [confirm, setConfirm] = useState(false);
  const active = useRef(null), pendingSave = useRef(null);
  async function run(kind, action) {
    active.current?.abort(); const request = new AbortController(); active.current = request;
    setBusy(kind); onBusy(true); setError(''); setMessage('');
    try {await action(request.signal);}
    catch (failure) {if (!request.signal.aborted) {reportFailure('projects', failure); setError(failure.message || 'Plan history could not be loaded. Try again.');}}
    finally {if (active.current === request) {active.current = null; setBusy(''); onBusy(false);}}
  }
  function refresh(replace = true) {
    if (!projectId) return;
    return run('loading', async signal => {
      const body = await workspaceApi.listVersions(projectId, replace ? null : cursor, signal);
      if (signal.aborted) return;
      setPlans(old => replace ? body.plans : [...new Map([...old, ...body.plans].map(plan => [plan.id, plan])).values()]); setCursor(body.nextCursor);
    });
  }
  useEffect(() => {
    setPlans([]); setCursor(null); setDetail(null); setConfirm(false); setLabel(''); setMessage(''); setError(''); pendingSave.current = null;
    refresh();
    return () => {active.current?.abort(); active.current = null; onBusy(false);};
  }, [projectId]);
  function save(event) {
    event.preventDefault(); let snapshot;
    try {snapshot = getDraft();} catch (failure) {setError(failure.message); return;}
    const data = structuredClone(snapshot.data), title = label.trim(), signature = JSON.stringify({data, title});
    if (pendingSave.current?.signature !== signature) pendingSave.current = {signature, id: crypto.randomUUID()};
    const requestId = pendingSave.current.id;
    return run('saving', async signal => {
      const result = await workspaceApi.saveVersion(projectId, requestId, title, data, signal);
      if (signal.aborted) return;
      pendingSave.current = null; setLabel(''); setDetail(result.version); setConfirm(false);
      setPlans(old => [summary(result.version), ...old.filter(plan => plan.id !== result.version.id)]);
      const editorState = ({room, items, review, layout, recommendationId}) => JSON.stringify({room, items, review, layout, recommendationId});
      if (editorState(result.project) === editorState(result.version.project)) {
        onSaved(snapshot.revision, result.project);
        setMessage(`Saved plan version ${result.version.number}. Earlier versions are unchanged.`);
      } else {
        onDiverged();
        setMessage(`Plan version ${result.version.number} is saved. The current project changed in another session. Reopen it before updating.`);
      }
    });
  }
  function view(id) {
    setConfirm(false);
    return run('opening', async signal => {const version = await workspaceApi.getVersion(projectId, id, signal); if (!signal.aborted) setDetail(version);});
  }
  const locked = !!busy || disabled;
  return <section className="panel plan-history" aria-labelledby="plan-history-title">
    <div className="eyebrow">SAVED PLAN VERSIONS</div><h2 id="plan-history-title">Plan versions{projectId ? ` — ${projectName}` : ''}</h2>
    {!projectId ? <p>Save a project or open one above to view and save its plan versions.</p> : <>
      <p className="muted">Each save keeps a new snapshot and updates your current project. Earlier versions stay unchanged. Updating the project alone does not create a version.</p>
      <form className="project-form" onSubmit={save}><label className="form-label">Version label (optional)<input className="form-control" maxLength={80} value={label} disabled={locked} onChange={event => setLabel(event.target.value)} placeholder="For example, Work corner" /></label><button className="btn btn-primary" disabled={locked}>{busy === 'saving' ? 'Saving version…' : 'Save plan version'}</button></form>
      <div className="project-list-heading"><h3>Saved versions</h3><button className="btn btn-outline-primary btn-sm" disabled={locked} onClick={() => refresh()}>Refresh plan history</button></div>
      {busy && <p role="status">{busy === 'saving' ? 'Saving a new version…' : busy === 'opening' ? 'Opening the saved snapshot…' : 'Loading plan history…'}</p>}
      {!busy && !error && !plans.length && <p>No plan versions saved yet. Your existing project layout is still available.</p>}
      {plans.length > 0 && <ol className="plan-version-list">{plans.map(plan => <li key={plan.id}><div><strong>{title(plan)}</strong><p className="small muted"><time dateTime={plan.createdAt}>{date(plan.createdAt)}</time> · {plan.itemCount} items · {plan.source === 'suggestion' ? 'AI suggestion' : 'Manual layout'}</p></div><button className="btn btn-outline-primary" disabled={locked} onClick={() => view(plan.id)} aria-label={`View plan version ${plan.number}`}>View version</button></li>)}</ol>}
      {cursor && <button className="btn btn-outline-primary" disabled={locked} onClick={() => refresh(false)}>Load older versions</button>}
      {detail && <article className="plan-version-detail" aria-label={`Saved plan version ${detail.number}`}>
        <h3>{title(detail)}</h3><p className="small muted">Saved {date(detail.createdAt)}. Viewing this snapshot does not change the editor.</p>
        <RoomViews key={detail.id} items={detail.project.items} room={detail.project.room} door={detail.project.review?.geometry.door} windows={detail.project.review?.geometry.windows}>
        {renderLayout(detail.project.items, detail.project.room, detail.project.review?.geometry.door, 'Saved plan version layout',detail.project.review?.geometry.windows)}
        </RoomViews>
        <button type="button" className="btn btn-primary" onClick={()=>window.print()}>Print moving plan</button>
        <SavedPositions inventory={detail.project.review?.inventory}/>
        <MovingPlan version={detail} renderLayout={renderLayout}/>
        <h4>Layout checks</h4><p>{detail.validation.warningCount ? `${detail.validation.warningCount} checks to review` : 'No footprint overlaps or boundary conflicts recorded.'} {!detail.validation.doorwayChecked && 'Doorway clearance was not confirmed for this snapshot.'}</p>
        {detail.validation.warnings.length > 0 && <ul>{detail.validation.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>}
        {detail.validation.warningCount > detail.validation.warnings.length && <p className="small muted">Showing the first {detail.validation.warnings.length} warnings.</p>}
        {detail.recommendation && <section><h4>Saved suggestion explanation</h4>{detail.editedSinceSuggestion && <p className="review-uncertainty">This layout was edited after the suggestion. These explanations describe the original suggestion.</p>}<p>{detail.recommendation.summary}</p>
          {[['changes', 'Reasons'], ['steps', 'Action checklist'], ['tradeoffs', 'Tradeoffs'], ['unmetGoals', 'Unresolved goals'], ['cautions', 'Assumptions and cautions']].map(([key, title]) => detail.recommendation[key].length > 0 && <section key={key}><h4>{title}</h4>{key === 'changes' ? <PlacementReasons plan={detail.recommendation}/> : <ul>{detail.recommendation[key].map((value, i) => <li key={i}>{value}</li>)}</ul>}</section>)}</section>}
        {!confirm ? <button className="btn btn-primary" disabled={locked} onClick={() => setConfirm(true)}>Open this version in editor</button> : <div className="review-uncertainty" role="group" aria-label="Confirm opening plan version"><p>Open version {detail.number} in the editor? Unsaved room edits and fresh photo/voice inputs will be replaced. This will not save over your current project.</p><div className="photo-actions"><button className="btn btn-outline-primary" onClick={() => setConfirm(false)}>Keep editing current layout</button><button className="btn btn-primary" onClick={() => {track('plan_version_opened'); onOpen(detail);}}>Open saved version</button></div></div>}
      </article>}
    </>}
    {error && <p className="review-uncertainty mt-3" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
  </section>;
}
