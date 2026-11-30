import {furnitureFacing,bearingOf,directionOf} from '../../shared/furniture-facing.js';
import {RoomViews} from './RoomPreview.jsx';
import {rotationFrame,normalizeAngle} from '../../shared/layout-geometry.js';
import {keepAppearance,appearance} from '../../shared/furniture-appearance.js';
import {OutlineEditor} from './OutlineEditor.jsx';
import {WindowMarks} from './RoomOpenings.jsx';
import {reportFailure, track} from './telemetry.js';
import {RecommendationPanel} from './RecommendationPanel.jsx';
import {PlanHistoryScreen} from './PlanHistoryScreen.jsx';
import {planningProblem, suggestionSignature, validateSuggestion} from '../../shared/layout-suggestions.js';
import React,{useEffect,useRef,useState,useId,useMemo} from 'react';
import {createRoot} from 'react-dom/client';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';

import {homeUrl} from './components.jsx';
import {AuthProvider, SessionBar, useSession} from './auth.jsx';
import {PhotoImportPanel} from './PhotoImportPanel.jsx';
import {VoiceBriefRecorder} from './VoiceBriefRecorder.jsx';
import {anchorProblem} from '../../shared/starting-position.js';
import {StartingPosition} from './StartingPosition.jsx';
import {AnalysisReviewPanel, reviewProblem, startReview} from './AnalysisReviewPanel.jsx';
import {ProjectHistory} from './ProjectHistory.jsx';
import {workspaceApi} from './workspace-api.js';
import {buildRoomLayout, withEstimatedScale, layoutProblem, layoutSignature, checkRoomLayout, clampItem, footprint, round} from './room-layout.js';
import {shapedFootprint, reviewedFootprint} from '../../shared/reviewed-footprints.js';
import {footprintVertices} from '../../shared/layout-geometry.js';

