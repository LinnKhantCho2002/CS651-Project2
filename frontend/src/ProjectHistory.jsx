import {reportFailure} from './telemetry.js';
import React, {useEffect, useRef, useState} from 'react';
import {workspaceApi} from './workspace-api.js';

// The authenticated API is the only source of durable projects. Drafts stay in memory.
export function ProjectHistory({getDraft, onOpen, onNew, onSaved, onRequirements, dirty, disabled}) {
  const [projects, setProjects] = useState([]), [currentId, setCurrentId] = useState(null), [name, setName] = useState('');
  const [savedName, setSavedName] = useState(''), [busy, setBusy] = useState('loading'), [error, setError] = useState('');
  const [message, setMessage] = useState(''), [confirm, setConfirm] = useState(null);
  const active = useRef(null);
  const unsaved = dirty || name !== savedName;

  async function run(label, action) {
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    setBusy(label); setError(''); setMessage('');
    try {await action(controller.signal);}
    catch (failure) {if (!controller.signal.aborted) {reportFailure('projects', failure); setError(failure.message || 'The request failed. Try again.');}}
    finally {if (!controller.signal.aborted) {active.current = null; setBusy('');}}
  }
  const refresh = () => run('loading', async signal => {
    const next = await workspaceApi.list(signal);
    if (!signal.aborted) setProjects(next);
  });
  useEffect(() => {refresh(); return () => active.current?.abort();}, []);

  function open(project) {
    return run('opening', async signal => {
      const loaded = await workspaceApi.get(project.id, signal);
      if (signal.aborted) return;
      setCurrentId(loaded.id); setName(loaded.name); setSavedName(loaded.name); onOpen(loaded);
      setMessage(`Opened ${loaded.name}.`);
    });
  }
  function startNew() {
    setCurrentId(null); setName(''); setSavedName(''); setError(''); setMessage('Started a new room draft.'); onNew();
  }
  function save(event) {
    event.preventDefault();
    const title = name.trim();
    if (!title) {setError('Enter a project name before saving.'); return;}
    let snapshot;
    try {snapshot = getDraft();}
    catch (failure) {setError(failure.message); return;}
    return run('saving', async signal => {
      const saved = await workspaceApi.save(currentId, {name: title, ...snapshot.data}, signal);
      if (signal.aborted) return;
      setCurrentId(saved.id); setName(saved.name); setSavedName(saved.name); onSaved(snapshot.revision, saved);
      setProjects(previous => [{id: saved.id, name: saved.name, updatedAt: saved.updatedAt}, ...previous.filter(project => project.id !== saved.id)]);
      setMessage(`Saved ${saved.name}. You can reopen it after signing in again.`);
    });
  }
  function generateRequirements() {
    if (!currentId) {setError('Save the reviewed project before generating requirements.'); return;}
    if (unsaved) {setError('Save your current draft before generating requirements.'); return;}
    return run('generating', async signal => {
      const saved = await workspaceApi.generateRequirements(currentId, signal);
      if (signal.aborted) return;
      onRequirements(saved); setMessage(saved.requirements?.status === 'ready' ? 'Requirements generated and saved.' : 'Requirements saved with conflicts to resolve.');
    });
  }
  function remove(project) {
    return run('deleting', async signal => {
      await workspaceApi.remove(project.id, signal);
      if (signal.aborted) return;
      setProjects(previous => previous.filter(entry => entry.id !== project.id));
      if (currentId === project.id) {
        // The saved analysis belonged to this project and was deleted with it.
        setCurrentId(null); setName(''); setSavedName(''); onNew();
      }
      setMessage(`Deleted ${project.name}.`);
    });
  }
  function approve() {
    const action = confirm; setConfirm(null);
    if (action.type === 'delete') remove(action.project);
    if (action.type === 'open') open(action.project);
    if (action.type === 'new') startNew();
  }
  const locked = !!(busy || confirm || disabled);
  return <section className="panel project-history" aria-labelledby="projects-title">
    <div className="eyebrow">YOUR PROJECTS</div><h2 id="projects-title">Keep a room for next time.</h2>
    <p className="muted">Save the current layout and any reviewed analysis to your account. Opening a project restores its saved information.</p>
    <form onSubmit={save} className="project-form">
      <label className="form-label">Project name<input className="form-control" maxLength={80} required value={name} onChange={event => setName(event.target.value)} disabled={locked} /></label>
      <button className="btn btn-primary" disabled={locked}>{busy === 'saving' ? 'Saving…' : currentId ? 'Update project' : 'Save project'}</button>
      {currentId && <button className="btn btn-outline-primary" type="button" disabled={locked || unsaved} onClick={generateRequirements}>{busy === 'generating' ? 'Generating…' : 'Generate requirements'}</button>}
      <button className="btn btn-outline-primary" type="button" disabled={locked} onClick={() => unsaved ? setConfirm({type: 'new'}) : startNew()}>New project</button>
    </form>
    {unsaved && <p className="small muted mt-2 mb-0">There are unsaved changes in this room.</p>}
    {confirm && <div className="review-uncertainty mt-3" role="group" aria-label="Confirm project action">
      <p>{confirm.type === 'delete' ? `Delete “${confirm.project.name}” and its saved analysis?` : 'Replace this draft? Unsaved changes will be lost.'}</p>
      <div className="photo-actions"><button className="btn btn-outline-primary" onClick={() => setConfirm(null)}>Cancel</button><button className="btn btn-primary" onClick={approve}>{confirm.type === 'delete' ? 'Delete project permanently' : 'Discard changes and continue'}</button></div>
    </div>}
    <div className="project-list-heading"><h3>Saved projects</h3><button className="btn btn-outline-primary btn-sm" onClick={refresh} disabled={locked}>Refresh projects</button></div>
    {busy && <p role="status" className="small muted">{busy === 'loading' ? 'Loading saved projects…' : `${busy[0].toUpperCase() + busy.slice(1)} project…`}</p>}
    {error && <p className="review-uncertainty" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!busy && !error && !projects.length && <p className="muted mb-0">You haven’t saved any projects yet.</p>}
    {projects.length > 0 && <ul className="project-list">{projects.map(project => <li key={project.id}>
      <div><strong>{project.name}</strong>{project.id === currentId && <span className="small muted"> · Open</span>}</div>
      <div className="photo-actions"><button className="btn btn-outline-primary btn-sm" disabled={locked} aria-label={`Open ${project.name}`} onClick={() => unsaved ? setConfirm({type: 'open', project}) : open(project)}>Open</button><button className="btn btn-outline-primary btn-sm" disabled={locked} aria-label={`Delete ${project.name}`} onClick={() => setConfirm({type: 'delete', project})}>Delete</button></div>
    </li>)}</ul>}
  </section>;
}
