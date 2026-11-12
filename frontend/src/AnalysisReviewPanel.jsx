import React from 'react';

const voiceFields = [['goals', 'Room goals'], ['retain', 'Furniture to keep'], ['changes', 'Changes to make'], ['priorities', 'Priorities'], ['measurements', 'Spoken measurements']];

// Keep the original provider result separate from user corrections for provenance.
export function startReview(analysis, room) {
  return {
    analysisId: analysis.id,
    inventory: analysis.photo.furniture.map(({id, name, observation, sourcePhotoIds, uncertainty}) => ({id, name, observation, sourcePhotoIds: [...sourcePhotoIds], uncertainty})),
    audio: {...analysis.audio},
    geometry: {width: room.width, depth: room.depth, confirmed: false, door: {x: 0, y: 0, width: .9, depth: .9, confirmed: false}},
  };
}

export function reviewProblem(review) {
  if (!review) return '';
  const {geometry, inventory, audio} = review;
  const {width, depth, door} = geometry;
  if (!inventory.every(item => item.name.trim())) return 'Name or remove each furniture entry before saving.';
  if (!audio.goals.some(goal => goal.trim())) return 'Add at least one room goal before saving.';
  // Match the saved-project API's limits for each list in the voice brief.
  for (const [key, label] of voiceFields) {
    const lines = audio[key];
    if (lines.length > 30) return `${label} can have at most 30 lines.`;
    if (lines.some(line => line.length > 1000)) return `${label} can have at most 1,000 characters per line.`;
  }
  if (!geometry.confirmed || !door.confirmed) return 'Confirm the room dimensions and doorway area before saving the reviewed analysis.';
  if (!(width >= .2 && width <= 20 && depth >= .2 && depth <= 20)) return 'Enter room dimensions between 0.2 and 20 meters.';
  if (!(door.x >= 0 && door.y >= 0 && door.width > 0 && door.depth > 0 && door.x + door.width <= width + 1e-9 && door.y + door.depth <= depth + 1e-9)) return 'The confirmed doorway area must fit inside the room.';
  return '';
}

function GeometryField({label, value, onChange}) {
  return <label className="dimension-field"><span>{label}</span><input className="form-control" type="number" min="0" max="20" step="0.01" value={value} onChange={event => onChange(event.target.valueAsNumber || 0)} /></label>;
}

export function AnalysisReviewPanel({analysis, review, photos, onChange}) {
  const {inventory, audio, geometry} = review;
  const photoNames = new Map(photos?.items?.map(item => [item.id, item.filename]) || []);
  const problem = reviewProblem(review);
  function editItem(id, patch) {onChange({...review, inventory: inventory.map(item => item.id === id ? {...item, ...patch} : item)});}
  function editVoice(key, value) {onChange({...review, audio: {...audio, [key]: value}});}
  function editRoom(patch) {onChange({...review, geometry: {...geometry, confirmed: false, ...patch}});}
  function editDoor(patch) {onChange({...review, geometry: {...geometry, door: {...geometry.door, confirmed: false, ...patch}}});}
  return <section className="panel analysis-review" aria-labelledby="review-title">
    <div className="eyebrow">REVIEW THE ROOM</div><h2 id="review-title">Check what Roomwise picked up.</h2>
    <p className="muted">Correct the furniture and voice brief, then enter measurements you have checked in the room. The editor still shows a manually arranged layout.</p>
    {analysis?.photo.uncertainties.length > 0 && <div className="review-uncertainty"><strong>Check these observations</strong><ul className="mb-0">{analysis.photo.uncertainties.map((note, index) => <li key={index}>{note}</li>)}</ul></div>}
    <div className="review-grid">
      <fieldset><legend>Furniture inventory</legend>
        {!inventory.length && <p className="muted">No furniture has been confirmed. Add anything the analysis missed.</p>}
        {inventory.map((item, index) => <div className="review-item" key={item.id}>
          <label className="form-label w-100">Furniture {index + 1}<input className="form-control" maxLength={100} value={item.name} onChange={event => editItem(item.id, {name: event.target.value})} /></label>
          <label className="form-label w-100">Placement or size notes<textarea className="form-control" rows={2} maxLength={1000} value={item.observation || ''} onChange={event => editItem(item.id, {observation: event.target.value})} /></label>
          {item.uncertainty && <p className="small muted mb-1">Check: {item.uncertainty}</p>}
          {item.sourcePhotoIds?.length > 0 && <p className="small muted mb-2">Sources: {item.sourcePhotoIds.map(id => photoNames.get(id) || 'Selected photo').join(', ')}</p>}
          <button className="btn btn-outline-primary btn-sm" aria-label={`Remove furniture ${index + 1}`} onClick={() => onChange({...review, inventory: inventory.filter(entry => entry.id !== item.id)})}>Remove</button>
        </div>)}
        <button className="btn btn-outline-primary" disabled={inventory.length >= 100} onClick={() => onChange({...review, inventory: [...inventory, {id: crypto.randomUUID(), name: '', observation: '', sourcePhotoIds: [], uncertainty: ''}]})}>Add furniture</button>
      </fieldset>
      <fieldset><legend>Voice brief</legend>
        <label className="form-label w-100">Transcript<textarea className="form-control" rows={4} maxLength={8000} value={audio.transcript} onChange={event => editVoice('transcript', event.target.value)} /></label>
        {voiceFields.map(([key, label]) => <label className="form-label w-100" key={key}>{label} <span className="small muted">(one per line)</span><textarea className="form-control" rows={2} maxLength={2000} value={audio[key].join('\n')} onChange={event => editVoice(key, event.target.value.split('\n'))} /></label>)}
      </fieldset>
    </div>
    <fieldset className="mt-4"><legend>Confirmed measurements</legend><p className="small muted">The starting values are editable. Measure from the top-left of the room plan to the doorway clearance area.</p>
      <div className="review-measurements"><GeometryField label="Confirmed room width (m)" value={geometry.width} onChange={width => editRoom({width})} /><GeometryField label="Confirmed room depth (m)" value={geometry.depth} onChange={depth => editRoom({depth})} /></div>
      <label className="review-check"><input type="checkbox" checked={geometry.confirmed} onChange={event => editRoom({confirmed: event.target.checked})} /> I checked the room dimensions.</label>
      <div className="review-measurements">{[['x', 'Door area X (m)'], ['y', 'Door area Y (m)'], ['width', 'Door area width (m)'], ['depth', 'Door area depth (m)']].map(([key, label]) => <GeometryField key={key} label={label} value={geometry.door[key]} onChange={value => editDoor({[key]: value})} />)}</div>
      <label className="review-check"><input type="checkbox" checked={geometry.door.confirmed} onChange={event => editDoor({confirmed: event.target.checked})} /> I checked the doorway clearance.</label>
    </fieldset>
    <p className="app-note mb-0" role="status">{problem || 'Reviewed information is ready to save. Use Your projects below to keep it.'}</p>
  </section>;
}
