import React, {useRef, useState} from 'react';
import {MAX_OUTLINE_POINTS, validOutline} from '../../shared/layout-geometry.js';

function startingPoints(item) {
  if (item.outline) return item.outline.map(point => ({...point}));
  if (item.shape === 'round') return Array.from({length:16}, (_, index) => {
    const angle = index * Math.PI / 8;
    return {x:(1 + Math.cos(angle))/2, y:(1 + Math.sin(angle))/2};
  });
  return [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
}

// Furniture dimensions describe its outside bounds. Fit the traced perimeter
// to those same bounds before previewing, storing or checking collisions.
function fitToBounds(points) {
  if (points.length < 3) return [];
  const xs = points.map(p=>p.x), ys = points.map(p=>p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs)-left, depth = Math.max(...ys)-top;
  if (!width || !depth) return [];
  return points.map(p=>({x:(p.x-left)/width, y:(p.y-top)/depth}));
}

export function OutlineEditor({item,onApply,onCancel}) {
  const [points,setPoints] = useState(()=>startingPoints(item));
  const [selected,setSelected] = useState(0);
  const [tracing,setTracing] = useState(false);
  const svg = useRef(null), drag = useRef(null);
  const scale = 240/Math.max(item.width,item.depth);
  const w = item.width*scale, h = item.depth*scale;
  const viewBox = `-14 -14 ${w+28} ${h+28}`;
  const fitted = fitToBounds(points), valid = validOutline(fitted);
  const vertices = list => list.map(p=>`${p.x*w},${p.y*h}`).join(' ');
  function position(event) {
    const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.current.getScreenCTM().inverse());
    const fraction = n=>Math.max(0,Math.min(1,Math.round(n*1000)/1000));
    return {x:fraction(point.x/w), y:fraction(point.y/h)};
  }
  function move(index,point) {
    setPoints(previous=>previous.map((p,i)=>i===index?point:p));
  }
  function add(point,index) {
    if (points.length >= MAX_OUTLINE_POINTS) return;
    setPoints([...points.slice(0,index),point,...points.slice(index)]);
    setSelected(index);
  }
  function insert() {
    if (points.length < 2) {add(points.length ? {x:1,y:0} : {x:0,y:0},points.length);return;}
    const a = points[selected], b = points[(selected+1)%points.length];
    add({x:(a.x+b.x)/2,y:(a.y+b.y)/2},selected+1);
  }
  function remove() {
    setPoints(points.filter((_,i)=>i!==selected));
    setSelected(Math.max(0,selected-1));
  }
  const point = points[selected];
  return <section className="outline-editor" aria-label={`Edit outline for ${item.name}`}>
    <h3>Edit outline</h3>
    <p>Trace the outside edge from above, including any recesses. The preview fits your outline to this piece’s width and depth.</p>
    <svg ref={svg} className="outline-board" viewBox={viewBox} aria-label="Top-down outline drawing area"
      onPointerDown={e=>{if(tracing) add(position(e),points.length);}}
      onPointerMove={e=>{if(drag.current!==null) move(drag.current,position(e));}}
      onPointerUp={()=>{drag.current=null;}} onLostPointerCapture={()=>{drag.current=null;}}>
      <rect width={w} height={h} fill="#faf9f4" stroke="#859288" strokeDasharray="4 3"/>
      <polygon points={vertices(points)} fill={item.color} fillOpacity=".6" stroke="#31583d"/>
      {points.map((p,i)=><circle key={i} cx={p.x*w} cy={p.y*h} r={6} fill={i===selected?'#1c5033':'white'} stroke="#24553a" strokeWidth="2"
        onPointerDown={event=>{
          event.stopPropagation();setSelected(i);drag.current=i;
          svg.current.setPointerCapture(event.pointerId);
        }}/>)}
    </svg>
    <p>{tracing?'Tap around the edge in order. Drag a point to adjust it.':'Drag a point or adjust its position below.'}</p>
    <div className="photo-actions">
      <button type="button" className="btn btn-outline-primary btn-sm" onClick={()=>{setPoints([]);setSelected(0);setTracing(true);}}>Trace new outline</button>
      <button type="button" className="btn btn-light btn-sm" disabled={points.length>=MAX_OUTLINE_POINTS} onClick={insert}>Add point</button>
      <button type="button" className="btn btn-light btn-sm" disabled={!point} onClick={remove}>Remove point</button>
    </div>
    {point && <><label className="form-label w-100">Selected point<select className="form-select" value={selected} onChange={e=>setSelected(Number(e.target.value))}>
      {points.map((_,index)=><option value={index} key={index}>Point {index+1}</option>)}
    </select></label>
    <div className="dimension-grid">{['x','y'].map(axis=><label key={axis} className="dimension-field">Point {axis.toUpperCase()} (%)
      <input className="form-control" type="number" min="0" max="100" step="0.1" value={Math.round(point[axis]*1000)/10}
        onChange={e=>{const n=e.target.valueAsNumber;if(Number.isFinite(n)&&n>=0&&n<=100)move(selected,{...point,[axis]:n/100});}}/>
    </label>)}</div></>}
    {valid ? <div className="outline-preview"><svg viewBox={viewBox} aria-label="Saved outline preview"><polygon points={vertices(fitted)} fill={item.color} stroke="#31583d"/></svg><span>Plan preview<br/>{item.width} × {item.depth} m</span></div>
      : <p role="status">{points.length<3?'Add at least three points.':'Separate overlapping points and keep the edges from crossing.'}</p>}
    <div className="photo-actions"><button type="button" className="btn btn-primary" disabled={!valid} onClick={()=>onApply(fitted)}>Apply outline</button>
      <button type="button" className="btn btn-light" onClick={onCancel}>Cancel</button></div>
  </section>;
}
