import {reportFailure, track} from './telemetry.js';
import React, {useEffect, useRef, useState} from 'react';
import {apiRequest, useSession} from './auth.jsx';

export function PhotoImportPanel({onSelectionChange, disabled = false}) {
  const {user, photosConfigured} = useSession();
  const [connection, setConnection] = useState(null), [selection, setSelection] = useState(null), [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [phase, setPhase] = useState('idle');
  const generation = useRef(0), previews = useRef([]), currentSelection = useRef(null), importedSelection = useRef(null);
  const release = id => id && apiRequest(`/api/photos/sessions/${encodeURIComponent(id)}`, {method: 'DELETE'}).catch(() => {});
  const clearPreviews = () => {for (const url of previews.current) URL.revokeObjectURL(url); previews.current = []; setPhotos([]); onSelectionChange?.(null);};
  useEffect(() => {
    let disposed = false;
    if (user) apiRequest('/api/photos/connection').then(value => {if (!disposed) setConnection(value);}).catch(error => {if (!disposed) setMessage(error.message);});
    const result = new URLSearchParams(location.search).get('photos');
    if (result) {
      const messages = {
        connected: 'Google Photos is connected. Choose the photos you want to share.',
        canceled: 'Photos connection was canceled. You can try again.',
        failed: 'Google Photos could not be connected. Please try connecting again.',
      };
      setMessage(messages[result] || 'Check your Google Photos connection and try again.');
      const url = new URL(location.href); url.searchParams.delete('photos'); history.replaceState(null, '', url);
    }
    return () => {
      disposed = true; generation.current++;
      for (const url of previews.current) URL.revokeObjectURL(url); previews.current = [];
      release(currentSelection.current); release(importedSelection.current);
    };
  }, [user?.uid]);
  useEffect(() => {
    if (!selection) return;
    let disposed = false, timer, deadline = selection.expiresAt;
    const ticket = generation.current, loaded = [];
    async function tick() {
      if (Date.now() >= deadline) {
        setPhase('idle'); setMessage('Photo selection timed out. Choose photos again.');
        apiRequest(`/api/photos/sessions/${encodeURIComponent(selection.id)}`, {method: 'DELETE'}).catch(() => {});
        currentSelection.current = null; setSelection(null); return;
      }
      try {
        const status = await apiRequest(`/api/photos/sessions/${encodeURIComponent(selection.id)}`);
        if (disposed || ticket !== generation.current) return;
        deadline = Math.min(deadline, status.expiresAt);
        if (!status.mediaItemsSet) {timer = setTimeout(tick, status.pollIntervalMs); return;}
        setPhase('loading');
        const data = await apiRequest(`/api/photos/sessions/${encodeURIComponent(selection.id)}/items`);
        // Publish previews together; a canceled request cannot repopulate the workspace.
        for (const item of data.items) {
          const blob = await apiRequest(`/api/photos/sessions/${encodeURIComponent(selection.id)}/items/${encodeURIComponent(item.id)}/content`, {binary: true});
          if (disposed || ticket !== generation.current) {for (const photo of loaded) URL.revokeObjectURL(photo.url); return;}
          loaded.push({...item, url: URL.createObjectURL(blob)});
        }
        if (disposed || ticket !== generation.current) {for (const photo of loaded) URL.revokeObjectURL(photo.url); return;}
        currentSelection.current = null;
        setMessage(loaded.length ? `${loaded.length} room photo${loaded.length === 1 ? '' : 's'} imported. These previews stay in this page until you leave or sign out.` : 'No still photos were selected. Choose room photos to try again.');
        // Retain the owned selection for analysis. Replacement, disconnect and
        // workspace teardown still delete it; provider expiry is handled by the API.
        if (loaded.length) {
          release(importedSelection.current); importedSelection.current = selection.id;
          clearPreviews(); previews.current = loaded.map(photo => photo.url); setPhotos(loaded);
          track('photos_selected');
          onSelectionChange?.({sessionId: selection.id, items: loaded.map(({id, filename, mimeType, url}) => ({id, filename, mimeType, url}))});
        } else {
          currentSelection.current = null;
          apiRequest(`/api/photos/sessions/${encodeURIComponent(selection.id)}`, {method: 'DELETE'}).catch(() => {});
        }
        setSelection(null); setPhase('idle');
      } catch (error) {reportFailure('photos', error);
        for (const photo of loaded) URL.revokeObjectURL(photo.url);
        if (!disposed && ticket === generation.current) {
          setPhase('error'); setMessage(error.message);
          if (['PHOTOS_CONNECTION_REQUIRED', 'PHOTOS_PERMISSION_DENIED'].includes(error.code)) setConnection(previous => ({...previous, connected: false}));
        }
      }
    }
    timer = setTimeout(tick, selection.pollIntervalMs);
    return () => {disposed = true; clearTimeout(timer);};
  }, [selection?.id]);
  async function connect() {
    setBusy(true); setMessage('');
    try {const data = await apiRequest('/api/photos/oauth/start', {method: 'POST'}); location.assign(data.authorizationUrl);}
    catch (error) {reportFailure('photos', error);setMessage(error.message); setBusy(false);}
  }
  async function cancel({announce = true} = {}) {
    generation.current++; const id = currentSelection.current;
    currentSelection.current = null; setSelection(null); setPhase('idle');
    if (id) await apiRequest(`/api/photos/sessions/${encodeURIComponent(id)}`, {method: 'DELETE'}).catch(() => {});
    if (announce) setMessage('Photo selection canceled. You can choose photos again.');
  }
  async function choose() {
    setBusy(true); setMessage('');
    const cleanup = cancel({announce: false}), ticket = generation.current;
    try {
      await cleanup;
      if (ticket !== generation.current) return;
      const data = await apiRequest('/api/photos/sessions', {method: 'POST'});
      if (ticket !== generation.current) {
        apiRequest(`/api/photos/sessions/${encodeURIComponent(data.id)}`, {method: 'DELETE'}).catch(() => {});
        return;
      }
      currentSelection.current = data.id; setSelection(data); setPhase('picking');
      setMessage('Open Google Photos below, choose still photos, and return here. Your selection will load automatically.');
    } catch (error) {reportFailure('photos', error);if (ticket === generation.current) setMessage(error.message);}
    finally {if (ticket === generation.current) setBusy(false);}
  }
  function labelView(id, wall) {
    const next = photos.map(photo => photo.id === id ? {...photo, wall} : photo);
    setPhotos(next);
    onSelectionChange?.({sessionId:importedSelection.current,items:next});
  }
  async function disconnect() {
    setBusy(true);
    try {await cancel({announce: false}); await release(importedSelection.current); await apiRequest('/api/photos/connection', {method: 'DELETE'}); importedSelection.current = null; clearPreviews(); setConnection({connected: false}); setMessage('Photos disconnected from Roomwise.');}
    catch (error) {reportFailure('photos', error);setMessage(error.message);} finally {setBusy(false);}
  }
  async function importDevice(event) {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (!files.length) return;
    if (files.length > 3 || files.some(file => file.size > 7 * 1024 * 1024)) {
      setMessage('Choose up to three photos, each 7 MB or smaller.'); return;
    }
    setBusy(true);
    const pending = cancel({announce:false}), ticket = generation.current;
    const next = files.map(file => ({id:crypto.randomUUID(), filename:file.name, file, url:URL.createObjectURL(file)}));
    try {
      await pending;
      await Promise.all(next.map(async item => {
        const image = new Image(); image.src = item.url; await image.decode();
      }));
      if (ticket !== generation.current) return;
      release(importedSelection.current); importedSelection.current = null;
      clearPreviews(); previews.current = next.map(item => item.url); setPhotos(next);
      onSelectionChange({items:next}); setMessage(''); track('photos_selected');
    } catch {
      if (ticket === generation.current) setMessage('This photo could not be opened. Try a JPEG, PNG or WebP.');
    } finally {
      for (const item of next) if (!previews.current.includes(item.url)) URL.revokeObjectURL(item.url);
      if (ticket === generation.current) setBusy(false);
    }
  }
  return <section className="panel photo-import" aria-labelledby="photo-import-title"><h2 id="photo-import-title">Start with a room photo.</h2><p>A single photo is enough to start.</p><div className="photo-actions"><label className="device-picker">Upload from device<input type="file" aria-label="Upload from device" accept="image/jpeg,image/png,image/webp" multiple disabled={disabled || busy} onChange={importDevice}/></label>{!user ? <a className="btn btn-primary" href="login.html">Sign in to import photos</a> : <><button className="btn btn-primary" disabled={disabled || busy || !photosConfigured} onClick={connection?.connected ? choose : connect}>{busy ? 'Please wait…' : connection?.connected ? 'Choose room photos' : 'Connect Google Photos'}</button>{connection?.connected && <button className="btn btn-outline-primary" disabled={disabled || busy} onClick={disconnect}>Disconnect Photos</button>}</>}{selection && <><a className="btn btn-outline-primary" href={selection.pickerUri} target="_blank" rel="noopener noreferrer">Open Google Photos</a><button className="btn btn-light" onClick={() => cancel()}>Cancel selection</button></>}</div>{!photosConfigured && user && <p className="app-note mt-3">Google Photos is unavailable. You can upload from your device.</p>}{message && <p className="mt-3 mb-0" role="status">{message}</p>}{phase === 'loading' && <p role="status">Loading selected photos…</p>}<div className="photo-grid">{photos.map(photo => <figure key={photo.id}><img src={photo.url} alt={photo.filename} onError={() => setMessage('This photo format cannot be previewed in this browser. Try a JPEG or PNG image.')} /><figcaption>{photo.filename}<details><summary>Photo orientation (optional)</summary><label className="form-label w-100">Wall faced in this photo<select className="form-select" disabled={disabled || busy} value={photo.wall || ''} onChange={e=>labelView(photo.id,e.target.value)}><option value="">Unsure</option>{['top','right','bottom','left'].map(wall=><option key={wall} value={wall}>{wall[0].toUpperCase()+wall.slice(1)} wall</option>)}</select></label></details></figcaption></figure>)}</div>{photos.length > 0 && <p className="app-note">These photos will be used when you choose Analyze room.</p>}</section>;
}
