import React, {useState} from 'react';
import {photoPlacement} from '../../shared/reviewed-footprints.js';
import {anchorProblem} from '../../shared/starting-position.js';

export function StartingPosition({entry, room, start, onApply, disabled}) {
  const saved = entry.anchor;
  const status = entry.fixed ? 'Fixed' : saved?.source === 'measured' ? 'Measured' : saved ? 'Manually placed' : photoPlacement(entry) ? 'Photo estimate' : 'Needs placement';
  const [x, setX] = useState(String(saved?.x ?? start?.x ?? ''));
  const [y, setY] = useState(String(saved?.y ?? start?.y ?? ''));
  const [angle, setAngle] = useState(saved?.angle ?? start?.angle ?? 0);
  const [measured, setMeasured] = useState(saved?.source === 'measured');
  const [fixed, setFixed] = useState(!!entry.fixed);
  const anchor = {x:x.trim() ? Number(x) : NaN, y:y.trim() ? Number(y) : NaN, angle, source:measured ? 'measured' : 'placed'};
  const problem = anchorProblem({...entry, anchor}, room);
  return <details className="my-3"><summary><strong>Starting position</strong> · {status}</summary>
    <fieldset className="mt-2" disabled={disabled}>{!saved && !photoPlacement(entry) && <p className="small">The photos did not establish this location. The editor uses a temporary position until you place this piece.</p>}<p className="small">Measure from the left and top walls on the drawing to the nearest edge of this piece’s footprint. These distances describe your room before rearranging it.</p>
    <div className="dimension-grid">{[['Left wall (m)',x,setX],['Top wall (m)',y,setY]].map(([label,value,set])=><label key={label} className="dimension-field">{label}<input className="form-control" type="number" min="0" max="20" step=".01" value={value} onChange={e=>set(e.target.value)}/></label>)}</div>
    <label className="form-label mt-2">Starting orientation<select className="form-select" value={angle} onChange={e=>setAngle(Number(e.target.value))}><option value="0">0°</option><option value="90">90°</option></select></label>
    <label className="review-check"><input type="checkbox" checked={measured} onChange={e=>setMeasured(e.target.checked)}/> I measured both wall distances.</label>
    <label className="review-check"><input type="checkbox" checked={fixed} onChange={e=>setFixed(e.target.checked)}/> Keep this piece fixed in every layout.</label>
    {problem && <p className="small" role="status">{problem}</p>}
    <div className="photo-actions"><button type="button" disabled={!!problem} className="btn btn-outline-primary btn-sm" onClick={()=>onApply({anchor,fixed:fixed || undefined})}>Set starting position</button>
    {saved && <button type="button" className="btn btn-light btn-sm" onClick={()=>onApply({anchor:undefined,fixed:undefined})}>Use estimated position</button>}</div>
    </fieldset></details>;
}

export function SavedPositions({inventory = []}) {
  const positions = inventory.filter(entry => entry.anchor);
  if (!positions.length) return null;
  return <section><h3>Recorded starting positions</h3><ul>{positions.map(({id,name,anchor,fixed})=><li key={id}><strong>{name}</strong> · {anchor.source === 'measured' ? 'Measured' : 'Manually placed'} · left {anchor.x.toFixed(2)} m, top {anchor.y.toFixed(2)} m · {anchor.angle}°{fixed && ' · Fixed in place'}</li>)}</ul></section>;
}
