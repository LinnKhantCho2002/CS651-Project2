import React,{useEffect,useRef,useState} from 'react';
import {appearance,furnitureStyles} from '../../shared/furniture-appearance.js';

import {DeskAccess} from './DeskAccess.jsx';
import {directions,bearingOf,furnitureFacing,seatingAccessNotes} from '../../shared/furniture-facing.js';

function HeightInput({item,onChange}) {
  const [draft,setDraft]=useState(item.height?.toString()??'');
  useEffect(()=>setDraft(item.height?.toString()??''),[item.id,item.height]);
  function commit(){
    if(!draft.trim()){if(item.height!=null)onChange({height:undefined});return;}
    const n=Number(draft);
    if(!Number.isFinite(n)||n<.01||n>20){setDraft(item.height?.toString()??'');return;}
    if(n!==item.height)onChange({height:n});
  }
  return <label>Measured height (m)<input className="form-control" type="number" min=".01" max="20" step=".01"
    placeholder={String(appearance(item).height)} value={draft} onChange={e=>setDraft(e.target.value)}
    onBlur={commit} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}}}/></label>;
}

export function RoomPreview({items,room,door,windows,selected,onSelect,onAppearance,onMove,fixedIds,inventory,onUnavailable}) {
  const host=useRef(null),engine=useRef(null),[ready,setReady]=useState(false);
  const [localId,setLocalId]=useState(null);
  const item=items.find(i=>i.id===(selected??localId))||items[0];
  const pick=id=>{setLocalId(id);onSelect?.(id);};
  const interaction=useRef(null);
  interaction.current={pick,onMove,fixedIds};
  useEffect(()=>{
    let disposed=false;
    import('./room-scene.js').then(({mountScene})=>{
      if(disposed)return;
      engine.current=mountScene(host.current,{
        onSelect:id=>interaction.current.pick(id),
        canMove:id=>!!interaction.current.onMove && !interaction.current.fixedIds?.has(id),
        onMove:(id,position)=>interaction.current.onMove?.(id,position)
      });
      setReady(true);
    }).catch(()=>{if(!disposed)onUnavailable();});
    return ()=>{disposed=true;engine.current?.dispose();engine.current=null;};
  },[]);
  useEffect(()=>{
    if (!ready) return;
    try {
      engine.current.update({items,room,door,windows});
    } catch {
      onUnavailable();
    }
  },[ready,items,room,door,windows]);
  useEffect(()=>{if(ready)engine.current.select(item?.id);},[ready,item?.id]);
  const form=appearance(item);
  const facing=furnitureFacing(item,items,room);

  return <section className="room-preview" aria-label="3D room preview">
    <div className="room-model" ref={host}>{!ready&&<p role="status">Opening 3D view…</p>}</div>
    <div className="camera-controls" aria-label="3D camera controls">
      <button type="button" disabled={!ready} onClick={()=>engine.current.turn(-Math.PI/6)} aria-label="Orbit left">↶</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.turn(Math.PI/6)} aria-label="Orbit right">↷</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.zoom(1.2)} aria-label="Zoom in">+</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.zoom(1/1.2)} aria-label="Zoom out">−</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.home()}>Reset view</button>
    </div>
    <p className="small muted">{onMove?'Drag a piece to move it. Drag the floor to orbit.':'Drag to orbit.'} Pinch or use + and − to zoom. Window and wall heights are approximate.</p>
    <div className="model-fields"><label>Furniture in 3D<select className="form-select" value={item.id} onChange={e=>pick(e.target.value)}>
      {items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
    {onAppearance&&<><label>Furniture style<select className="form-select" value={item.furnitureStyle??''} onChange={e=>onAppearance(item.id,{furnitureStyle:e.target.value||undefined})}>
      <option value="">Automatic ({furnitureStyles[appearance({...item,furnitureStyle:undefined}).style][0]})</option>
      {Object.entries(furnitureStyles).map(([key,[label]])=><option key={key} value={key}>{label}</option>)}</select></label>
      <HeightInput item={item} onChange={patch=>onAppearance(item.id,patch)}/>
      {facing && <label>Facing direction<select aria-label="Facing direction" className="form-select" value={item.facing??''} disabled={fixedIds?.has(item.id)} onChange={event=>{
        const side=event.target.value;
        if(!side) {onMove(item.id,{facing:undefined});return;}
        const angle=(item.angle + bearingOf(side)-bearingOf(facing.direction)+360)%360;
        onMove(item.id,item.angle%90 ? {angle,facing:side} : {facing:side});
      }}>
        <option value="">Automatic</option>{typeof item.facing==='number' && <option value={item.facing}>{item.facing}° clockwise from top</option>}{directions.map(side=><option key={side} value={side}>{side[0].toUpperCase()+side.slice(1)} of plan</option>)}</select></label>}</>}</div>
    {facing && <p className="small mb-1">{({'estimated':'Estimated front','chosen':'Chosen front','photo estimate':'Front estimated from photos','requested target':'Requested facing'})[facing.source]} · {facing.direction.endsWith('°') ? facing.direction+' clockwise from the top' : facing.direction+' of the floor plan'}{facing.source==='requested target' && ' · '+items.find(other=>other.id===item.faceTargetId)?.name}</p>}

    <p className="small muted mb-0">{item.name} · {furnitureStyles[form.style][0]} · {form.height} m {item.height==null?'default model height':'entered height'}.</p>
  </section>;
}

export function RoomViews({children,view:editorView,onViewChange,...props}) {
  const [localView,setLocalView]=useState('model');
  const [unavailable,setUnavailable]=useState(false);
  const notes=seatingAccessNotes(props.items,props.room);
  const view=editorView ?? localView;
  const setView=onViewChange ?? setLocalView;
  function choose(next) {setUnavailable(false);setView(next);}
  function showFloorPlan() {setUnavailable(true);setView('plan');}
  return <><div className="room-view-switch" role="group" aria-label="Room view">
    <button type="button" aria-pressed={view==='plan'} onClick={()=>choose('plan')}>2D floor plan</button>
    <button type="button" aria-pressed={view==='model'} onClick={()=>choose('model')}>3D view</button>
    {props.items.some(item=>appearance(item).style==='desk')&&<button type="button" aria-pressed={view==='access'} onClick={()=>choose('access')}>Desk access</button>}
  </div>{unavailable && <p role="status">The 3D view could not load. Your floor plan is open.</p>}
  {view==='model'?<RoomPreview {...props} onUnavailable={showFloorPlan}/>:view==='plan'?children:null}
  {view==='access'&&<DeskAccess {...props} expanded/>}
  {notes.length>0 && <aside className="review-uncertainty mt-3"><strong>Check the seating layout</strong><ul className="mb-0">{notes.map(note=><li key={note}>{note}</li>)}</ul></aside>}</>;
}
