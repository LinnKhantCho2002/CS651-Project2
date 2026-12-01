import React, {createContext, useContext, useEffect, useState} from 'react';
import {initializeAnalytics, analyticsHeaders, installErrorReporting, reportFailure, track} from './telemetry.js';
import {getApps, initializeApp} from 'firebase/app';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut} from 'firebase/auth';
export function accountLabel(user) {
  return user ? user.displayName?.trim() || user.email || 'Signed in' : 'Login';
}

export async function loadPublicClient() {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error('Roomwise could not load sign-in settings. Refresh to try again.');
  const config = await response.json();
  initializeAnalytics(config);
  const auth = config.firebase ? getAuth(getApps()[0] || initializeApp(config.firebase)) : null;
  return {auth, config};
}

let initialization;
async function getClient() {
  if (!initialization) initialization = (async () => {
    const {auth, config} = await loadPublicClient();
    if (!auth) return {auth, config};
    await auth.authStateReady();
    let loginError = '';
    const currentUrl = new URL(location.href), result = currentUrl.searchParams.get('signin');
    if (result) {
      currentUrl.searchParams.delete('signin'); history.replaceState(null, '', currentUrl);
      if (result === 'complete') {
        try {
          const response = await fetch('/api/auth/credential', {method: 'POST'}), body = await response.json();
          if (!response.ok) throw new Error(body.error?.message || 'Your sign-in expired. Please try again.');
          await signInWithCredential(auth, GoogleAuthProvider.credential(body.idToken));
          location.replace('app.html');
        } catch (error) {loginError = error.code ? authMessage(error) : error.message;}
      } else loginError = result === 'canceled' ? 'Sign-in was canceled. You can try again.' : 'Your sign-in could not be completed. Please try again.';
    }
    return {auth, config, loginError};
  })();
  return initialization;
}
export function authMessage(error) {
  const messages = {'auth/popup-closed-by-user': 'Sign-in was canceled. You can try again.', 'auth/cancelled-popup-request': 'Sign-in was canceled. You can try again.', 'auth/popup-blocked': 'Allow the Google sign-in popup and try again.', 'auth/unauthorized-domain': 'This website needs to be added to Firebase authorized domains.', 'auth/network-request-failed': 'Google could not be reached. Check your connection and try again.'};
  return messages[error.code] || 'Sign-in could not be completed. Check the project configuration and try again.';
}
export async function apiRequest(path, {binary = false, ...options} = {}) {
  const {auth} = await getClient(), user = auth?.currentUser;
  if (!user) throw new Error('Sign in to continue.');
  const analytics = await analyticsHeaders();
  let response;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await user.getIdToken(attempt > 0);
    // Never retry an old workspace request after sign-out or a user switch.
    if (options.signal?.aborted || auth.currentUser?.uid !== user.uid) throw new DOMException('Request canceled', 'AbortError');
    response = await fetch(path, {...options, headers: {...analytics, ...options.headers, Authorization: `Bearer ${token}`}});
    if (auth.currentUser?.uid !== user.uid) throw new DOMException('Request canceled', 'AbortError');
    if (response.status !== 401) break;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.error?.message || 'The request failed. Please try again.');
    error.code = body.error?.code; error.status = response.status;
    if (path !== '/api/client-errors') reportFailure(path.startsWith('/api/photos') ? 'photos' : path.startsWith('/api/analyses') ? 'analysis' : path.startsWith('/api/projects') ? 'projects' : 'workspace', error);
    throw error;
  }
  if (response.status === 204) return null;
  return binary ? response.blob() : response.json();
}
const Session = createContext(null);
export const useSession = () => useContext(Session);
export function AuthProvider({children, trackWorkspace = true}) {
  const [state, setState] = useState({loading: true, user: null, configured: false, photosConfigured: false, error: ''});
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    let disposed = false, unsubscribe;
    getClient().then(({auth, config, loginError = ''}) => {
      if (disposed) return;
      if (!auth) return setState({loading: false, user: null, configured: false, photosConfigured: config.photosConfigured, error: ''});
      unsubscribe = onAuthStateChanged(auth, user => setState({loading: false, user, configured: true, photosConfigured: config.photosConfigured, error: loginError}));
    }).catch(error => {if (!disposed) setState(previous => ({...previous, loading: false, error: error.message}));});
    return () => {disposed = true; unsubscribe?.();};
  }, []);
  useEffect(() => {
    if (!state.user) return;
    if (trackWorkspace) track('workspace_signed_in');
    return installErrorReporting((kind, stage) => apiRequest('/api/client-errors', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind, stage})}));
  }, [state.user?.uid, trackWorkspace]);
  async function login() {
    const {auth, config} = await getClient();
    if (!auth) throw new Error('Google sign-in needs Firebase configuration. See the local setup guide.');
    if (config.signInConfigured) {
      const response = await fetch('/api/auth/start', {method: 'POST'}), body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || 'Google sign-in could not be started.');
      location.assign(body.authorizationUrl); return {redirecting: true};
    }
    const provider = new GoogleAuthProvider(); provider.setCustomParameters({prompt: 'select_account'});
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {throw new Error(authMessage(error));}
  }
  async function logout() {
    // Unmount the account workspace immediately, even if provider cleanup is slow.
    setSigningOut(true);
    try {
      const {auth} = await getClient();
      try {await apiRequest('/api/photos/connection', {method: 'DELETE'});} finally {if (auth) await signOut(auth);}
    } finally {setSigningOut(false);}
  }
  return <Session.Provider value={{...state, user: signingOut ? null : state.user, loading: signingOut || state.loading, login, logout}}>{children}</Session.Provider>;
}
export function SessionBar({beforeLeave}) {
  const session = useSession(), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [verifiedUser, setVerifiedUser] = useState(null), [verificationError, setVerificationError] = useState('');
  useEffect(() => {
    let disposed = false;
    setVerifiedUser(null); setVerificationError('');
    if (session.user) apiRequest('/api/me').then(({user, analytics}) => {
      if (disposed) return;
      if (user.uid !== session.user.uid) throw new Error('The signed-in account could not be confirmed. Sign out and try again.');
      setVerifiedUser({...user, analytics});
    }).catch(error => {if (!disposed) setVerificationError(error.message);});
    return () => {disposed = true;};
  }, [session.user?.uid]);
  async function leave() {if (beforeLeave && !beforeLeave()) return; setBusy(true); try {await session.logout();} catch {setMessage('Signed out. The server connection could not be cleared and will expire automatically.');} finally {setBusy(false);}}
  return <section className="panel session-bar" aria-label="Roomwise account" data-verified-uid={verifiedUser?.uid}><div><strong>{session.loading ? 'Checking your account…' : session.user ? accountLabel(session.user) : 'Explore the example room'}</strong><p className="small muted mb-0">{session.user ? session.user.email : session.configured ? 'Sign in to import your room photos.' : 'Google sign-in is currently unavailable.'}</p>{session.user && <p className="small mb-0" role="status">{verificationError || (verifiedUser ? 'Account verified.' : 'Verifying your account…')}</p>}{(message || session.error) && <p role="status">{message || session.error}</p>}</div>{session.user ? <div className="d-flex gap-2 flex-wrap">{verifiedUser?.analytics && <a className="btn btn-outline-primary" href="analytics.html">Analytics</a>}<button className="btn btn-outline-primary" disabled={busy} onClick={leave}>{busy ? 'Signing out…' : 'Sign out'}</button></div> : <a className="btn btn-outline-primary" href="login.html">Sign in</a>}</section>;
}
