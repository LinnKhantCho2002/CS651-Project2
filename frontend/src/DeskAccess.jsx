import React,{useMemo,useState} from 'react';
import {appearance} from '../../shared/furniture-appearance.js';
import {inspectDesk,perimeter,pullDistance,walkingWidth} from '../../shared/desk-access.js';

const cm=meters=>Math.round(meters*100);
const points=item=>perimeter(item).map(point=>point.join(',')).join(' ');

function AccessDiagram({items,room,door,result}) {
  const {desk,chair,pulled,path}=result;
  const width=room.width,depth=room.depth;
  return <figure className="access-figure"><svg role="img" aria-label="Desk route and chair pull-out footprint" viewBox={[-.25,-.25,width+.5,depth+.5].join(' ')}>
    <rect width={width} height={depth} fill="#fcfbf6" stroke="#59675e" strokeWidth=".035"/>
    {door&&<rect x={door.x} y={door.y} width={door.width} height={door.depth} fill="#f0d7a5"/>}
    {[...items].sort((a,b)=>Number(appearance(b).style==='rug')-Number(appearance(a).style==='rug')).map(item=><polygon key={item.id} points={points(item)} fill={item.id===desk?.id?'#30574e':item.id===chair?.id?'#74a99a':appearance(item).style==='rug'?'#eae5d8':'#c9ccc3'} stroke="#617169" strokeWidth=".015"><title>{item.name}</title></polygon>)}
    {!!path?.length&&<polyline points={path.map(p=>p.join(',')).join(' ')} fill="none" stroke="#007e71" strokeWidth=".055" strokeLinejoin="round" strokeLinecap="round"/>}
    {pulled&&<polygon points={points(pulled)} fill="none" stroke={result.pull?'#2b7567':'#ad4734'} strokeWidth=".045" strokeDasharray=".1 .05"/>}
  </svg><figcaption><span><i className="key-door"/>Entrance</span><span><i className="key-desk"/>Desk</span>{chair&&<span><i className="key-pull"/>Chair pulled back</span>}{!!path?.length&&<span><i className="key-route"/>Walking route</span>}</figcaption></figure>;
}

function DimensionQuestion({question,onMeasure}) {
  const [value,setValue]=useState(''),[error,setError]=useState('');
  return <div className="access-question"><strong>{question.name} · {question.axis}</strong>
    <p>The plan uses {cm(question.estimate)} cm. At {cm(question.trial)} cm, the access result changes.</p>
    {onMeasure&&<form onSubmit={e=>{e.preventDefault();setError(onMeasure(question.id,question.axis,Number(value)/100)||'');}}>
      <label>Measured {question.axis} (cm)<input className="form-control" type="number" required min="1" max="2000" step="1" value={value} onChange={e=>setValue(e.target.value)}/></label><button className="btn btn-outline-primary">Apply measurement</button>
    </form>}{error&&<p role="alert">{error}</p>}</div>;
}

export function DeskAccess({items,room,door,inventory,expanded=false,onMeasure}) {
  const desks=items.filter(i=>appearance(i).style==='desk');
  const [selection,setSelection]=useState('');
  const id=desks.find(i=>i.id===selection)?.id||desks[0]?.id;
  const result=useMemo(()=>id?inspectDesk(items,room,door,inventory,id):null,[id,items,room,door,inventory]);
  if(!result)return null;
  const status={clear:'Route and pull-out clear',blocked:'Arrangement needs adjustment','no-chair':'Chair position unknown',unknown:'Entrance position unknown'}[result.status];
  return <section className="desk-access" aria-label="Desk access result">
    <div className="access-head"><div><h3>Desk access</h3><p>{desks.find(i=>i.id===id).name}</p></div><strong className={'access-status '+result.status}>{status}</strong></div>
    {desks.length>1&&<label>Check desk<select className="form-select" value={id} onChange={e=>setSelection(e.target.value)}>{desks.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
    {expanded&&<AccessDiagram items={items} room={room} door={door} result={result}/>}
    <dl className="access-metrics"><div><dt>Walking route · {cm(walkingWidth)} cm wide</dt><dd>{result.route==null?'Unknown':result.route?'Route found':'No route found'}</dd></div><div><dt>Chair pull-out · {cm(pullDistance)} cm</dt><dd>{result.pull==null?'Unknown':result.pull?'Clear':`Blocked by ${result.blocker}`}</dd></div></dl>
    <p className="access-reason">{result.reason}</p>
    {result.question&&<DimensionQuestion key={JSON.stringify(result.question)} question={result.question} onMeasure={onMeasure}/>}
  </section>;
}
