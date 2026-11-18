import {reportFailure, track} from './telemetry.js';
import {RecommendationPanel} from './RecommendationPanel.jsx';
import {PlanHistoryScreen} from './PlanHistoryScreen.jsx';
import {planningProblem, suggestionSignature, validateSuggestion} from '../../shared/layout-suggestions.js';
import React,{useEffect,useRef,useState,useId} from 'react';
import {createRoot} from 'react-dom/client';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import {Navigation,Footer} from './components.jsx';
import {AuthProvider, SessionBar, useSession} from './auth.jsx';
import {PhotoImportPanel} from './PhotoImportPanel.jsx';
import {VoiceBriefRecorder} from './VoiceBriefRecorder.jsx';
import {AnalysisReviewPanel, reviewProblem, startReview} from './AnalysisReviewPanel.jsx';
import {ProjectHistory} from './ProjectHistory.jsx';
import {workspaceApi} from './workspace-api.js';
import {buildRoomLayout, layoutSignature, checkRoomLayout, clampItem, footprint, round} from './room-layout.js';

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
function NumericField({label,value,onChange,min=.2,max=8,disabled=false}){
 const[draft,setDraft]=useState(String(value));useEffect(()=>setDraft(String(value)),[value]);
 return <label className="dimension-field"><span>{label}</span><input className="form-control" type="number" step="0.05" min={min} max={max} value={draft} disabled={disabled} onBlur={()=>{const n=Number(draft);if(!draft||!Number.isFinite(n)||n<min||n>max)setDraft(String(value))}} onChange={e=>{setDraft(e.target.value);const n=e.target.valueAsNumber;if(Number.isFinite(n)&&n>=min&&n<=max)onChange(round(n))}}/></label>;
}
function FurnitureItem({item,selected,editable,onSelect,onMove,room,svgRef}){
 const drag=useRef(null);const[w,d]=size(item);const scale=100;
 const label=item.id==='deskchair'?'Chair':item.name,labelLimit=Math.max(3,Math.floor(w*scale/5));
 function point(e){return new DOMPoint(e.clientX,e.clientY).matrixTransform(svgRef.current.getScreenCTM().inverse())}
 function start(e){onSelect(item.id);if(!editable)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={point:point(e),x:item.x,y:item.y};}
 function move(e){if(!drag.current)return;const p=point(e),s=drag.current;onMove(item.id,{x:s.x+(p.x-s.point.x)/scale,y:s.y+(p.y-s.point.y)/scale})}
 return <g transform={`translate(${40+item.x*scale} ${40+item.y*scale})`} className={'furniture '+(selected?'chosen':'')} role="button" tabIndex="0" aria-label={'Select '+item.name.toLowerCase()} aria-pressed={selected} data-item={item.id} data-x={item.x} data-y={item.y} onPointerDown={start} onPointerMove={move} onPointerUp={()=>drag.current=null} onPointerCancel={()=>drag.current=null} onLostPointerCapture={()=>drag.current=null} onClick={()=>onSelect(item.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(item.id)}if(editable&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();onMove(item.id,{x:item.x+(e.key==='ArrowRight'?.1:e.key==='ArrowLeft'?-.1:0),y:item.y+(e.key==='ArrowDown'?.1:e.key==='ArrowUp'?-.1:0)})}}}>
 <title>{item.name}</title><rect width={w*scale} height={d*scale} rx={item.id==='coffee'?10:5} fill={item.color} stroke={selected?'#233c32':'#ffffff'} strokeWidth={selected?3:1}/>
 {item.id==='sofa'&&w>.3&&d>.3&&<><rect x="7" y="8" width={w*scale-14} height={d*scale/2-12} rx="4" fill="#a4b39c"/><rect x="7" y={d*scale/2+3} width={w*scale-14} height={d*scale/2-11} rx="4" fill="#a4b39c"/></>}
 {item.id==='desk'&&<rect x={w*scale*.25} y={d*scale*.23} width={w*scale*.48} height={d*scale*.4} rx="2" fill="#365b49"/>}
 {item.id==='shelf'&&[.25,.5,.75].map(p=><path key={p} d={item.angle%180?`M2 ${d*scale*p}H${w*scale-2}`:`M${w*scale*p} 2V${d*scale-2}`} stroke="#8f7756" strokeWidth="2"/>)}
 <text x={w*scale/2} y={d*scale/2+4} textAnchor="middle" className="furniture-label">{label.length>labelLimit?label.slice(0,labelLimit-1)+'…':label}</text>
 </g>;
}
function RoomCanvas({items,room,door,example=false,selected,onSelect=()=>{},onMove=()=>{},editable=true,label}){
 const svgRef=useRef(null),gridId='room-grid-'+useId().replace(/:/g,''),W=room.width*100,D=room.depth*100;
 return <svg ref={svgRef} className={'editor-canvas '+(!editable?'readonly':'')} viewBox={`0 0 ${W+80} ${D+90}`} role="group" aria-label={label||(editable?'Editable top-down room plan':'Original top-down room plan')}>
 <defs><pattern id={gridId} width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#e9e8de" strokeWidth=".5"/></pattern></defs>
 <rect width={W+80} height={D+90} rx="12" fill="#f2f3eb"/><rect x="40" y="40" width={W} height={D} fill="#fcfbf5"/><rect x="40" y="40" width={W} height={D} fill={`url(#${gridId})`}/>
 {example&&<rect x={40+W*.32} y={40+D*.27} width={W*.4} height={D*.42} rx="8" fill="#e6d8c1" opacity=".8"/>}
 <rect x="40" y="40" width={W} height={D} fill="none" stroke="#65765e" strokeWidth="5"/>
 {example&&<><path d={`M${40+W*.35} 40H${40+W*.65}`} stroke="#a8c6c0" strokeWidth="9"/><text x={40+W/2} y="25" textAnchor="middle" className="editor-ruler">Window · fixed</text>
 <rect x="80" y={D+36} width="90" height="9" fill="#f2f3eb"/><path d={`M80 ${D+40}V${D-50}A90 90 0 0 1 170 ${D+40}`} fill="#f6dbc3" fillOpacity=".3" stroke="#b98c6b" strokeDasharray="4 4" strokeWidth="1.5"/>
 <text x="125" y={D+68} textAnchor="middle" className="editor-ruler">Door · fixed</text>
 <circle cx={W+10} cy="76" r="14" fill="#80946f"/><circle cx={W+2} cy="70" r="10" fill="#9cac84"/></>}
 {!example&&door&&<g aria-label="Confirmed doorway clearance"><rect x={40+door.x*100} y={40+door.y*100} width={door.width*100} height={door.depth*100} fill="#f6dbc3" fillOpacity=".5" stroke="#b98c6b" strokeDasharray="4 4" strokeWidth="1.5"/><text x={40+(door.x+door.width/2)*100} y={40+(door.y+door.depth/2)*100} textAnchor="middle" className="editor-ruler">Door area</text></g>}
 <text transform={`translate(20 ${40+D/2}) rotate(-90)`} textAnchor="middle" className="editor-ruler">{room.depth.toFixed(2)} m{example?' · approximate':''}</text>
 <text x={40+W*.74} y={D+70} textAnchor="middle" className="editor-ruler">{room.width.toFixed(2)} m wide</text>
 {items.map(i=><FurnitureItem key={i.id} item={i} selected={selected===i.id} editable={editable} room={room} svgRef={svgRef} onSelect={onSelect} onMove={onMove}/>)}
 </svg>;
}
function MeasurementPanel({item,room,onUpdate,onRoom,onCalibrate,sofaWidth,editable,photoLayout=false}){
 return <aside className="panel measurement-panel"><div className="eyebrow">SELECTED FURNITURE</div><h2>{item.name}</h2><p className="small muted">{editable?'Drag it in the plan, use arrow keys, or adjust it here.':'Switch to Your layout to make changes.'}</p><div className="dimension-grid"><NumericField label="Width (m)" value={item.width} min={.01} max={20} disabled={!editable} onChange={width=>onUpdate({width})}/><NumericField label="Depth (m)" value={item.depth} min={.01} max={20} disabled={!editable} onChange={depth=>onUpdate({depth})}/></div><p className="position-readout">Position: X {item.x.toFixed(2)} m · Y {item.y.toFixed(2)} m</p><div className="nudge-controls" aria-label="Move selected furniture"><button aria-label="Move left" disabled={!editable} onClick={()=>onUpdate({x:item.x-.1})}>←</button><button aria-label="Move up" disabled={!editable} onClick={()=>onUpdate({y:item.y-.1})}>↑</button><button aria-label="Move down" disabled={!editable} onClick={()=>onUpdate({y:item.y+.1})}>↓</button><button aria-label="Move right" disabled={!editable} onClick={()=>onUpdate({x:item.x+.1})}>→</button></div><button className="btn btn-outline-primary w-100 mt-3" disabled={!editable} onClick={()=>onUpdate({angle:(item.angle+90)%180})}>Rotate 90°</button>
 <hr/><div className="eyebrow">{photoLayout?'ROOM MEASUREMENTS':'CONFIRM THE SCALE'}</div><p className="small muted mt-2">{photoLayout?'Check furniture sizes against your measurements. Room size changes update the review. Reconfirm those dimensions before rebuilding the starting estimate.':'Start with estimated dimensions. Enter a sofa measurement you know to set the scale.'}</p>{sofaWidth!=null&&<NumericField label="Known sofa width (m)" value={sofaWidth} min={1.2} max={3} disabled={!editable} onChange={onCalibrate}/>}<div className="dimension-grid mt-3"><NumericField label="Room width (m)" value={room.width} min={.2} max={20} disabled={!editable} onChange={width=>onRoom({width})}/><NumericField label="Room depth (m)" value={room.depth} min={.2} max={20} disabled={!editable} onChange={depth=>onRoom({depth})}/></div><p className="small muted mt-2 mb-0">Confirm actual sizes and clearances before moving furniture.</p></aside>;
}
function Workspace(){
 const {user}=useSession();
 const[room,setRoom]=useState({...initialRoom}),[originalRoom,setOriginalRoom]=useState({...initialRoom}),[items,setItems]=useState(clone(initialItems)),[original,setOriginal]=useState(clone(initialItems)),[selected,setSelected]=useState('side'),[mode,setMode]=useState('edit'),[notice,setNotice]=useState(''),[view,setView]=useState(['#history','#saved'].includes(location.hash)?'saved':'editor');
 const [photos,setPhotos]=useState(null),[recording,setRecording]=useState(null),[inputEpoch,setInputEpoch]=useState(0);
 const [analysis,setAnalysis]=useState(null),[review,setReview]=useState(null),[progress,setProgress]=useState(''),[analysisError,setAnalysisError]=useState('');
 const [projectName,setProjectName]=useState(''),[revision,setRevision]=useState(0),[savedRevision,setSavedRevision]=useState(0);
 const [layoutContext,setLayoutContext]=useState(null);
 const [currentProjectId,setCurrentProjectId]=useState(null),[planningBusy,setPlanningBusy]=useState(false),[suggestionUndo,setSuggestionUndo]=useState(null);
 const [preserveExistingLayout,setPreserveExistingLayout]=useState(false);
 const [projectBusy,setProjectBusy]=useState(false),[historyBusy,setHistoryBusy]=useState(false),[versionEpoch,setVersionEpoch]=useState(0),[appliedRecommendationId,setAppliedRecommendationId]=useState(null);
 const layoutStale=!!layoutContext&&layoutContext.reviewSignature!==layoutSignature(review);
 const analysisRequest=useRef(null);
 const markDirty=()=>setRevision(value=>value+1);
 useEffect(()=>{const change=()=>setView(['#history','#saved'].includes(location.hash)?'saved':'editor');window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[]);
 useEffect(()=>()=>analysisRequest.current?.abort(),[]);
 const editable=mode==='edit',shown=editable?items:original,shownRoom=editable?room:originalRoom,item=shown.find(i=>i.id===selected)||shown[0],warnings=checkRoomLayout(shown,shownRoom,layoutContext?.door||exampleDoor(shownRoom)),changed=items.filter((i,n)=>JSON.stringify(i)!==JSON.stringify(original[n])).length;
 function update(id,patch){setItems(old=>old.map(i=>i.id===id?clamp({...i,...patch},room):i));setNotice('');markDirty()}
 function resize(patch){setAppliedRecommendationId(null);setSuggestionUndo(null);const next={...room,...patch};setRoom(next);setItems(old=>old.map(i=>clamp(i,next)));if(!layoutContext){setOriginalRoom(next);setOriginal(old=>old.map(i=>clamp(i,next)))}else{setReview(previous=>previous?{...previous,geometry:{...previous.geometry,...next,confirmed:false}}:previous)}setNotice('Room dimensions updated. Check doorway clearance and furniture sizes.');markDirty()}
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
       return {...previous, geometry: {...previous.geometry, width: originalRoom.width, depth: originalRoom.depth, confirmed: true,
         door: currentDoorMatchesStart ? {...layoutContext.door, confirmed: true} : {...previous.geometry.door, confirmed: false}}};
     });
   }
   setMode('edit');
   setNotice(keptDoorwayEdit ? 'Restored the starting layout. Pending doorway edits were kept for review.' : 'Restored the starting layout.');
   markDirty();
 }
