import React, {useState} from 'react';
import {footprintVertices} from '../../shared/layout-geometry.js';

function RoomDrawing({plan}) {
  const {width, depth} = plan.room;
  const pad = Math.max(width,depth)*.09;
  return <svg className="notes-drawing" role="img" aria-label="Suggested furniture arrangement" viewBox={`${-pad} ${-pad} ${width+2*pad} ${depth+2*pad}`}>
    <rect width={width} height={depth} fill="none" stroke="#b0c5af" strokeWidth=".04"/>
    {plan.items.map(item=><g key={item.id} transform={`translate(${item.x} ${item.y})`} fill={item.color} stroke="#162e26" strokeWidth=".025">
      {item.shape==='round' ? <circle cx={item.width/2} cy={item.width/2} r={item.width/2}/> :
        <polygon points={footprintVertices(item).map(point=>point.join(',')).join(' ')}/>}
    </g>)}
  </svg>;
}

export function furnitureNames(items) {
  const names = new Map(items.map(({id,name})=>[id,name]));
  return text => text.replace(/[A-Za-z0-9_-]+/g, word=>names.get(word) ?? word);
}

function requirementLines(change, requirements) {
  const lines = new Map();
  for (const id of change.requirementIds || []) {
    const statement = requirements.get(id)?.statement;
    if (!statement) continue;
    const plain = statement.replace(/^(?:Requested change|Prioritize|Retain):\s*/i,'');
    const key = plain.trim().toLowerCase().replace(/[.!?]+$/,'');
    if (!lines.has(key)) lines.set(key,plain);
  }
  return [...lines.values()];
}

export function LayoutNotes({plan,edited=false}) {
  const [section,setSection] = useState('placements');
  const nameItems = furnitureNames(plan.items);
  const requirements = new Map((plan.requirements || []).map(entry=>[entry.id,entry]));
  return <section className="layout-notes" aria-label="Layout notes">
    <header className="notes-cover"><div><h3>Layout notes</h3><p>{nameItems(plan.summary)}</p></div>
      <figure><RoomDrawing plan={plan}/><figcaption>{plan.room.width} × {plan.room.depth} m</figcaption></figure>
    </header>
    {edited && <p className="notes-revision">This layout was edited after the suggestion. The notes and diagram show the original suggestion.</p>}
    <div className="notes-switch" role="group" aria-label="Layout notes sections">
      <button type="button" aria-pressed={section==='placements'} onClick={()=>setSection('placements')}>Placements</button>
      <button type="button" aria-pressed={section==='checklist'} onClick={()=>setSection('checklist')}>Moving guide</button>
    </div>
    <div className="notes-columns" data-section={section}><section className="notes-furniture"><h4>Furniture placements</h4>
      <ul className="placement-reasons">{plan.changes.map(change=>{
        const item = plan.items.find(entry=>entry.id===change.itemId);
        if (!item) return null;
        const evidence = requirementLines(change,requirements);
        return <li key={item.id}><div className="notes-item-title"><span className="notes-swatch" style={{backgroundColor:item.color}}/><h5>{item.name}</h5></div>
          <p>{nameItems(change.reason)}</p>
          <dl className="notes-position"><div><dt>X</dt><dd>{item.x.toFixed(2)} m</dd></div><div><dt>Y</dt><dd>{item.y.toFixed(2)} m</dd></div><div><dt>Rotation</dt><dd>{item.angle}°</dd></div></dl>
          {evidence.length>0 && <details className="notes-evidence"><summary>Linked requirements ({evidence.length})</summary><ul>{evidence.map(line=><li key={line}>{nameItems(line)}</li>)}</ul></details>}
        </li>;
      })}</ul></section>
      <aside className="notes-sidebar">
        {plan.steps.length>0 && <section className="notes-checklist"><h4>Moving checklist</h4><ol>{plan.steps.map((step,index)=><li key={index}>{nameItems(step)}</li>)}</ol></section>}
        {[['unmetGoals','Unresolved goals'],['tradeoffs','Tradeoffs'],['cautions','Before you move']].map(([field,title])=>plan[field].length>0 && <details key={field} className="notes-extra" open={field==='unmetGoals'}><summary>{title}</summary><ul>{plan[field].map((line,index)=><li key={index}>{nameItems(line)}</li>)}</ul></details>)}
      </aside>
    </div>
  </section>;
}
