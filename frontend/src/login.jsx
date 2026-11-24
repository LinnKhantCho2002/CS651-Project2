import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import {Navigation, Footer} from './components.jsx';
import {AuthProvider, useSession} from './auth.jsx';
function LoginPage() {
  const session = useSession(), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function enter() {setBusy(true); setMessage(''); try {const result=await session.login(); if(!result?.redirecting)location.assign('app.html');} catch (error) {setMessage(error.message);} finally {setBusy(false);}}
  return <><Navigation active="Login"/><main id="main-content" tabIndex={-1} className="container page-section"><div className="login-layout"><section><div className="eyebrow">ROOMWISE / YOUR NEXT SMALL CHANGE</div><h1>Make room for your next idea.</h1><p className="lead">Sign in to bring your room photos into your workspace.</p><img src="images/workspace.svg" className="mini-graphic mt-4" alt="Sample room plan with an open walkway"/></section><section className="panel"><h2>{session.user ? 'Welcome back.' : 'Sign in to Roomwise'}</h2><p className="muted">Use your Google account. Google Photos access is requested separately when you choose to connect it.</p>{session.user ? <a className="btn btn-primary w-100" href="app.html">Open your workspace</a> : <button className="btn btn-primary w-100" onClick={enter} disabled={busy || session.loading || !session.configured}>{busy ? 'Signing in…' : session.loading ? 'Loading…' : 'Continue with Google'}</button>}{!session.loading && !session.configured && <p className="app-note mt-3">Google sign-in needs Firebase configuration. The local setup guide lists the required values.</p>}{(message || session.error) && <p className="alert alert-primary mt-3" role="status">{message || session.error}</p>}<a className="btn btn-link w-100 mt-3" href="app.html?example=1">Explore the example room</a></section></div></main><Footer/></>;
}
createRoot(document.getElementById('root')).render(<AuthProvider><LoginPage/></AuthProvider>);
