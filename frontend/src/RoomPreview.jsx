import React,{useEffect,useRef,useState} from 'react';
import {appearance,furnitureStyles} from '../../shared/furniture-appearance.js';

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

export function RoomPreview({items,room,door,windows,selected,onSelect,onAppearance}) {
  const host=useRef(null),engine=useRef(null),[ready,setReady]=useState(false),[failure,setFailure]=useState(false);
  const [localId,setLocalId]=useState(null);
  const item=items.find(i=>i.id===(selected??localId))||items[0];
  const pick=id=>{setLocalId(id);onSelect?.(id);};
  const pickRef=useRef(pick);pickRef.current=pick;
  useEffect(()=>{
    let disposed=false;
    import('./room-scene.js').then(({mountScene})=>{
      if(disposed)return;
      engine.current=mountScene(host.current,id=>pickRef.current(id));setReady(true);
    }).catch(()=>{if(!disposed)setFailure(true);});
    return ()=>{disposed=true;engine.current?.dispose();engine.current=null;};
  },[]);
  useEffect(()=>{if(ready)engine.current.update({items,room,door,windows});},[ready,items,room,door,windows]);
  useEffect(()=>{if(ready)engine.current.select(item?.id);},[ready,item?.id]);
  const form=appearance(item);
  return <section className="room-preview" aria-label="3D room preview">
    <div className="room-model" ref={host}>{!ready&&<p role="status">{failure?'3D could not open. Use the floor plan to continue.':'Opening 3D view…'}</p>}</div>
    <div className="camera-controls" aria-label="3D camera controls">
      <button type="button" disabled={!ready} onClick={()=>engine.current.turn(-Math.PI/6)} aria-label="Orbit left">↶</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.turn(Math.PI/6)} aria-label="Orbit right">↷</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.zoom(1.2)} aria-label="Zoom in">+</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.zoom(1/1.2)} aria-label="Zoom out">−</button>
      <button type="button" disabled={!ready} onClick={()=>engine.current.home()}>Reset view</button>
    </div>
    <p className="small muted">Drag to orbit. Scroll or pinch to zoom. Blue marks windows and tan marks doorway clearance.</p>
    <div className="model-fields"><label>Furniture in 3D<select className="form-select" value={item.id} onChange={e=>pick(e.target.value)}>
      {items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
    {onAppearance&&<><label>Furniture style<select className="form-select" value={item.furnitureStyle??''} onChange={e=>onAppearance(item.id,{furnitureStyle:e.target.value||undefined})}>
      <option value="">Automatic ({furnitureStyles[appearance({...item,furnitureStyle:undefined}).style][0]})</option>
      {Object.entries(furnitureStyles).map(([key,[label]])=><option key={key} value={key}>{label}</option>)}</select></label>
      <HeightInput item={item} onChange={patch=>onAppearance(item.id,patch)}/></>}</div>
    <p className="small muted mb-0">{item.name} · {furnitureStyles[form.style][0]} · {form.height} m {item.height==null?'illustrative height':'entered height'}. Furniture details are illustrative.</p>
  </section>;
}

export function RoomViews({children,...props}) {
  const [view,setView]=useState('plan');
  return <><div className="room-view-switch" aria-label="Room view">
    <button type="button" aria-pressed={view==='plan'} onClick={()=>setView('plan')}>2D floor plan</button>
    <button type="button" aria-pressed={view==='model'} onClick={()=>setView('model')}>3D preview</button>
  </div>{view==='model'?<RoomPreview {...props}/>:children}</>;
}
