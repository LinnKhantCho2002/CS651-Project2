import React, {useState} from 'react';
import {round, validRoom} from '../../shared/layout-geometry.js';

export function WindowMarks({windows = [], room}) {
  return windows.map(({wall, offset, length}, index) => {
    const horizontal = wall === 'top' || wall === 'bottom';
    const x = horizontal ? offset : wall === 'right' ? room.width : 0;
    const y = horizontal ? wall === 'bottom' ? room.depth : 0 : offset;
    return <line key={index} x1={x} y1={y} x2={x + (horizontal ? length : 0)} y2={y + (horizontal ? 0 : length)}
      stroke="#167a98" strokeWidth="7" vectorEffect="non-scaling-stroke"><title>Window {index + 1} on {wall} wall</title></line>;
  });
}

export function RoomOpenings({geometry, onRoom, onDoor}) {
  const [placement, setPlacement] = useState('door');
  if (!validRoom(geometry)) return <p>Enter the room width and depth to position openings.</p>;
  const {width, depth, door, windows = []} = geometry;
  const setWindow = (index, patch) => onRoom({windows: windows.map((w,i) => i === index ? {...w, ...patch} : w)});
  function positionOpening(event) {
    const svg = event.currentTarget;
    const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const index = Number(placement);
    if (placement !== 'door' && windows[index]) {
      const [wall] = [['top', Math.abs(point.y)], ['right', Math.abs(width-point.x)],
        ['bottom', Math.abs(depth-point.y)], ['left', Math.abs(point.x)]].sort((a,b)=>a[1]-b[1])[0];
      const horizontal = wall === 'top' || wall === 'bottom';
      const span = horizontal ? width : depth;
      const length = Math.min(windows[index].length, span);
      const offset = round(Math.max(0, Math.min(span-length, (horizontal ? point.x : point.y)-length/2)));
      setWindow(index, {wall, offset, length});
      return;
    }
    onDoor({x:round(Math.max(0,Math.min(width-door.width,point.x-door.width/2))),
      y:round(Math.max(0,Math.min(depth-door.depth,point.y-door.depth/2)))});
  }
  return <div className="opening-editor"><p>Choose an opening and tap the plan to position it. Windows snap to the nearest wall. Use the fields below for exact measurements.</p>
    <label>Position on plan<select className="form-select" value={placement} onChange={event=>setPlacement(event.target.value)}>
      <option value="door">Doorway clearance</option>{windows.map((_,i)=><option key={i} value={i}>Window {i+1}</option>)}
    </select></label>
    <svg viewBox={[-.15,-.15,width+.3,depth+.3].join(' ')} onClick={positionOpening} aria-label="Map of room openings">
      <rect width={width} height={depth} fill="#faf9f2" stroke="#65765e" strokeWidth=".04"/>
      <rect {...{x:door.x,y:door.y,width:door.width,height:door.depth}} fill="#f5cb9c" stroke="#a96e35" strokeWidth=".03"/>
      <WindowMarks windows={windows} room={geometry}/>
    </svg>
    {windows.map((w,i)=><div className="opening-fields" key={i}><label>Window {i+1} wall<select className="form-select" value={w.wall} onChange={e=>setWindow(i,{wall:e.target.value})}>{['top','right','bottom','left'].map(wall=><option key={wall}>{wall}</option>)}</select></label>
      {['offset','length'].map(key=><label key={key}>Window {i+1} {key} (m)<input className="form-control" type="number" step=".01" min="0" value={w[key]} onChange={e=>setWindow(i,{[key]:e.target.valueAsNumber || 0})}/></label>)}
      <button type="button" className="btn btn-light" onClick={()=>{setPlacement('door'); onRoom({windows:windows.filter((_,j)=>j!==i)});}}>Remove window {i+1}</button></div>)}
    <button className="btn btn-outline-primary" disabled={windows.length>=12} onClick={()=>{setPlacement(String(windows.length)); onRoom({windows:[...windows,{wall:'top',offset:0,length:Math.min(1,width)}]});}}>Add window</button>
  </div>;
}
