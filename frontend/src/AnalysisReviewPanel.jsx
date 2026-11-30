import {detectedFixture} from '../../shared/photo-evidence.js';
import {StartingPosition} from './StartingPosition.jsx';
import {RoomOpenings} from './RoomOpenings.jsx';
import React, {useId} from 'react';
import {layoutProblem, withEstimatedScale} from './room-layout.js';
import {photoFootprint, photoPlacement, validMeasurements} from '../../shared/reviewed-footprints.js';

const voiceFields = [['goals', 'Room goals'], ['retain', 'Furniture to keep'], ['changes', 'Changes to make'], ['priorities', 'Priorities'], ['measurements', 'Spoken measurements']];

// Match the saved-project API's limits for each list in the voice brief.
function voiceFieldProblem(label, lines) {
  if (lines.length > 30) return `${label} can have at most 30 lines.`;
  if (lines.some(line => line.length > 1000)) return `${label} can have at most 1,000 characters per line.`;
  return '';
}

// Keep the original provider result separate from user corrections for provenance.
export function startReview(analysis, room) {
  return {
    analysisId: analysis.id, ...(analysis.photoViews ? {photoViews:analysis.photoViews} : {}),
    inventory: analysis.photo.furniture.map(({id, name, observation, sourcePhotoIds, uncertainty, placement, shape, sizeEstimate, installed, photoFront}) => ({id, name, ...(photoFront?{photoFront}:{}), ...(sizeEstimate ? {sizeEstimate} : {}), ...(installed !== undefined ? {installed} : {}), ...(shape ? {shape} : {}), observation, sourcePhotoIds: [...sourcePhotoIds], uncertainty, placement: placement ? {...placement} : null})),
    audio: {...analysis.audio},
    geometry: {width: room.width, depth: room.depth, confirmed: false, door: {x: 0, y: 0, width: .9, depth: .9, confirmed: false}},
  };
}

function roomReviewProblem({geometry, inventory, audio}) {
  const {width, depth, door} = geometry;
  if (!inventory.every(item => item.name.trim())) return 'Name or remove each furniture entry before saving.';
  if (inventory.some(item => item.dimensions && ![item.dimensions.width, item.dimensions.depth].every(value => Number.isFinite(value) && value > 0 && value <= 20))) return 'Enter furniture dimensions greater than zero and at most 20 meters.';
  if (geometry.scaleMode !== 'estimated' && (!geometry.confirmed || !door.confirmed)) return 'Confirm the room dimensions and doorway area before saving the reviewed analysis.';
  if (!(width >= .2 && width <= 20 && depth >= .2 && depth <= 20)) return 'Enter room dimensions between 0.2 and 20 meters.';
  if (!(door.x >= 0 && door.y >= 0 && door.width > 0 && door.depth > 0 && door.x + door.width <= width + 1e-9 && door.y + door.depth <= depth + 1e-9)) return 'The confirmed doorway area must fit inside the room.';
  return '';
}

export function reviewProblem(review) {
  if (!review) return '';
  const roomProblem = roomReviewProblem(review);
  if (roomProblem) return roomProblem;
  for (const [key, label] of voiceFields) {
    const problem = voiceFieldProblem(label, review.audio[key]);
    if (problem) return problem;
  }
  return '';
}

function GeometryField({label, value, onChange}) {
  return <label className="dimension-field"><span>{label}</span><input className="form-control" type="number" min="0" max="20" step="any" value={value ?? ''} onChange={event => onChange(event.target.valueAsNumber || 0)} /></label>;
}

