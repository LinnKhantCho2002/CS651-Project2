import {reportFailure, track} from './telemetry.js';
import React, {useEffect, useRef, useState} from 'react';
import {mediaLimits} from './workspace-api.js';

const formats = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];
const clock = ms => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

// Media stays in this component until explicit analysis submission. No transcript SDK
// or prerecorded fallback replaces the fresh audio bytes required by the assignment.
export function VoiceBriefRecorder({onChange, onActive, disabled = false}) {
  const [phase, setPhase] = useState('idle'), [elapsed, setElapsed] = useState(0);
  const [clip, setClip] = useState(null), [message, setMessage] = useState('');
  const active = useRef(null), generation = useRef(0), preview = useRef(null), change = useRef(onChange);
  change.current = onChange;
  useEffect(()=>{onActive?.(['reading','requesting','recording','finishing'].includes(phase));return ()=>onActive?.(false);},[phase,onActive]);
  const supported = !!(globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);

  function clearPreview() {
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = null; setClip(null); change.current(null);
  }
  function release(session) {
    clearInterval(session.timer);
    for (const track of session.stream.getTracks()) {track.onended = null; track.stop();}
  }
  function discardSession() {
    generation.current++;
    const session = active.current; active.current = null;
    if (!session) return;
    session.recorder.ondataavailable = session.recorder.onstop = session.recorder.onerror = null;
    if (session.recorder.state !== 'inactive') session.recorder.stop();
    release(session);
  }
  useEffect(() => () => {
    discardSession();
    if (preview.current) URL.revokeObjectURL(preview.current);
  }, []);

  function finish() {
    const session = active.current;
    if (!session || session.recorder.state === 'inactive') return;
    session.durationMs = Math.min(mediaLimits.maxDurationMs, Math.round(performance.now() - session.started));
    clearInterval(session.timer); setPhase('finishing'); session.recorder.stop();
  }
  async function start() {
    discardSession(); setElapsed(0); setMessage(''); setPhase('requesting');
    const ticket = generation.current;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: true, video: false});
      // A permission prompt can resolve after cancel, sign-out, or unmount.
      if (ticket !== generation.current) {stream.getTracks().forEach(track => track.stop()); return;}
      const mimeType = formats.find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error('This browser cannot record a supported audio format. Try a current Chrome or Safari browser.');
      const recorder = new MediaRecorder(stream, {mimeType, audioBitsPerSecond: 64_000});
      const session = {recorder, stream, chunks: [], bytes: 0, started: performance.now(), durationMs: 0};
      active.current = session;
      recorder.ondataavailable = event => {
        if (active.current !== session || !event.data.size) return;
        session.bytes += event.data.size;
        if (session.bytes > mediaLimits.maxAudioBytes) {
          discardSession(); setPhase('idle'); setMessage('The recording exceeded 10 MB. Record a shorter brief.'); return;
        }
        session.chunks.push(event.data);
      };
      recorder.onerror = () => {discardSession(); setPhase('idle'); setMessage('Recording was interrupted. Check your microphone and try again.');};
      recorder.onstop = () => {
        if (active.current !== session) return;
        active.current = null; release(session);
        const blob = new Blob(session.chunks, {type: recorder.mimeType || mimeType});
        if (!blob.size || session.durationMs < mediaLimits.minDurationMs) {
          setPhase('idle'); setMessage('Record at least one second of audio before stopping.'); return;
        }
        const recording = {blob, durationMs: session.durationMs};
        clearPreview(); preview.current = URL.createObjectURL(blob);
        setClip({...recording, url: preview.current}); setElapsed(session.durationMs); setPhase('ready');
        setMessage('Your voice brief is ready. Listen back before analyzing your room.'); change.current(recording);
        track('voice_recorded');
      };
      for (const track of stream.getAudioTracks()) track.onended = () => {discardSession(); setPhase('idle'); setMessage('The microphone disconnected. Reconnect it and try again.');};
      recorder.start(250); setPhase('recording');
      session.timer = setInterval(() => {
        const duration = performance.now() - session.started;
        setElapsed(Math.min(duration, mediaLimits.maxDurationMs));
        if (duration >= mediaLimits.maxDurationMs) finish();
      }, 100);
    } catch (error) {
      reportFailure('recorder', error);
      stream?.getTracks().forEach(track => track.stop());
      if (ticket !== generation.current) return;
      discardSession(); setPhase('idle');
      const errors = {NotAllowedError: 'Microphone access was denied. Allow it in your browser settings, then try again.', NotFoundError: 'No microphone was found. Connect one and try again.', NotReadableError: 'The microphone is busy or unavailable. Close other recording apps and try again.'};
      setMessage(errors[error.name] || error.message || 'Recording could not start. Try again.');
    }
  }
  async function chooseRecording(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > mediaLimits.maxAudioBytes) {setMessage('Choose a recording under 10 MB.'); return;}
    const ticket = ++generation.current;
    const url = URL.createObjectURL(file);
    const player = new Audio();
    setPhase('reading'); setMessage('');
    try {
      const durationMs = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Audio timed out')), 5000);
        player.onloadedmetadata = () => {clearTimeout(timer); resolve(Math.round(player.duration * 1000));};
        player.onerror = () => {clearTimeout(timer); reject(new Error('Unreadable recording'));};
        player.preload = 'metadata'; player.src = url;
      });
      if (ticket !== generation.current) return;
      if (!Number.isFinite(durationMs) || durationMs < mediaLimits.minDurationMs || durationMs > mediaLimits.maxDurationMs) throw new Error('Invalid duration');
      clearPreview();
      preview.current = URL.createObjectURL(file);
      const recording = {blob:file, durationMs};
      setClip({...recording,url:preview.current}); setElapsed(durationMs); change.current(recording);
      setPhase('ready'); setMessage('Your voice brief is ready. Listen back before analyzing your room.');
    } catch {
      if (ticket === generation.current) {setPhase('idle'); setMessage('Choose an audio-only M4A (AAC) recording between 1 second and 2 minutes, or record here.');}
    } finally {player.removeAttribute('src'); player.load(); URL.revokeObjectURL(url);}
  }
  const busy = ['reading','requesting', 'recording', 'finishing'].includes(phase);
  return <section className="panel voice-brief" aria-labelledby="voice-title">
    <div className="eyebrow">YOUR VOICE BRIEF</div><h2 id="voice-title">Tell us what you want to change.</h2>
    <p className="muted">Describe how you use the room, furniture to keep, and what would make it work better. Record 1 second to 2 minutes.</p>
    {!supported && <p role="status">Voice recording needs a supported browser and a secure connection. Try Chrome or Safari over HTTPS, or localhost.</p>}
    <div className="photo-actions">
      {!busy && <button className="btn btn-primary" disabled={disabled || !supported} onClick={start}>{clip ? 'Record again' : 'Record voice brief'}</button>}
      {!busy && <label className="btn btn-outline-primary mb-0">Choose a voice memo<input className="visually-hidden" aria-label="Choose a voice memo" type="file" accept=".m4a,audio/mp4" disabled={disabled} onChange={chooseRecording}/></label>}
      {phase === 'reading' && <span role="status">Reading your voice memo…</span>}
      {phase === 'recording' && <button className="btn btn-primary" onClick={finish}>Stop recording</button>}
      {phase === 'finishing' && <button className="btn btn-primary" disabled>Finishing recording…</button>}
      {phase === 'requesting' && <span role="status">Waiting for microphone permission…</span>}
      {(busy || clip) && <button className="btn btn-outline-primary" disabled={disabled || phase === 'finishing'} onClick={() => {discardSession(); if (!busy) clearPreview(); setElapsed(busy && clip ? clip.durationMs : 0); setPhase(busy && clip ? 'ready' : 'idle'); setMessage(busy ? 'Recording canceled.' : 'Recording removed. You can start again.');}}>{busy ? 'Cancel recording' : 'Remove recording'}</button>}
      <span className={'recording-clock' + (phase === 'recording' ? ' is-recording' : '')} aria-label={`Recording duration ${clock(elapsed)}`}>{clock(elapsed)} / 2:00</span>
    </div>
    {clip && <audio className="voice-playback" controls src={clip.url} aria-label="Play your recorded voice brief" />}
    {message && <p className="mt-3 mb-0" role="status">{message}</p>}
    <p className="app-note mb-0 mt-3">The recording stays in this page until you choose Analyze room. Removing it or signing out clears it.</p>
  </section>;
}
