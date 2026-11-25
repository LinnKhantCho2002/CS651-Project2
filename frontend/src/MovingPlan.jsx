import React from 'react';
import {footprintsOverlap} from '../../shared/layout-geometry.js';
import {createPortal} from 'react-dom';

// Every printed value comes from the selected immutable version, including edits
// made after a suggestion. Old manual projects may have no starting snapshot.
import {furnitureFacing,seatingAccessNotes,seatingSizeNotes} from '../../shared/furniture-facing.js';
import {SavedPositions} from './StartingPosition.jsx';
export function MovingPlan({version, renderLayout}) {
  const {project,validation} = version;
  const from = project.layout?.startingItems;
  const moves = project.items.filter(item => {
    const old = from?.find(entry => entry.id === item.id);
    return !old || old.x !== item.x || old.y !== item.y || old.angle !== item.angle || furnitureFacing(old,from,project.layout.startingRoom)?.direction !== furnitureFacing(item,project.items,project.room)?.direction;
  });
  const remaining = new Map(moves.map(item => [item.id, item]));
  const occupied = new Map((from || []).map(item => [item.id, item]));
  const steps = [];
  while (remaining.size) {
    const next = [...remaining.values()].find(item =>
      ![...occupied.values()].some(old => old.id !== item.id && remaining.has(old.id) && footprintsOverlap(old, item)));
    if (next) {
      steps.push({item:next});
      remaining.delete(next.id);
      occupied.delete(next.id);
    } else {
      const blocker = [...remaining.values()].find(item => occupied.has(item.id));
      steps.push({item:blocker, temporary:true});
      occupied.delete(blocker.id);
    }
  }
  const geometry=project.review?.geometry;
  return createPortal(<section className="moving-print">
    <header><p>ROOMWISE · MOVING PLAN</p><h1>{project.name}</h1><p>Version {version.number}{version.label !== `Version ${version.number}` && ` · ${version.label}`} · {new Date(version.createdAt).toLocaleDateString()}</p></header>
    <p>Room {project.room.width} × {project.room.depth} m. Positions are measured from the top-left corner of this drawing.</p>
    {renderLayout(project.items,project.room,geometry?.door,'Printed room layout',geometry?.windows)}
    <SavedPositions inventory={project.review?.inventory}/>
    <h2>Before moving furniture</h2><p>Check the actual sizes and walking space. {validation.doorwayChecked?'Keep the marked doorway clear.':'Measure the doorway clearance.'}</p>
    {[...seatingSizeNotes(project.items,project.review?.inventory),...seatingAccessNotes(project.items,project.room)].map(note=><p key={note}>{note}</p>)}
    {validation.warnings.map(w=><p key={w}>{w}</p>)}
    {project.review?.inventory.filter(i=>!i.dimensions?.confirmed).map(i=><div key={i.id}>Measure {i.name} to confirm its footprint.</div>)}
    <h2>{from?'Moving checklist':'Saved furniture positions'}</h2>
    {steps.length?<ol>{steps.map(({item:i,temporary})=>temporary?<li key={i.id+'-stage'}>Move {i.name} to a temporary clear space before placing the next piece.</li>:<li key={i.id}><strong>{i.name}</strong> · X {i.x.toFixed(2)} m, Y {i.y.toFixed(2)} m · {i.angle}°{furnitureFacing(i,project.items,project.room) && ' · faces '+furnitureFacing(i,project.items,project.room).direction} · {i.width} × {i.depth} m</li>)}</ol>:<p>Keep all furniture at its starting position.</p>}
    {version.recommendation?.unmetGoals?.length>0&&<><h2>Unresolved goals</h2><ul>{version.recommendation.unmetGoals.map(g=><li key={g}>{g}</li>)}</ul></>}
  </section>,document.body);
}
