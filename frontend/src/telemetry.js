// Keep identity/media out of analytics and respect browser privacy signals.
let measurementId = '', context, ready, reporter;
const reportedErrors = new WeakSet();
const allowed = new Set(['workspace_signed_in', 'voice_recorded', 'photos_selected', 'analysis_started', 'analysis_failed', 'project_save_started', 'plan_requested', 'plan_failed', 'plan_applied', 'plan_version_save_started', 'plan_version_opened']);
export function initializeAnalytics(config) {
  if (ready || !/^G-[A-Z0-9]+$/.test(config?.analyticsMeasurementId || '') || navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return;
  measurementId = config.analyticsMeasurementId;
  ready = new Promise(resolve => {
    window.dataLayer ||= [];
    window.gtag = function () {window.dataLayer.push(arguments);};
    window.gtag('js', new Date());
    window.gtag('config', measurementId, {send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, page_location: location.origin + location.pathname, page_referrer: ''});
    const script = document.createElement('script'); script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    script.onload = () => {
      window.gtag('event', 'page_view', {page_location: location.origin + location.pathname, page_title: document.title, page_referrer: ''});
      window.gtag('get', measurementId, 'client_id', clientId => window.gtag('get', measurementId, 'session_id', sessionId => {
        if (/^\d{1,20}\.\d{1,20}$/.test(clientId || '') && /^\d{1,20}$/.test(String(sessionId || ''))) context = {clientId, sessionId: String(sessionId)};
        resolve();
      }));
    };
    script.onerror = () => resolve(); document.head.append(script);
  });
}
export function track(name) {
  if (measurementId && allowed.has(name)) window.gtag?.('event', name, {page_location: location.origin + location.pathname});
}
// Analytics failure or blocking must never prevent an authenticated API request.
export async function analyticsHeaders() {
  if (ready && !context) await Promise.race([ready, new Promise(resolve => setTimeout(resolve, 300))]);
  return context ? {'X-Analytics-Client-Id': context.clientId, 'X-Analytics-Session-Id': context.sessionId} : {};
}
// Report categories only: error messages/stacks can contain private room data.
export function reportFailure(stage, error) {
  if (error?.name === 'AbortError') return;
  if (error && typeof error === 'object') {if (reportedErrors.has(error)) return; reportedErrors.add(error);}
  reporter?.('operation', stage);
}
export function installErrorReporting(report) {
  let count = 0;
  const send = (kind, stage = 'workspace') => {if (++count <= 5) Promise.resolve(report(kind, stage)).catch(() => {});};
  reporter = send;
  const runtime = () => send('runtime'), rejection = () => send('unhandled_rejection');
  window.addEventListener('error', runtime); window.addEventListener('unhandledrejection', rejection);
  return () => {if (reporter === send) reporter = null; window.removeEventListener('error', runtime); window.removeEventListener('unhandledrejection', rejection);};
}
export async function initializePublicAnalytics() {
  try {const response = await fetch('/api/config'); if (response.ok) initializeAnalytics(await response.json());} catch { /* Analytics never prevents using the app. */ }
}
