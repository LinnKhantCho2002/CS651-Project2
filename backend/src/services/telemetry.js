import {randomUUID} from 'node:crypto';
export function logEvent(event, fields = {}) {console.log(JSON.stringify({severity: 'INFO', event, ...fields}));}

export async function logExternalCall(provider, operation, requestId, call) {
  const started = Date.now();
  let outcome = 'failed';
  try {
    const result = await call();
    outcome = 'completed';
    return result;
  } finally {
    logEvent('external_api', {provider, operation, requestId, outcome, durationMs: Date.now() - started});
  }
}

const geminiOperations = new Set(['photo_analysis', 'audio_analysis', 'room_requirements', 'room_layout', 'room_explanation']);

// Only broad outcomes and browser-generated analytics IDs leave this service.
export class Telemetry {
  constructor(config, {fetchImpl = fetch, activities} = {}) {this.config = config; this.fetch = fetchImpl; this.activities = activities;}
  context(req) {
    const clientId = req.get('X-Analytics-Client-Id'), sessionId = req.get('X-Analytics-Session-Id');
    return /^\d{1,20}\.\d{1,20}$/.test(clientId || '') && /^\d{1,20}$/.test(sessionId || '') ? {clientId, sessionId} : null;
  }
  async event(name, context, parameters = {}) {
    await Promise.all([this.activities?.record(name), this.deliver(context, [{name, params: parameters}])]);
  }
  // The media and planning flows each make at most three model calls per request.
  async withGeminiCalls(req, action) {
    const context = this.context(req), events = [];
    const startCall = operation => {
      if (!context || !geminiOperations.has(operation)) return;
      // A planning deadline can end the request before the provider settles.
      const params = {operation, outcome: 'failed'};
      events.push({name: 'gemini_api_call', params});
      return outcome => {if (outcome === 'completed') params.outcome = outcome;};
    };
    try {return await action(startCall);}
    finally {if (events.length) await this.deliver(context, events);}
  }
  async deliver(context, events) {
    if (!context || !this.config.ga4?.apiSecret || !this.config.ga4?.measurementId) return;
    const url = new URL('https://www.google-analytics.com/mp/collect');
    url.searchParams.set('measurement_id', this.config.ga4.measurementId); url.searchParams.set('api_secret', this.config.ga4.apiSecret);
    const payload = {client_id: context.clientId, events: events.map(({name, params}) => ({
      name, params: {...params, session_id: Number(context.sessionId), engagement_time_msec: 1},
    }))};
    let outcome = 'failed';
    try {
      const response = await this.fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(3000), body: JSON.stringify(payload)});
      if (response.ok) outcome = 'sent';
    } catch { /* Delivery failures must not affect the application request. */ }
    for (const {name} of events) logEvent('analytics_delivery', {outcome, eventName: name});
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
