import {randomUUID} from 'node:crypto';
export function logEvent(event, fields = {}) {console.log(JSON.stringify({severity: 'INFO', event, ...fields}));}
// Only broad outcomes and browser-generated analytics IDs leave this service.
export class Telemetry {
  constructor(config, {fetchImpl = fetch, activities} = {}) {this.config = config; this.fetch = fetchImpl; this.activities = activities;}
  context(req) {
    const clientId = req.get('X-Analytics-Client-Id'), sessionId = req.get('X-Analytics-Session-Id');
    return /^\d{1,20}\.\d{1,20}$/.test(clientId || '') && /^\d{1,20}$/.test(sessionId || '') ? {clientId, sessionId} : null;
  }
  async event(name, context, parameters = {}) {
    await Promise.all([this.activities?.record(name), this.deliver(name, context, parameters)]);
  }
  async deliver(name, context, parameters) {
    if (!context || !this.config.ga4?.apiSecret || !this.config.ga4?.measurementId) return;
    const url = new URL('https://www.google-analytics.com/mp/collect');
    url.searchParams.set('measurement_id', this.config.ga4.measurementId); url.searchParams.set('api_secret', this.config.ga4.apiSecret);
    try {
      const result = await this.fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(3000), body: JSON.stringify({client_id: context.clientId, events: [{name, params: {...parameters, session_id: Number(context.sessionId), engagement_time_msec: 1}}]})});
      logEvent('analytics_delivery', {outcome: result.ok ? 'sent' : 'failed', eventName: name});
    } catch {logEvent('analytics_delivery', {outcome: 'failed', eventName: name});}
  }
}
// Cloud Run captures JSON stdout in Cloud Logging without an extra transport.
export function requestTelemetry(req, res, next) {
  req.requestId = randomUUID(); res.set('X-Request-Id', req.requestId);
  const started = Date.now();
  res.on('finish', () => {
    // The matched route template excludes account IDs, document IDs and query strings.
    logEvent('api_request', {requestId: req.requestId, method: req.method, route: req.route?.path || 'unmatched', status: res.statusCode, durationMs: Date.now() - started});
  });
  next();
}