const initialRoom={width:4.8,depth:4};
const initialItems=[
 {id:'sofa',name:'Sofa',x:.25,y:.6,width:2,depth:.85,angle:90,color:'#7b9277'},
 {id:'chair',name:'Armchair',x:3.5,y:.6,width:.75,depth:.75,angle:0,color:'#cfac89'},
 {id:'coffee',name:'Coffee table',x:2,y:1.5,width:1,depth:.6,angle:0,color:'#b3835c'},
 {id:'side',name:'Side table',x:1.2,y:3.1,width:.45,depth:.45,angle:0,color:'#c49b6c'},
 {id:'desk',name:'Desk',x:3.45,y:2.45,width:1.1,depth:.55,angle:0,color:'#b3835c'},
 {id:'deskchair',name:'Desk chair',x:3.8,y:3.1,width:.45,depth:.45,angle:0,color:'#a5af98'},
 {id:'shelf',name:'Shelf',x:4.35,y:1.25,width:1.2,depth:.3,angle:90,color:'#c5ac8b'}
];
const clone=items=>items.map(i=>({...i}));
const size=item=>{const box=footprint(item);return[box.width,box.depth]};
const clamp=clampItem;
const exampleDoor=room=>({x:.4,y:room.depth-.9,width:.9,depth:.9});
function NumericField({label,value,onChange,min=.2,max=8,step=.05,disabled=false}){
 const[draft,setDraft]=useState(String(value));useEffect(()=>setDraft(String(value)),[value]);
 return <label className="dimension-field"><span>{label}</span><input className="form-control" type="number" step={step} min={min} max={max} value={draft} disabled={disabled} onBlur={()=>{const n=Number(draft);if(!draft||!Number.isFinite(n)||n<min||n>max)setDraft(String(value))}} onChange={e=>{setDraft(e.target.value);const n=e.target.valueAsNumber;if(Number.isFinite(n)&&n>=min&&n<=max)onChange(round(n))}}/></label>;
}
function FrontMark({item,facing,clip}) {
 const frame=rotationFrame(item),toward=bearingOf(facing.direction);
 const local=normalizeAngle(toward-item.angle),sideways=local===90 || local===270;
 const depth=(sideways?item.width:item.depth)*100,width=(sideways?item.depth:item.width)*100;
 const cx=(frame.ox+(frame.c*item.width-frame.s*item.depth)/2)*100;
 const cy=(frame.oy+(frame.s*item.width+frame.c*item.depth)/2)*100;
 const seat=['sofa','armchair','chair'].includes(appearance(item).style);
 const tip=Math.min(6,depth*.095,width*.12);
 return <g clipPath={`url(#${clip})`} pointerEvents="none" aria-label={`Front toward ${facing.direction} of plan`}>
   <g transform={`translate(${cx} ${cy}) rotate(${toward-180})`}>
     {seat && <rect x={-width/2} y={-depth/2} width={width} height={depth*.14} fill="#17362c" opacity=".32"/>}
     <path transform={`translate(0 ${depth*.33})`} d={`M${-tip*.3} ${-tip*1.4} H${tip*.3} V${-tip*.35} H${tip} L0 ${tip} L${-tip} ${-tip*.35} H${-tip*.3} Z`} fill="#17362c" stroke="#fff" strokeWidth="1.2"/>
   </g></g>;
}
function FurnitureItem({item,facing,selected,editable,onSelect,onMove,example,svgRef,marker,markerSize}){
 const drag=useRef(null),clip='front-'+useId().replace(/:/g,'');const[w,d]=size(item);const scale=100;
 const label=example&&item.id==='deskchair'?'Chair':item.name,labelLimit=Math.max(3,Math.floor(w*scale/5));
 const surface=appearance(item).style;
 const fabric=['sofa','armchair','chair','bed','rug','stool'].includes(surface);
 const wood=['desk','table','cabinet','shelving'].includes(surface);
 const paint={id:clip+'-shape',fill:item.color,stroke:selected?'#233c32':'#ffffff',strokeWidth:selected?3:1};
 function point(e){return new DOMPoint(e.clientX,e.clientY).matrixTransform(svgRef.current.getScreenCTM().inverse())}
 function start(e){onSelect(item.id);if(!editable)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={point:point(e),x:item.x,y:item.y};}
 function move(e){if(!drag.current)return;const p=point(e),s=drag.current;onMove(item.id,{x:s.x+(p.x-s.point.x)/scale,y:s.y+(p.y-s.point.y)/scale})}
 function handleKey(event) {
   if(event.key==='Enter' || event.key===' ') {event.preventDefault();onSelect(item.id);return;}
   const delta = {ArrowUp:[0,-.1],ArrowDown:[0,.1],ArrowLeft:[-.1,0],ArrowRight:[.1,0]}[event.key];
   if(editable && delta) {event.preventDefault();onMove(item.id,{x:item.x+delta[0],y:item.y+delta[1]});}
 }
 return <g transform={`translate(${40+item.x*scale} ${40+item.y*scale})`} className={'furniture '+(selected?'chosen':'')} role={onSelect?'button':'img'} tabIndex={onSelect?0:undefined} aria-label={onSelect?'Select '+item.name.toLowerCase():item.name} aria-pressed={onSelect?selected:undefined} data-item={item.id} data-x={item.x} data-y={item.y} onPointerDown={onSelect?start:undefined} onPointerMove={move} onPointerUp={()=>drag.current=null} onPointerCancel={()=>drag.current=null} onLostPointerCapture={()=>drag.current=null} onClick={onSelect?()=>onSelect(item.id):undefined} onKeyDown={onSelect?handleKey:undefined}>
 <title>{item.name}</title>
 {item.shape === 'round' ? <circle className="furniture-footprint" cx={w*scale/2} cy={w*scale/2} r={w*scale/2} {...paint}/>
  : example && !(item.angle%180) ? <rect className="furniture-footprint" width={w*scale} height={d*scale} rx={item.id==='coffee'?10:5} {...paint}/>
  : <polygon className="furniture-footprint" points={footprintVertices(item).map(([x,y])=>`${round(x*scale)},${round(y*scale)}`).join(' ')} {...paint}/>}
 {(fabric||wood)&&<><defs><pattern id={clip+'-finish'} width={fabric?4:28} height={fabric?4:7} patternUnits="userSpaceOnUse" patternTransform={`rotate(${item.angle})`}>
   {fabric?<path d="M0 1H4M1 0V4" fill="none" stroke="#f8f2de" strokeWidth=".5" opacity=".4"/>:<path d="M0 2Q7 0 14 2T28 2" fill="none" stroke="#705039" strokeWidth=".8" opacity=".42"/>}
 </pattern><clipPath id={clip+'-surface'}><use href={`#${clip}-shape`}/></clipPath></defs>
 <rect width={w*scale} height={d*scale} fill={`url(#${clip}-finish)`} clipPath={`url(#${clip}-surface)`} pointerEvents="none"/></>}
 {example&&!(item.angle%90)&&item.id==='desk'&&<rect x={w*scale*.25} y={d*scale*.23} width={w*scale*.48} height={d*scale*.4} rx="2" fill="#365b49"/>}
 {example&&!(item.angle%90)&&item.id==='shelf'&&[.25,.5,.75].map(p=><path key={p} d={item.angle%180?`M2 ${d*scale*p}H${w*scale-2}`:`M${w*scale*p} 2V${d*scale-2}`} stroke="#8f7756" strokeWidth="2"/>)}
 {facing && <><defs><clipPath id={clip}><use href={`#${clip}-shape`}/></clipPath></defs><FrontMark item={item} facing={facing} clip={clip}/></>}
 {marker ? <text x={w*scale/2} y={d*scale/2} textAnchor="middle" dominantBaseline="central" fontSize={markerSize} fontWeight="700" fill="#1b3025">{marker}</text> : <text x={w*scale/2} y={d*scale/2+4} textAnchor="middle" className="furniture-label">{label.length>labelLimit?label.slice(0,labelLimit-1)+'…':label}</text>}
 </g>;
}
function RoomCanvas({items,room,door,windows,fixedIds,example=false,selected,onSelect,onMove=()=>{},editable=true,label}){
 const svgRef=useRef(null),gridId='room-grid-'+useId().replace(/:/g,''),W=room.width*100,D=room.depth*100;
 return <><svg ref={svgRef} className={'editor-canvas '+(!editable?'readonly':'')} viewBox={`0 0 ${W+80} ${D+90}`} role="group" aria-label={label||(editable?'Editable top-down room plan':'Original top-down room plan')}>
 <defs><pattern id={gridId} width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#e9e8de" strokeWidth=".5"/></pattern></defs>
 <rect width={W+80} height={D+90} rx="12" fill="#f2f3eb"/><rect x="40" y="40" width={W} height={D} fill="#fcfbf5"/><rect x="40" y="40" width={W} height={D} fill={`url(#${gridId})`}/>
 {example&&<rect x={40+W*.32} y={40+D*.27} width={W*.4} height={D*.42} rx="8" fill="#e6d8c1" opacity=".8"/>}
 <rect x="40" y="40" width={W} height={D} fill="none" stroke="#65765e" strokeWidth="5"/>
 {example&&<><path d={`M${40+W*.35} 40H${40+W*.65}`} stroke="#a8c6c0" strokeWidth="9"/><text x={40+W/2} y="25" textAnchor="middle" className="editor-ruler">Window · fixed</text>
 <rect x="80" y={D+36} width="90" height="9" fill="#f2f3eb"/><path d={`M80 ${D+40}V${D-50}A90 90 0 0 1 170 ${D+40}`} fill="#f6dbc3" fillOpacity=".3" stroke="#b98c6b" strokeDasharray="4 4" strokeWidth="1.5"/>
 <text x="125" y={D+68} textAnchor="middle" className="editor-ruler">Door · fixed</text>
 <circle cx={W+10} cy="76" r="14" fill="#80946f"/><circle cx={W+2} cy="70" r="10" fill="#9cac84"/></>}
 {windows?.length>0&&<g transform="translate(40 40) scale(100)"><WindowMarks room={room} windows={windows}/></g>}
 {!example&&door&&<g aria-label="Confirmed doorway clearance"><rect x={40+door.x*100} y={40+door.y*100} width={door.width*100} height={door.depth*100} fill="#f6dbc3" fillOpacity=".5" stroke="#b98c6b" strokeDasharray="4 4" strokeWidth="1.5"/><text x={40+(door.x+door.width/2)*100} y={40+(door.y+door.depth/2)*100} textAnchor="middle" className="editor-ruler">Door area</text></g>}
 <text transform={`translate(20 ${40+D/2}) rotate(-90)`} textAnchor="middle" className="editor-ruler">{room.depth.toFixed(2)} m{example?' · approximate':''}</text>
 <text x={40+W*.74} y={D+70} textAnchor="middle" className="editor-ruler">{room.width.toFixed(2)} m wide</text>
 {[...items].sort((a,b)=>Number(appearance(b).style==='rug')-Number(appearance(a).style==='rug')).map(i=><FurnitureItem facing={furnitureFacing(i,items,room)} marker={label ? items.indexOf(i)+1 : null} markerSize={(W+80)/27} key={i.id} item={i} selected={selected===i.id} editable={editable && !fixedIds?.has(i.id)} example={example} svgRef={svgRef} onSelect={onSelect} onMove={onMove}/>)}
 </svg>{label && <ol className="plan-legend">{items.map(i=>{const facing=furnitureFacing(i,items,room);return <li key={i.id}>{i.name}{facing && ` · faces ${facing.direction} (${facing.source})`}</li>})}</ol>}
 {windows?.length>0 && <p className="small muted">Blue wall segments mark windows. The dashed area marks the doorway clearance.</p>}</>;
}
function MeasurementPanel({feedback,positionControl,fixed,item,room,onUpdate,onRoom,onCalibrate,sofaWidth,editable,photoLayout=false,onShape,photoOutline,customOutline,shapeDisabled}){
 const [drawing,setDrawing]=useState(false);
 return <aside className="panel measurement-panel"><div className="eyebrow">SELECTED FURNITURE</div><h2>{item.name}</h2><p className="small muted">{fixed?'This piece stays at its recorded starting position. Change its starting position below to release it.':editable?'Use the controls below to move or rotate this piece. You can also drag it in either room view.':'Switch to Your layout to make changes.'}</p>

 <details className="editor-disclosure"><summary>Advanced <small>Optional</small></summary>{positionControl}
 {photoLayout && <><label className="form-label w-100">Footprint shape
   <select className="form-select" value={customOutline ? 'custom' : item.shape || (photoOutline ? 'photo' : 'bounds')} disabled={!editable || fixed || shapeDisabled}
     onChange={event=>onShape(event.target.value)}>
     {customOutline && <option value="custom">Your outline</option>}
     {photoOutline ? <option value="photo">Photo outline</option> : !item.shape && !customOutline && <option value="bounds">Estimated bounds</option>}
     <option value="rectangle">Rectangle</option><option value="round">Round</option>
   </select>
 </label>
 {drawing && editable && !shapeDisabled ? <OutlineEditor item={item} onCancel={()=>setDrawing(false)} onApply={outline=>{onShape('custom',undefined,outline);setDrawing(false);}}/>
   : <button type="button" className="btn btn-outline-primary mb-3" disabled={!editable || fixed || shapeDisabled} onClick={()=>setDrawing(true)}>Edit outline</button>}</>}
 {item.shape === 'round' ? <NumericField label="Diameter (m)" value={item.width} min={.01} max={20} disabled={!editable || fixed || shapeDisabled} onChange={diameter=>onShape('round',diameter)}/>
 : <div className="dimension-grid"><NumericField label="Width (m)" value={item.width} min={.01} max={20} disabled={!editable || fixed} onChange={width=>onUpdate({width})}/><NumericField label="Depth (m)" value={item.depth} min={.01} max={20} disabled={!editable || fixed} onChange={depth=>onUpdate({depth})}/></div>}{feedback&&<p role="status">{feedback}</p>}</details><p className="position-readout">Position: X {item.x.toFixed(2)} m · Y {item.y.toFixed(2)} m</p><div className="nudge-controls" aria-label="Move selected furniture"><button aria-label="Move left" disabled={!editable || fixed} onClick={()=>onUpdate({x:item.x-.1})}>←</button><button aria-label="Move up" disabled={!editable || fixed} onClick={()=>onUpdate({y:item.y-.1})}>↑</button><button aria-label="Move down" disabled={!editable || fixed} onClick={()=>onUpdate({y:item.y+.1})}>↓</button><button aria-label="Move right" disabled={!editable || fixed} onClick={()=>onUpdate({x:item.x+.1})}>→</button></div><NumericField label="Rotation (degrees clockwise)" min={0} max={359} step={1} value={item.angle} disabled={!editable || fixed} onChange={angle=>onUpdate({angle:Math.round(angle)})}/>
 <details className="editor-disclosure"><summary>Room scale</summary><p className="small muted mt-2">{photoLayout?'Adjust the draft scale here or enter measured dimensions in the room review.':'Start with estimated dimensions. Enter a sofa measurement you know to set the scale.'}</p>{sofaWidth!=null&&<NumericField label="Known sofa width (m)" value={sofaWidth} min={1.2} max={3} disabled={!editable} onChange={onCalibrate}/>}<div className="dimension-grid mt-3"><NumericField label="Room width (m)" value={room.width} min={.2} max={20} disabled={!editable} onChange={width=>onRoom({width})}/><NumericField label="Room depth (m)" value={room.depth} min={.2} max={20} disabled={!editable} onChange={depth=>onRoom({depth})}/></div><p className="small muted mt-2 mb-0">Confirm actual sizes and clearances before moving furniture.</p></details></aside>;
}
function Workspace({example}){
 const [roomView,setRoomView]=useState('plan');
 const session=useSession();
 const user=example ? null : session.user;
 const blankRoom={width:0,depth:0};
 const firstRoom=example ? initialRoom : blankRoom;
 const firstItems=example ? initialItems : [];
 const[room,setRoom]=useState({...firstRoom}),[originalRoom,setOriginalRoom]=useState({...firstRoom}),[items,setItems]=useState(()=>clone(firstItems)),[original,setOriginal]=useState(()=>clone(firstItems)),[selected,setSelected]=useState('side'),[mode,setMode]=useState('edit'),[notice,setNotice]=useState(''),[view,setView]=useState(['#history','#saved'].includes(location.hash) || (user && !location.hash && !location.search) ? 'saved':'editor');
 const [photos,setPhotos]=useState(null),[recording,setRecording]=useState(null),[inputEpoch,setInputEpoch]=useState(0);
 const [goal,setGoal]=useState(''),[step,setStep]=useState('photo'),[reviewFirst,setReviewFirst]=useState(false);
 function selectPhotos(next) {
   setPhotos(next);
   if(next) setStep('brief');
 }
 const [analysis,setAnalysis]=useState(null),[review,setReview]=useState(null),[progress,setProgress]=useState(''),[analysisError,setAnalysisError]=useState('');
 const [requirementResult,setRequirementResult]=useState(null);
 const [projectName,setProjectName]=useState(''),[revision,setRevision]=useState(0),[savedRevision,setSavedRevision]=useState(0);
 const [layoutContext,setLayoutContext]=useState(null);
 const [currentProjectId,setCurrentProjectId]=useState(null),[planningBusy,setPlanningBusy]=useState(false),[suggestionUndo,setSuggestionUndo]=useState(null);
 const [preserveExistingLayout,setPreserveExistingLayout]=useState(false);
 const [projectBusy,setProjectBusy]=useState(false),[historyBusy,setHistoryBusy]=useState(false),[versionEpoch,setVersionEpoch]=useState(0),[appliedRecommendationId,setAppliedRecommendationId]=useState(null);
 const layoutStale=!!layoutContext&&layoutContext.reviewSignature!==layoutSignature(review);
 const [recordingActive,setRecordingActive]=useState(false);
 const [nameDirty,setNameDirty]=useState(false);
 const mediaPending=step!=='layout' && !!(photos || goal.trim() || recording || recordingActive);
 const hasUnsaved=revision!==savedRevision || mediaPending || nameDirty;
 useEffect(()=>{
   if (!hasUnsaved) return;
   const warn=event=>{event.preventDefault();event.returnValue='';};
   window.addEventListener('beforeunload',warn);
   return ()=>window.removeEventListener('beforeunload',warn);
 },[hasUnsaved]);
 const analysisRequest=useRef(null);
 const markDirty=()=>setRevision(value=>value+1);
 useEffect(()=>{const change=()=>setView(['#history','#saved'].includes(location.hash)?'saved':'editor');window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[]);
 useEffect(()=>()=>analysisRequest.current?.abort(),[]);
 const editable=mode==='edit',shown=editable?items:original,shownRoom=editable?room:originalRoom,item=shown.find(i=>i.id===selected)||shown[0],warnings=checkRoomLayout(shown,shownRoom,layoutContext?.door||review?.geometry.door||(example?exampleDoor(shownRoom):null)),changed=items.filter((i,n)=>JSON.stringify(i)!==JSON.stringify(original[n])).length;
 const modelDoor=useMemo(()=>layoutContext?.door || review?.geometry.door || (example?exampleDoor(shownRoom):null),[layoutContext?.door,review?.geometry.door,example,shownRoom]);
 const modelWindows=useMemo(()=>review?.geometry.windows || (example?[{wall:'top',offset:shownRoom.width*.35,length:shownRoom.width*.3}]:undefined),[review?.geometry.windows,example,shownRoom.width]);
 const fixedIds=useMemo(()=>new Set(review?.inventory.filter(entry=>entry.fixed).map(entry=>entry.id)),[review?.inventory]);
 function update(id,patch) {
   if (review?.inventory.some(entry => entry.id === id && entry.fixed)) return;
   if (sourceEntry?.customFootprint && item.id===id && !layoutStale && ('width' in patch || 'depth' in patch)) {
     correctShape('custom',undefined,item.outline,{width:item.width,depth:item.depth,...patch});
     return;
   }
   setItems(old=>old.map(current=>{
     if (current.id!==id) return current;
     const moved={...current,...patch};
     if (!('facing' in patch) && patch.angle!==undefined && patch.angle!==current.angle) {
       const front=furnitureFacing(current,old,room);
       if(front) {
         const side=directionOf(bearingOf(front.direction)+patch.angle-current.angle);
         moved.facing=side.endsWith('°') ? parseInt(side,10) : side;
       }
     }
     if (moved.facing===undefined) delete moved.facing;
     return clamp(moved,room);
   }));
   setNotice(('width' in patch || 'depth' in patch) ? 'Furniture size updated. Save your room to keep it.' : '');markDirty();
 }
 const sourceEntry = review?.inventory.find(entry=>entry.id===item?.id);
 function recordPosition(patch) {
   if (!sourceEntry || !layoutContext || layoutStale) return;
   const nextReview = {...review,inventory:review.inventory.map(entry=>entry.id === item.id ? {...entry,...patch} : entry)};
   let built;
   try {built = buildRoomLayout(nextReview);} catch (error) {setNotice(error.message);return;}
   const corrected = built.items.find(entry=>entry.id === item.id);
   const replace = list => list.map(entry=>entry.id === item.id ? keepAppearance(corrected,entry) : entry);
   setOriginal(replace); setItems(replace); setReview(nextReview);
   setLayoutContext({...layoutContext,startingItems:replace(layoutContext.startingItems),reviewSignature:layoutSignature(nextReview),photoPlacementCount:built.layout.photoPlacementCount});
   setSuggestionUndo(null); setAppliedRecommendationId(null); markDirty();
   setNotice(patch.anchor ? 'Starting position updated. Save your room to keep it.' : 'Estimated starting position restored.');
 }
 function correctShape(choice, diameter, outline, size=item) {
   if (!item || layoutStale) return;
   const shape = ['round','rectangle'].includes(choice) ? choice : undefined;
   const {shape: previousShape, diameter: previousDiameter, customFootprint: previousFootprint, ...source} = sourceEntry || {};
   const customFootprint = outline ? {outline,width:size.width,depth:size.depth} : undefined;
   const nextEntry = {...source, ...(customFootprint ? {customFootprint} : {}), ...(shape ? {shape} : {}),
     ...(shape === 'round' ? {diameter: diameter ?? Math.min(item.width,item.depth)} : {})};
   if (customFootprint && nextEntry.dimensions && (nextEntry.dimensions.width!==size.width || nextEntry.dimensions.depth!==size.depth)) {
     delete nextEntry.dimensions;
   }
   const geometry = reviewedFootprint(nextEntry, room) || customFootprint || shapedFootprint(item,shape,nextEntry.diameter);
   if (sourceEntry?.anchor && anchorProblem(nextEntry,room)) {setNotice(anchorProblem(nextEntry,room));return;}
   const replace = list => list.map(current => {
     if (current.id !== item.id) return current;
     const {outline, shape: oldShape, ...rest} = current;
     return clamp({...rest, ...geometry, x:current.x, y:current.y, angle:current.angle},room);
   });
   setItems(replace);
   setOriginal(replace);
   if (sourceEntry) {
     const nextReview = {...review, inventory:review.inventory.map(entry=>entry.id===item.id ? nextEntry : entry)};
     setReview(nextReview);
     if (layoutContext) setLayoutContext({...layoutContext, startingItems:replace(layoutContext.startingItems), reviewSignature:layoutSignature(nextReview)});
   }
   setSuggestionUndo(null);
   setNotice('Footprint updated. Save a version to keep this arrangement.');
   markDirty();
 }
 function measureAxis(id,axis,value) {
   if(!review || layoutStale || !Number.isFinite(value) || value<.01 || value>20)return 'Check the value and current room review.';
   const updateSize=list=>list.map(piece=>piece.id===id?{...piece,[axis]:round(value)}:piece);
   const crossesWall=(list,bounds)=>updateSize(list).some(piece=>{
     if(piece.id!==id)return false;
     const box=footprint(piece);
     return piece.x+box.width>bounds.width+.001 || piece.y+box.depth>bounds.depth+.001;
   });
   if(crossesWall(items,room)||crossesWall(original,originalRoom))return 'This size would cross a wall. Check the starting position first.';
   const next={...review,inventory:review.inventory.map(entry=>entry.id===id?{...entry,measuredAxes:{...entry.measuredAxes,[axis]:round(value)}}:entry)};
   setReview(next);setItems(updateSize);setOriginal(updateSize);
   if(layoutContext)setLayoutContext({...layoutContext,startingItems:updateSize(layoutContext.startingItems),reviewSignature:layoutSignature(next)});
   markDirty();setSuggestionUndo(null);setAppliedRecommendationId(null);setNotice('Measurement applied. Save your room to keep it.');
 }
 function editAppearance(id,patch) {
   const replace=list=>list.map(entry=>entry.id===id ? keepAppearance(entry,{...entry,...patch}) : entry);
   setItems(replace);setOriginal(replace);
   setLayoutContext(current=>current?{...current,startingItems:replace(current.startingItems)}:current);
   setSuggestionUndo(current=>current?{...current,before:replace(current.before),applied:JSON.stringify(replace(JSON.parse(current.applied)))}:current);
   markDirty();
 }
 function resize(patch){setAppliedRecommendationId(null);setSuggestionUndo(null);const next={...room,...patch};if(review?.inventory.some(entry=>anchorProblem(entry,next))){setNotice("A recorded starting footprint would cross a wall. Adjust its starting position first.");return;}setRoom(next);setItems(old=>old.map(i=>clamp(i,next)));if(!layoutContext){setOriginalRoom(next);setOriginal(old=>old.map(i=>clamp(i,next)))}else{setReview(previous=>previous?{...previous,geometry:{...previous.geometry,...next,confirmed:false}}:previous)}setNotice('Room dimensions updated. Check doorway clearance and furniture sizes.');markDirty()}
 function calibrate(width){setAppliedRecommendationId(null);setSuggestionUndo(null);const sofa=items.find(i=>i.id==='sofa');if(!sofa)return;const ratio=width/sofa.width;const scale=list=>list.map(i=>({...i,x:round(i.x*ratio),y:round(i.y*ratio),width:round(i.width*ratio),depth:round(i.depth*ratio)}));setRoom(r=>({width:round(r.width*ratio),depth:round(r.depth*ratio)}));setOriginalRoom(r=>({width:round(r.width*ratio),depth:round(r.depth*ratio)}));setItems(scale);setOriginal(scale);setNotice('Floor plan rescaled using your sofa measurement.');markDirty()}
 function reset(){
   setAppliedRecommendationId(null);
   setSuggestionUndo(null);
   setRoom({...originalRoom});
   setItems(clone(original));
   const reviewBelongsToLayout = !review || !layoutContext || review.analysisId === layoutContext.analysisId;
   if (layoutContext && !reviewBelongsToLayout) {
     // The canvas can be reset independently, but a newer analysis owns its
     // measurements. Do not replace those measurements with the old layout's
     // geometry or confirmation state.
     setMode('edit');
     setNotice('Restored the starting layout. The newer room review was kept for review.');
     markDirty();
     return;
   }
   const sameDoor = review && layoutContext && ['x', 'y', 'width', 'depth'].every(key => review.geometry.door[key] === layoutContext.door[key]) && review.geometry.door.confirmed;
   const keptDoorwayEdit = !!(review && layoutContext && !sameDoor);
   if (layoutContext) {
     setReview(previous => {
       if (!previous) return previous;
       // A doorway edit is a reviewed measurement, not canvas state. Keep a
       // pending edit visible instead of silently replacing it with the
       // starting estimate; the unchecked state makes it explicit that it
       // must be confirmed again before saving or rebuilding.
       const currentDoorMatchesStart = ['x', 'y', 'width', 'depth'].every(key => previous.geometry.door[key] === layoutContext.door[key]) && previous.geometry.door.confirmed;
       return {...previous, geometry: {...previous.geometry, width: originalRoom.width, depth: originalRoom.depth, confirmed: previous.geometry.scaleMode === 'estimated' ? previous.geometry.confirmed && previous.geometry.width === originalRoom.width && previous.geometry.depth === originalRoom.depth : true,
         door: currentDoorMatchesStart ? {...layoutContext.door, confirmed: true} : {...previous.geometry.door, confirmed: false}}};
     });
   }
   setMode('edit');
   setNotice(keptDoorwayEdit ? 'Restored the starting layout. Pending doorway edits were kept for review.' : 'Restored the starting layout.');
   markDirty();
 }
 function suggest(){setMode('edit');setItems(old=>old.map(i=>i.id==='side'?clamp({...i,x:1.12*room.width/4.8,y:.62*room.depth/4},room):i));setSelected('side');setNotice('Moved the side table out of the door area. Keep adjusting the layout to suit you.');markDirty()}

 // Keep a failed request recoverable and discard responses from a canceled workspace.
 function cancelAnalysis() {
   analysisRequest.current?.abort(); analysisRequest.current=null; setProgress('');
 }
 async function analyze() {
   if (analysisRequest.current || !photos || recordingActive) return;
   if (review && !window.confirm('Replace the current review with a new analysis?')) return;
   const request=new AbortController(); analysisRequest.current=request; setAnalysisError(''); setProgress('Reading your room photos…');
   try {
     const result=await workspaceApi.analyze({photos,recording,goal,signal:request.signal,onStatus:message=>{if(!request.signal.aborted)setProgress(message)}});
     if (!request.signal.aborted) {
       const fresh = startReview(result, blankRoom);
       setAppliedRecommendationId(null); setSuggestionUndo(null); setAnalysis(result); setReview(fresh);
       setLayoutContext(null); setPreserveExistingLayout(false); setItems([]); setOriginal([]);
       setRoom({...blankRoom}); setOriginalRoom({...blankRoom}); setRoomView('plan'); setStep('layout'); markDirty();
       const estimate = withEstimatedScale(fresh);
       if (!reviewFirst && !layoutProblem(estimate)) buildLayout(estimate, true);
     }
   } catch(error) {if(!request.signal.aborted){reportFailure('analysis',error);setAnalysisError(error.message);}}
   finally {if(analysisRequest.current===request){analysisRequest.current=null;setProgress('');}}
 }
 function buildLayout(nextReview = review, freshAnalysis = false) {
   if(!freshAnalysis&&(layoutContext||preserveExistingLayout)&&!window.confirm('Replace your current canvas edits with a new starting estimate from this review?'))return;
   try {
     const result=buildRoomLayout(nextReview);
     if(!freshAnalysis && (layoutContext?.analysisId===nextReview.analysisId || preserveExistingLayout)) {
       const prior=new Map(items.map(i=>[i.id,i]));
       result.items=result.items.map(i=>keepAppearance(i,prior.get(i.id)));
       result.layout.startingItems=structuredClone(result.items);
     }
     setReview(nextReview);setRoom(result.room);setItems(result.items);setOriginalRoom({...result.room});setOriginal(clone(result.items));
     setAppliedRecommendationId(null);setSuggestionUndo(null);setLayoutContext(result.layout);setPreserveExistingLayout(false);setSelected(result.items[0].id);setMode('edit');location.hash='editor';setView('editor');
     setNotice('Layout built. Select a piece to adjust its size or position.');markDirty();
     track('analysis_reviewed');
     requestAnimationFrame(()=>document.getElementById('room-canvas-section')?.scrollIntoView({behavior:'smooth',block:'start'}));
   } catch(error) {reportFailure('workspace',error);setNotice(error.message);}
 }
 function loadProject(project, destination='editor') {
   setRoomView('plan'); setStep(project?'layout':'photo'); setGoal(''); setReviewFirst(false);
   rememberRequirements(project);
   setAppliedRecommendationId(project?.recommendationId||null);setSuggestionUndo(null);setCurrentProjectId(project?.id||null);cancelAnalysis();setAnalysisError('');setAnalysis(null);setPhotos(null);setRecording(null);setRecordingActive(false);setInputEpoch(value=>value+1);
   const nextRoom=project?.room||blankRoom,nextItems=project?.items||[];
   setRoom({...nextRoom});setOriginalRoom({...project?.layout?.startingRoom||nextRoom});setItems(clone(nextItems));setOriginal(clone(project?.layout?.startingItems||nextItems));setLayoutContext(project?.layout?structuredClone(project.layout):null);
   // Older account projects already contain a user-arranged canvas. Metadata
   // becomes mandatory only after the user explicitly builds a new estimate.
   setPreserveExistingLayout(!!(project?.id&&project.review&&!project.layout));
   setSelected(nextItems.some(i=>i.id==='side')?'side':nextItems[0]?.id);setMode('edit');setNotice('');
   setNotice(project?`Editing ${project.name}.`:'Started a new room draft.');setProjectName(project?.name||'');setReview(project?.review||null);setRevision(0);setSavedRevision(0);location.hash=destination;setView(destination);
   if(project && destination==='editor')requestAnimationFrame(()=>document.getElementById('room-canvas-section')?.scrollIntoView({block:'start'}));
 }
 function getDraft() {
   const problem=reviewProblem(review);if(problem)throw new Error(problem);
   if(review&&!layoutContext&&!preserveExistingLayout)throw new Error('Build your editable layout before saving this project.');
   if(!items.length || example)throw new Error('Build your room layout before saving.');
   if(layoutStale)throw new Error('The review has changed. Update your editable layout before saving this project.');
   return {revision,data:{room:{...room},items:clone(items),review,...(layoutContext?{layout:structuredClone(layoutContext)}:{}),...(appliedRecommendationId?{recommendationId:appliedRecommendationId}:{})}};
 }
 function applySuggestion(plan) {
   const draft={room,items,review};
   if(plan.sourceSignature!==suggestionSignature(draft)){setNotice('Your room changed. Generate a new suggestion before applying it.');return false;}
   try {
     const next=validateSuggestion(draft,plan.items);
     setSuggestionUndo({before:clone(items),applied:JSON.stringify(next),recommendationId:appliedRecommendationId});setAppliedRecommendationId(plan.id);setItems(next);setMode('edit');markDirty();track('plan_applied');
     setNotice('Suggestion applied to the editor. Keep editing or save your project.');return true;
   } catch(error){reportFailure('workspace',error);setNotice(error.message);return false;}
 }
 function undoSuggestion() {
   if(!suggestionUndo)return false;
   if(JSON.stringify(items)!==suggestionUndo.applied&&!window.confirm('Undo the suggestion and the furniture edits made after applying it?'))return false;
   setAppliedRecommendationId(suggestionUndo.recommendationId||null);setItems(clone(suggestionUndo.before));setSuggestionUndo(null);setMode('edit');markDirty();setNotice('Restored the layout from before the suggestion.');return true;
 }
 function rememberRequirements(project, sourceReview = project?.review) {
   setRequirementResult(project?.requirements ? {review: JSON.stringify(sourceReview), value: project.requirements} : null);
 }
 const requirements = requirementResult?.review === JSON.stringify(review) ? requirementResult.value : null;
 const planDraft={room,items,review};
 const planProblem=review&&!layoutContext&&!preserveExistingLayout?'Build your editable layout before requesting a suggestion.':layoutStale?'Update your editable layout to match the review before requesting a suggestion.':reviewProblem(review)||planningProblem(planDraft);
 const lockedInputs=!!progress||planningBusy||historyBusy||projectBusy;
 const capture=user&&<div id="room-inputs" className="studio-inputs" hidden={view!=='editor'}>
 <section hidden={step!=='photo'} className="room-source-step">
   <PhotoImportPanel key={'photos-'+inputEpoch} onSelectionChange={selectPhotos} disabled={lockedInputs}/>
   <img className="room-source-art" src="images/room-cutaway.jpg" alt="Illustrated cutaway of a living room"/>
   {photos&&<button className="btn btn-outline-primary" onClick={()=>setStep('brief')}>Keep selected photos</button>}
 </section>
 <section hidden={step!=='brief'} className="panel room-brief-step">
   <button className="btn btn-link back-to-photo" disabled={lockedInputs||recordingActive} onClick={()=>setStep('photo')}>← Room photo</button>
   <div className="brief-columns"><div><h2>What would you like to change?</h2><p>Continue with your photo, or add a goal.</p>
   <details className="editor-disclosure" key={'goal-'+inputEpoch}><summary>Add a goal (optional)</summary>
   <label className="form-label w-100">Type your goal<textarea className="form-control" disabled={lockedInputs} maxLength={1000} value={goal} onChange={e=>setGoal(e.target.value)}/></label>
   <VoiceBriefRecorder key={'voice-'+inputEpoch} onChange={setRecording} onActive={setRecordingActive} disabled={lockedInputs}/></details>
   <details className="editor-disclosure"><summary>Advanced <small>Optional</small></summary>
   <label><input type="checkbox" checked={reviewFirst} disabled={lockedInputs} onChange={e=>setReviewFirst(e.target.checked)}/> Review furniture and measurements before building</label></details>
   <button className="btn btn-primary" disabled={!photos||recordingActive||lockedInputs} onClick={analyze}>{progress?'Analyzing…':review?'Analyze room again':'Analyze room'}</button>
   {progress&&<><button className="btn btn-link" onClick={cancelAnalysis}>Cancel analysis</button><p role="status">{progress}</p></>}
   {analysisError&&<p role="alert">{analysisError}</p>}</div>
   {photos&&<div className="brief-photos">{photos.items.map(photo=><img key={photo.id} src={photo.url} alt={photo.filename}/>)}</div>}</div>
 </section>
 {step!=='layout'&&items.length>0&&<button className="btn btn-link" disabled={lockedInputs||recordingActive} onClick={()=>setStep('layout')}>Return to current layout</button>}
 {step==='layout'&&<button className="btn btn-outline-primary" onClick={()=>setStep('photo')}>Change room photos</button>}
 {review&&step==='layout'&&<details className="editor-disclosure review-disclosure" open={!items.length || layoutStale || analysis?.id !== layoutContext?.analysisId && !!analysis}><summary>Room review</summary><AnalysisReviewPanel analysis={analysis} review={review} photos={photos} onChange={value=>{setReview(value);markDirty()}} onBuild={buildLayout} hasLayout={!!layoutContext||preserveExistingLayout} layoutStale={layoutStale} disabled={!!progress||planningBusy||historyBusy}/></details>}</div>;
 const scrollToSection=id=>document.getElementById(id)?.scrollIntoView({block:'start'});
 return <div className="studio-shell"><a className="skip-link" href="#main-content" onClick={event=>{event.preventDefault();document.getElementById('main-content')?.focus()}}>Skip to content</a>
 <aside className="studio-nav"><a href={homeUrl} className="studio-brand"><span aria-hidden="true" className="studio-mark"/>Roomwise</a>
 <nav className="workspace-tabs" aria-label="Room planner views"><a href="#editor" aria-current={view==='editor'?'page':undefined} className={view==='editor'?'active':''}><span aria-hidden="true" className="nav-icon">⌗</span>Room editor</a><a href="#saved" aria-current={view==='saved'?'page':undefined} className={view==='saved'?'active':''}><span aria-hidden="true" className="nav-icon">▤</span>My saved layouts</a></nav>
 {view==='editor'&&user&&items.length>0&&<div className="studio-shortcuts"><button onClick={()=>{setStep(photos?'brief':'photo');requestAnimationFrame(()=>scrollToSection('room-inputs'))}}>Photos and brief</button><button onClick={()=>scrollToSection('recommendation-title')}>Layout suggestions</button></div>}
 <div className="studio-account">{example?<a className="btn btn-primary" href="login.html">Plan my room</a>:<SessionBar beforeLeave={()=>!hasUnsaved || window.confirm('Sign out and discard unsaved inputs and edits?')}/>}<a className="studio-privacy" href="privacy.html">Privacy and photo access</a></div></aside>
 <main id="main-content" tabIndex={-1} className={'editor-app studio-main'+(user && view==='editor' && step!=='layout' ? ' capture-active' : '')}>
 <header className="editor-heading"><div><h1>{example?'Explore the example room':view==='saved'?'Your rooms':projectName||'Plan your room'}</h1>
 {(view==='saved'||items.length>0)&&<p>{view==='saved'?'Projects and saved arrangements':room.width.toFixed(2)+' × '+room.depth.toFixed(2)+(review?.geometry.scaleMode==='estimated' && !review.geometry.confirmed ? ' m (estimated)' : ' m')+'  ·  '+items.length+' furniture pieces'}</p>}</div>
 </header>
 {user&&<ProjectHistory inEditor={view==='editor'} hasLayout={items.length>0&&step==='layout'} onFirstEmpty={()=>{location.hash='editor'; setView('editor')}} hasDraft={!!(items.length || review)} onHistory={()=>{location.hash='saved';setView('saved')}} onBusy={setProjectBusy} refreshKey={versionEpoch} getDraft={getDraft} onOpen={loadProject} onNew={destination=>loadProject(null,destination)} onSaved={(savedAt,project)=>{setSavedRevision(savedAt);setProjectName(project.name);setCurrentProjectId(project.id);rememberRequirements(project,review)}} onRequirements={project=>rememberRequirements(project,review)} canGenerate={!!review} onNameDirty={setNameDirty} mediaPending={mediaPending} dirty={revision!==savedRevision} disabled={!!progress||planningBusy||historyBusy}/>}
 <div className="saved-workspace" hidden={view!=='saved'}>
 {view==='saved'&&(user?<PlanHistoryScreen projectId={currentProjectId} projectName={projectName} getDraft={getDraft} disabled={!!progress||planningBusy||projectBusy} onBusy={setHistoryBusy}
   onSaved={(savedAt,project)=>{setSavedRevision(savedAt);setProjectName(project.name);rememberRequirements(project);setVersionEpoch(value=>value+1)}} onDiverged={markDirty}
   onOpen={version=>{loadProject({...version.project,id:currentProjectId,name:projectName});markDirty();setView('editor');setNotice(`Opened plan version ${version.number}. Save your project or a new version to keep this layout.`)}}
   renderLayout={(list,planRoom,door,label,windows,selection,onSelect)=><RoomCanvas items={list} room={planRoom} door={door} windows={windows} selected={selection} onSelect={onSelect} editable={false} label={label}/>}/>:<section className="panel"><h2>My saved layouts</h2><p>Sign in to save projects and browse their plan versions.</p><a className="btn btn-primary" href="login.html">Sign in</a></section>)}
 </div>
 {capture}
 {view==='editor'&&items.length>0&&(example||step==='layout')&&<>
 <div className="editor-workspace"><section className="panel canvas-panel" id="room-canvas-section"><div className="canvas-toolbar"><div><h2>{editable?'Your layout':layoutContext?'Starting estimate':'Original layout'}</h2></div><div className="comparison-switch"><button aria-pressed={!editable} onClick={()=>setMode('original')}>{layoutContext?'Starting estimate':'Original'}</button><button aria-pressed={editable} onClick={()=>setMode('edit')}>Your layout</button></div></div><RoomViews view={roomView} onViewChange={setRoomView} key={currentProjectId||'draft'} items={shown} room={shownRoom} door={modelDoor} windows={modelWindows} onMove={editable?update:undefined} fixedIds={fixedIds} inventory={review?.inventory} selected={selected} onSelect={setSelected} onMeasure={editable && !layoutStale && review ? measureAxis : undefined} onAppearance={editable?editAppearance:undefined}><RoomCanvas items={shown} room={shownRoom} door={layoutContext?.door||review?.geometry.door} example={example} windows={review?.geometry.windows} selected={selected} onSelect={setSelected} onMove={update} editable={editable} fixedIds={fixedIds}/><p className="diagram-caption">Drag furniture to move it · tap to select · arrow keys move 10 cm · dimensions are approximate</p></RoomViews><div className="piece-action"><strong>{item.name}</strong><button className="btn btn-outline-primary" disabled={!editable || fixedIds.has(item.id)} onClick={()=>update(item.id,{angle:(item.angle+90)%360})}>Rotate 90°</button></div><div className="furniture-picker" aria-label="Choose furniture">{shown.map(i=><button key={i.id} aria-pressed={selected===i.id} onClick={()=>setSelected(i.id)}>{i.name}</button>)}</div><div className="layout-check" role="status"><strong>{warnings.length?`${warnings.length} layout check${warnings.length===1?'':'s'} to review`:'No furniture overlaps or door-area conflicts detected'}</strong>{warnings.length?<ul>{warnings.map(w=><li key={w}>{w}</li>)}</ul>:<p>These checks use the footprints shown here. Check walking space and fit in the real room.</p>}</div></section><MeasurementPanel feedback={notice.startsWith('Furniture size updated') ? notice : ''} fixed={sourceEntry?.fixed} positionControl={sourceEntry && layoutContext && <StartingPosition key={JSON.stringify([item.id,sourceEntry.anchor,sourceEntry.fixed,original.find(entry=>entry.id===item.id)?.x,original.find(entry=>entry.id===item.id)?.y])} entry={sourceEntry} room={room} start={original.find(entry=>entry.id===item.id)} disabled={!editable || layoutStale || planningBusy || historyBusy} onApply={recordPosition}/>} key={`${currentProjectId || 'draft'}:${review?.analysisId || 'none'}:${item.id}`} customOutline={!!sourceEntry?.customFootprint || (!!item.outline && !sourceEntry?.placement?.outline)} onShape={correctShape} shapeDisabled={layoutStale} photoOutline={!!sourceEntry?.placement?.outline} item={item} room={shownRoom} editable={editable} photoLayout={!example} sofaWidth={example?shown.find(i=>i.id==='sofa')?.width:null} onUpdate={patch=>update(item.id,patch)} onRoom={resize} onCalibrate={calibrate}/></div>
 {layoutContext?<section className="panel your-room-source"><h2>Room dimensions and inventory</h2>{review?.geometry.scaleMode==='estimated' && (!review.geometry.confirmed || !review.geometry.door.confirmed) && <p>Estimated layout. Check the room size and doorway in the real room before moving furniture.</p>}<div className="source-tags"><span>{items.length} furniture items</span><span>{room.width.toFixed(2)} × {room.depth.toFixed(2)} m</span><span>{layoutContext.photoPlacementCount} photo-estimated positions</span></div><p>{layoutContext.estimatedSizeCount} furniture sizes were unconfirmed when this view was built. Check the starting layout before moving things around.</p><p className="app-note mb-0">Select a piece and choose Edit outline to trace its perimeter.</p>{layoutStale&&<p className="review-uncertainty mt-3 mb-0" role="status">Your review has changed. Use Update editable layout above to apply those changes; your current canvas edits are kept until you rebuild.</p>}</section>:example?<section className="sample-source"><img src="images/sample-room.png" alt="Sample living room with a green sofa, cream armchair, wooden coffee table, desk, and shelf"/><div><h2>Example living room</h2><p>Move the side table to clear the doorway.</p><div className="source-tags"><span>7 furniture pieces</span><span>Door & window stay fixed</span><span>Approximate scale</span></div><p className="source-disclosure">Changes to this example last until you leave the page.</p></div></section>:null}
 {user&&<RecommendationPanel draft={planDraft} projectId={currentProjectId} problem={planProblem} disabled={!!progress||historyBusy} getDraft={getDraft} onBusy={setPlanningBusy} onApply={applySuggestion} onUndo={undoSuggestion} canUndo={!!suggestionUndo} renderLayout={(list,planRoom,door,label,windows,selection,onSelect)=><RoomCanvas items={list} room={planRoom} door={door} windows={windows} selected={selection} onSelect={onSelect} editable={false} label={label}/>}/>}
 <section className="editor-actions"><div><p>{changed} furniture piece{changed===1?'':'s'} changed from the starting layout</p></div><div className="action-buttons">{example&&<button className="btn btn-outline-primary" disabled={!items.some(i=>i.id==='side')} onClick={suggest}>Move table away from door</button>}<button className="btn btn-light" onClick={reset}>Reset layout</button><a className="btn btn-outline-primary" href="#saved">{user?'Manage saved rooms':'My rooms'}</a></div></section><p className="editor-notice" role="status">{notice}</p>
 </>}

 {user&&view==='saved'&&requirements&&<section className="panel" aria-labelledby="requirements-title">
   <h2 id="requirements-title">Room requirements</h2>
   {requirements.conflicts.length>0&&<div role="status" className="review-uncertainty">
     <p>Resolve these conflicts before generating a layout.</p>
     <ul>{requirements.conflicts.map(conflict=><li key={conflict.id}>
       <strong>{conflict.message}</strong> <span className="small">Source: {conflict.sourcePaths.join(', ')}</span>
     </li>)}</ul>
   </div>}
   {Object.entries({constraints:'Constraints', mustHaves:'Must-haves', preferences:'Preferences'}).map(([key,label])=>requirements[key].length>0&&<section key={key}>
     <h3>{label}</h3><ul>{requirements[key].map(item=><li key={item.id}>{item.statement} <span className="small muted">Source: {item.sourcePaths.join(', ')}</span></li>)}</ul>
   </section>)}
 </section>}
 {view==='editor'&&!items.length&&notice&&<p role="status">{notice}</p>}
 </main></div>;
}
function WorkspaceSession(){
 const {user,loading}=useSession();
 const example=new URLSearchParams(location.search).get('example')==='1';
 useEffect(()=>{if(!loading && !example && !user)location.replace('login.html');},[loading,example,user]);
 if(loading || (!example && !user))return <main className="container page-section"><p role="status">Opening your workspace…</p></main>;
 return <Workspace key={example?'example':user.uid} example={example}/>;
}
createRoot(document.getElementById('root')).render(<AuthProvider><WorkspaceSession/></AuthProvider>);
