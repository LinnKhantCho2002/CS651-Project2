import {LayoutNotes, furnitureNames} from './LayoutNotes.jsx';
import React, {useEffect, useRef, useState} from 'react';
import {DeskAccess} from './DeskAccess.jsx';
import {workspaceApi} from './workspace-api.js';
import {reportFailure} from './telemetry.js';
import {seatingAccessNotes} from '../../shared/furniture-facing.js';
import {suggestionSignature} from '../../shared/layout-suggestions.js';

export function RecommendationPanel({draft, projectId, problem, disabled, getDraft, renderLayout, onBusy, onApply, onUndo, canUndo}) {
  const [plan, setPlan] = useState(null), [pending, setPending] = useState(false), [error, setError] = useState(''), [applied, setApplied] = useState(false);
  const [compareSide,setCompareSide]=useState('after'), [selected,setSelected]=useState(null);
  const active = useRef(null), signature = suggestionSignature(draft);
  const accessNotes=React.useMemo(()=>plan ? seatingAccessNotes(plan.items,plan.room) : [],[plan]);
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
    <h2 id="recommendation-title">Suggest a new layout</h2>
    <p className="muted">Compare the suggested arrangement with your current layout before applying it.</p>
    <div className="photo-actions">
      <button className="btn btn-primary" onClick={generate} disabled={disabled || !!problem || pending}>{pending ? 'Generating suggestion…' : plan ? 'Generate another suggestion' : 'Suggest a new layout'}</button>
      {pending && <button className="btn btn-outline-primary" onClick={cancel}>Cancel suggestion</button>}
      {canUndo && <button className="btn btn-outline-primary" disabled={pending || disabled} onClick={() => {if (onUndo()) {setPlan(null); setApplied(false);}}}>Undo applied suggestion</button>}
    </div>
    {problem && <p className="app-note mt-3 mb-0">{problem}</p>}
    {pending && <p role="status" className="mt-3 mb-0">Generating and checking the layout…</p>}
    {error && <p role="alert" className="review-uncertainty mt-3 mb-0">{error}</p>}
    {plan && <div className="recommendation-result">

      {applied ? <p role="status">Suggestion applied. You can keep editing, undo it, or use Save project to keep it in your account.</p> : stale && <p role="status" className="review-uncertainty">Your room or goals changed. Generate a new suggestion before applying it.</p>}
      {accessNotes.length>0 && <aside className="review-uncertainty"><strong>Check the proposed arrangement</strong><ul>{accessNotes.map(note=><li key={note}>{note}</li>)}</ul></aside>}
      {!applied && <div className="photo-actions"><button className="btn btn-primary" disabled={disabled || pending || stale} onClick={() => {if (onApply(plan)) setApplied(true);}}>Apply suggested layout</button><button className="btn btn-outline-primary" disabled={pending} onClick={() => {setPlan(null); setError('');}}>Keep current layout</button></div>}
      {applied&&<a className="btn btn-primary" href="#saved">Save this arrangement</a>}
      <div className="mobile-compare" aria-label="Compare layouts">{['before','after'].map(side=><button key={side} className="btn btn-outline-primary" aria-pressed={compareSide===side} onClick={()=>setCompareSide(side)}>{side==='before'?'Current room':'Proposed room'}</button>)}</div>
      <div className="recommendation-comparison" data-side={compareSide}>
        <section><h4>Before this suggestion</h4>{renderLayout(plan.beforeItems, plan.room, plan.door, 'Layout before suggestion',plan.windows,selected,setSelected)}</section>
        <section><h4>Suggested layout</h4>{renderLayout(plan.items, plan.room, plan.door, 'Suggested top-down room plan',plan.windows,selected,setSelected)}</section>
      </div>
      <DeskAccess items={plan.items} room={plan.room} door={plan.door} inventory={draft.review?.inventory}/>
      <label>Inspect furniture<select className="form-select" value={selected||''} onChange={e=>setSelected(e.target.value)}><option value="">Choose an item</option>{plan.items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
      {selected&&<p>{furnitureNames(plan.items)(plan.changes.find(c=>c.itemId===selected)?.reason || '')}</p>}
      {!!plan.goals.length && <><h4>Goals considered</h4><ul>{plan.goals.map((goal, i) => <li key={i}>{goal}</li>)}</ul></>}
      <LayoutNotes plan={plan}/>

    </div>}
    <p className="app-note mt-3 mb-0">Suggestions keep each item’s footprint. Roomwise checks footprint overlaps, room bounds and doorway clearance. Verify measurements and walking space in your room.</p>
  </section>;
}