export function AnalysisReviewPanel({analysis, review, photos, onChange, onBuild, hasLayout = false, layoutStale = false, disabled = false}) {
  const {inventory, audio, geometry} = review;
  const voiceErrorId = useId();
  const sourceIds = new Set((analysis?.photo.furniture || inventory).flatMap(item => item.sourcePhotoIds || []));
  const sourcePhotos = (photos?.items || []).filter(item => sourceIds.has(item.id));
  const wallByPhoto = new Map(review.photoViews?.map(({id,wall})=>[id,wall]));
  const photoNames = new Map(sourcePhotos.map(item => [item.id, item.filename]));
  const problem = roomReviewProblem(review), buildProblem = layoutProblem(review);
  const estimate = withEstimatedScale(review);
  const estimateProblem = layoutProblem(estimate);
  const showQuickBuild = !hasLayout && geometry.scaleMode !== 'estimated' && (!geometry.confirmed || !geometry.door.confirmed);
  function editItem(id, patch) {onChange({...review, inventory: inventory.map(item => item.id === id ? {...item, ...patch} : item)});}
  function editVoice(key, value) {onChange({...review, audio: {...audio, [key]: value}});}
  function editRoom(patch) {onChange({...review, geometry: {...geometry, confirmed: false, ...patch}});}
  function editDoor(patch) {onChange({...review, geometry: {...geometry, door: {...geometry.door, confirmed: false, ...patch}}});}
  return <section className="panel analysis-review" aria-labelledby="review-title">
    <h2 id="review-title">Review furniture and measurements</h2>
    <p className="muted">{inventory.length} furniture {inventory.length === 1 ? 'piece' : 'pieces'} in your review.</p>
    {showQuickBuild && <div className="estimate-start">
      <h3>Start without measurements</h3>
      <p>Explore a {estimate.geometry.width} × {estimate.geometry.depth} m draft with a provisional doorway. Pieces without a photo size use a placeholder. You can adjust these later.</p>
      <button type="button" className="btn btn-primary" disabled={disabled || !!estimateProblem} onClick={() => onBuild(estimate)}>Build with estimates</button>
      {estimateProblem && <p role="status">{estimateProblem}</p>}
    </div>}
    <details className="editor-disclosure" open={!showQuickBuild}><summary>Review details and measurements</summary>
    {analysis?.photo.uncertainties.length > 0 && <div className="review-uncertainty"><strong>Check these observations</strong><ul className="mb-0">{analysis.photo.uncertainties.map((note, index) => <li key={index}>{note}</li>)}</ul></div>}
    {sourcePhotos.length > 0 && <div className="photo-grid">{sourcePhotos.map(p=><figure key={p.id}><img src={p.url} alt={p.filename}/><figcaption>{p.filename}</figcaption></figure>)}</div>}
    <div className="review-grid">
      <fieldset><legend>Furniture inventory</legend>
        {!inventory.length && <p className="muted">No furniture has been confirmed. Add anything the analysis missed.</p>}
        {inventory.map((item, index) => {
          const photo = photoFootprint(item, geometry);
          const raw = item.dimensions || {...(item.customFootprint || photo), ...item.measuredAxes, confirmed:false};
          const diameter = item.diameter ?? (validMeasurements(raw) ? Math.min(raw.width, raw.depth) : undefined);
          // The API stores outline vertices separately from measured dimensions.
          const dimensions = {width:item.shape==='round' ? diameter : raw.width,
            depth:item.shape==='round' ? diameter : raw.depth, confirmed:raw.confirmed};
          const footprintStatus = item.customFootprint ? 'Your edited outline is used for this piece.' : item.shape === 'round' ? 'Round footprint. Adjust the shape or diameter in the editor.' : dimensions.confirmed
            ? photo?.outline ? 'Photo outline scaled to your confirmed measurements.' : 'Rectangular footprint from your confirmed measurements.'
            : item.dimensions ? 'Confirm the edited width and depth to use them.'
              : photo ? photo.outline ? 'Footprint outline and size estimated from the photo.' : item.shape === 'rectangle' ? 'Rectangular footprint estimated from the photo.' : 'Only the outer bounds are estimated. Trace the perimeter in the editor.'
                : geometry.scaleMode === 'estimated' ? 'Uses a placeholder until you enter a size.' : 'Enter and confirm the width and depth to place this item.';
          return <div className="review-item" key={item.id}>
          <label className="form-label w-100">Furniture {index + 1}<input className="form-control" maxLength={100} value={item.name} onChange={event => editItem(item.id, {name: event.target.value})} /></label>
          <label className="form-label w-100">Placement or size notes<textarea className="form-control" rows={2} maxLength={1000} value={item.observation || ''} onChange={event => editItem(item.id, {observation: event.target.value})} /></label>
          {item.photoFront && <p className="small">Front toward {item.photoFront.direction} of plan · {item.photoFront.cue}</p>}
          {item.uncertainty && <p className="small muted mb-1">Check: {item.uncertainty}</p>}
          {item.sourcePhotoIds?.length > 0 && <p className="small muted mb-2">Sources: {item.sourcePhotoIds.map(id => [photoNames.get(id) || 'Selected photo', wallByPhoto.has(id) && `facing ${wallByPhoto.get(id)} wall`].filter(Boolean).join(' · ')).join(', ')}</p>}
          {item.shape === 'round' ? <GeometryField label={`Furniture ${index + 1} diameter (m)`} value={diameter}
            onChange={d=>editItem(item.id,{diameter:undefined, dimensions:{width:d,depth:d,confirmed:false}})} />
          : <div className="dimension-grid review-furniture-size">
            <GeometryField label={`Furniture ${index + 1} width (m)`} value={dimensions.width} onChange={width => editItem(item.id, {dimensions: {...dimensions, width, confirmed: false}})} />
            <GeometryField label={`Furniture ${index + 1} depth (m)`} value={dimensions.depth} onChange={depth => editItem(item.id, {dimensions: {...dimensions, depth, confirmed: false}})} />
          </div>}
          <label className="review-check small"><input type="checkbox" checked={!!dimensions.confirmed} disabled={!validMeasurements(dimensions)} onChange={event => editItem(item.id, {dimensions: {...dimensions, confirmed: event.target.checked}})} /> I measured this furniture.</label>
          <p className="small muted">{item.measuredAxes && !item.dimensions ? Object.entries(item.measuredAxes).map(([axis,value])=>`Measured ${axis} ${value} m`).join(' · ') : footprintStatus}</p>
          {item.sizeEstimate && !item.dimensions && !item.customFootprint && <p className="small">Size estimated from {item.sizeEstimate.sourcePhotoIds.length} agreeing photo views.{!photoPlacement(item) && ' Its starting location is provisional.'}</p>}
          {detectedFixture(item) && <label className="review-check small"><input type="checkbox" checked={!item.allowRelocation} onChange={e=>editItem(item.id,{allowRelocation:e.target.checked ? undefined : true})}/> Keep this apparent built-in in place when suggesting layouts.</label>}
          <StartingPosition key={JSON.stringify([review.analysisId,item.anchor,item.fixed])} entry={item} room={geometry} disabled={disabled} onApply={patch=>editItem(item.id,patch)}/>
          {photo && (item.dimensions || item.measuredAxes) && <button type="button" className="btn btn-outline-primary btn-sm me-2" aria-label={`Use photo footprint for furniture ${index + 1}`} onClick={() => editItem(item.id, {dimensions: undefined, measuredAxes:undefined, diameter:undefined})}>Use photo footprint</button>}
          <button className="btn btn-outline-primary btn-sm" aria-label={`Remove furniture ${index + 1}`} onClick={() => onChange({...review, inventory: inventory.filter(entry => entry.id !== item.id)})}>Remove</button>
        </div>;})}
        <button className="btn btn-outline-primary" disabled={inventory.length >= 100} onClick={() => onChange({...review, inventory: [...inventory, {id: crypto.randomUUID(), name: '', observation: '', sourcePhotoIds: [], uncertainty: ''}]})}>Add furniture</button>
      </fieldset>
      <fieldset><legend>Voice brief</legend>
        <label className="form-label w-100">Transcript<textarea className="form-control" rows={4} maxLength={8000} value={audio.transcript} onChange={event => editVoice('transcript', event.target.value)} /></label>
        {voiceFields.map(([key, label]) => {
          const fieldProblem = voiceFieldProblem(label, audio[key]);
          const errorId = `${voiceErrorId}-${key}`;
          return <div className="mb-2" key={key}>
            <label className="form-label w-100 mb-0">{label} <span className="small muted">(one per line)</span>
              <textarea
                className={`form-control${fieldProblem ? ' is-invalid' : ''}`}
                rows={2}
                value={audio[key].join('\n')}
                aria-invalid={fieldProblem ? true : undefined}
                aria-describedby={fieldProblem ? errorId : undefined}
                onChange={event => editVoice(key, event.target.value.split('\n'))}
              />
            </label>
            {fieldProblem && <p className="invalid-feedback d-block mb-0" id={errorId}>{fieldProblem}</p>}
          </div>;
        })}
      </fieldset>
    </div>
    <fieldset className="mt-4"><legend>Confirmed measurements</legend><p className="small muted">Use meters and one top-down view of the room. X starts at the left wall and Y starts at the top wall. Enter the room width and depth. Adjust the doorway area to match the space your door needs to open.</p>
      <div className="review-measurements"><GeometryField label="Confirmed room width (m)" value={geometry.width} onChange={width => editRoom({width})} /><GeometryField label="Confirmed room depth (m)" value={geometry.depth} onChange={depth => editRoom({depth})} /></div>
      <label className="review-check"><input type="checkbox" checked={geometry.confirmed} onChange={event => editRoom({confirmed: event.target.checked})} /> I checked the room dimensions.</label>
      <RoomOpenings geometry={geometry} onRoom={editRoom} onDoor={editDoor}/>
      <div className="review-measurements">{[['x', 'Door area X (m)'], ['y', 'Door area Y (m)'], ['width', 'Door area width (m)'], ['depth', 'Door area depth (m)']].map(([key, label]) => <GeometryField key={key} label={label} value={geometry.door[key]} onChange={value => editDoor({[key]: value})} />)}</div>
      <label className="review-check"><input type="checkbox" checked={geometry.door.confirmed} onChange={event => editDoor({confirmed: event.target.checked})} /> I checked the doorway clearance.</label>
    </fieldset>
    <div className="build-layout-action">
      <div><h3>Build the room layout</h3><p className="muted">Use photo footprints or enter and confirm measurements. Drag furniture in 3D or on the floor plan. Use the rotation control to turn a piece. {hasLayout && 'Building again replaces your current canvas edits.'}</p></div>
      <button className="btn btn-primary" disabled={disabled || !!buildProblem} onClick={() => onBuild(review)}>{hasLayout ? layoutStale ? 'Update editable layout' : 'Rebuild starting layout' : 'Build editable layout'}</button>
      <p className="app-note mb-0" role="status">{buildProblem || `${inventory.filter(photoPlacement).length} of ${inventory.length} items have photo placement estimates. Items with a known size and no photo position start in available space.`}</p>
    </div>
    {problem && <p className="app-note mt-3 mb-0" role="status">{problem}</p>}
    </details>
  </section>;
}
