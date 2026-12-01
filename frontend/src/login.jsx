import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import {Navigation, Footer} from './components.jsx';
import {accountLabel, AuthProvider, useSession} from './auth.jsx';
function LoginPage() {
  const session = useSession(), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function enter() {setBusy(true); setMessage(''); try {const result=await session.login(); if(!result?.redirecting)location.assign('app.html');} catch (error) {setMessage(error.message);} finally {setBusy(false);}}
  return <><Navigation active="Login" account={session.loading ? "Account" : accountLabel(session.user)}/><main id="main-content" tabIndex={-1} className="container page-section"><div className="login-layout"><section><h1>Your room plans</h1><p className="lead">{session.user ? 'Plan a room or reopen a saved layout.' : 'Sign in to plan a room or reopen a saved layout.'}</p><img src="images/workspace.svg" className="mini-graphic mt-4" alt="Sample room plan with an open walkway"/></section><section className="panel"><h2>{session.user ? 'Signed in' : 'Sign in to Roomwise'}</h2><p className="muted">{session.user ? 'Your workspace is ready. You can connect Google Photos when you choose a room photo.' : 'Use your Google account. Google Photos access is requested separately when you choose to connect it.'}</p>{session.user ? <a className="btn btn-primary w-100" href="app.html">Open your workspace</a> : <button className="btn btn-primary w-100" onClick={enter} disabled={busy || session.loading || !session.configured}>{busy ? 'Signing in…' : session.loading ? 'Loading…' : 'Continue with Google'}</button>}{!session.loading && !session.configured && <p className="app-note mt-3">Google sign-in is currently unavailable.</p>}{(message || session.error) && <p className="alert alert-primary mt-3" role="status">{message || session.error}</p>}<a className="btn btn-link w-100 mt-3" href="app.html?example=1">Explore the example room</a></section></div></main><Footer/></>;
}
createRoot(document.getElementById('root')).render(<AuthProvider><LoginPage/></AuthProvider>);
