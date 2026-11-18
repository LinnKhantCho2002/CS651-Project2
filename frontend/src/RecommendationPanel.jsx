import React, {useEffect, useRef, useState} from 'react';
import {workspaceApi} from './workspace-api.js';
import {reportFailure} from './telemetry.js';
import {suggestionSignature} from '../../shared/layout-suggestions.js';

export function RecommendationPanel({draft, projectId, problem, disabled, getDraft, renderLayout, onBusy, onApply, onUndo, canUndo}) {
  const [plan, setPlan] = useState(null), [pending, setPending] = useState(false), [error, setError] = useState(''), [applied, setApplied] = useState(false);
  const active = useRef(null), signature = suggestionSignature(draft);
  const stale = !!plan && !applied && plan.sourceSignature !== signature;
  useEffect(() => {active.current?.abort(); active.current = null; setPending(false); onBusy(false);}, [signature]);
  useEffect(() => {setPlan(null); setApplied(false); setError('');}, [projectId]);
  useEffect(() => () => {active.current?.abort(); onBusy(false);}, [onBusy]);
  function cancel() {active.current?.abort(); active.current = null; setPending(false); onBusy(false);}
  async function generate() {
    if (active.current) return;
    const request = new AbortController(); active.current = request; setError(''); setPlan(null); setApplied(false); setPending(true); onBusy(true);
    try {
      const snapshot = getDraft().data;
      const result = await workspaceApi.suggest(snapshot, projectId, request.signal);
      if (!request.signal.aborted && active.current === request) setPlan(result);
    } catch (failure) {
      if (!request.signal.aborted) {reportFailure('workspace', failure); setError(failure.message || 'A suggestion could not be generated. Your current layout is unchanged.');}
    } finally {if (active.current === request) {active.current = null; setPending(false); onBusy(false);}}
  }
  return <section className="panel recommendation-panel" aria-labelledby="recommendation-title">
    <div className="eyebrow">TRY A NEW ARRANGEMENT</div><h2 id="recommendation-title">Suggest a new layout</h2>
    <p className="muted">Use your reviewed goals and current furniture to explore another arrangement. Review the suggestion before choosing to apply it.</p>
    <div className="photo-actions">
      <button className="btn btn-primary" onClick={generate} disabled={disabled || !!problem || pending}>{pending ? 'Generating suggestion…' : plan ? 'Generate another suggestion' : 'Suggest a new layout'}</button>
      {pending && <button className="btn btn-outline-primary" onClick={cancel}>Cancel suggestion</button>}
      {canUndo && <button className="btn btn-outline-primary" disabled={pending || disabled} onClick={() => {if (onUndo()) {setPlan(null); setApplied(false);}}}>Undo applied suggestion</button>}
    </div>
    {problem && <p className="app-note mt-3 mb-0">{problem}</p>}
    {pending && <p role="status" className="mt-3 mb-0">Considering your goals, arranging furniture, and checking the result… Your current layout is kept.</p>}
    {error && <p role="alert" className="review-uncertainty mt-3 mb-0">{error}</p>}
    {plan && <div className="recommendation-result">
      <h3>{plan.summary}</h3>
      {applied ? <p role="status">Suggestion applied. You can keep editing, undo it, or use Save project to keep it in your account.</p> : stale && <p role="status" className="review-uncertainty">Your room or goals changed. Generate a new suggestion before applying it.</p>}
      <div className="recommendation-comparison">
        <section><h4>Before this suggestion</h4>{renderLayout(plan.beforeItems, plan.room, plan.door, 'Layout before suggestion')}</section>
        <section><h4>Suggested layout</h4>{renderLayout(plan.items, plan.room, plan.door, 'Suggested top-down room plan')}</section>
      </div>
      {!!plan.goals.length && <><h4>Goals considered</h4><ul>{plan.goals.map((goal, i) => <li key={i}>{goal}</li>)}</ul></>}
      <h4>Furniture changes</h4><ul>{plan.changes.map(change => <li key={change.itemId}><strong>{plan.items.find(item => item.id === change.itemId)?.name}:</strong> {change.reason}</li>)}</ul>
      {[['steps', 'Moving steps'], ['tradeoffs', 'Tradeoffs'], ['unmetGoals', 'Goals still to resolve'], ['cautions', 'Check in your room']].map(([key, label]) => plan[key].length > 0 && <section key={key}><h4>{label}</h4><ul>{plan[key].map((line, i) => <li key={i}>{line}</li>)}</ul></section>)}
      {!applied && <div className="photo-actions"><button className="btn btn-primary" disabled={disabled || pending || stale} onClick={() => {if (onApply(plan)) setApplied(true);}}>Apply suggested layout</button><button className="btn btn-outline-primary" disabled={pending} onClick={() => {setPlan(null); setError('');}}>Keep current layout</button></div>}
    </div>}
    <p className="app-note mt-3 mb-0">Suggestions retain every furniture item and its size. Rectangular overlap, room bounds and doorway clearance are checked; verify measurements and walking space yourself. Generating does not save or move your current layout.</p>
  </section>;
}
