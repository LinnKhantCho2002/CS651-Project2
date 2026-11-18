import assert from 'node:assert/strict';
import {test} from 'node:test';
import {FieldValue} from 'firebase-admin/firestore';
import {readConfig} from '../src/config.js';
import {AnalyticsService} from '../src/services/analytics.js';
import {Telemetry} from '../src/services/telemetry.js';

const config = readConfig({ANALYTICS_DASHBOARD_ENABLED: 'true', FIRESTORE_ENABLED: 'true', GA4_PROPERTY_ID: '123456'});
const now = () => Date.parse('2026-11-17T23:59:00Z');

test('operational activity stores only allowlisted UTC counts and is independent of GA delivery', async () => {
  const writes = [];
  const db = {
    collection: collection => ({doc: date => ({id: date, set: async (payload, options) => writes.push({collection, date, payload, options})})}),
    getAll: async (...refs) => refs.map(ref => ({id: ref.id, data: () => ref.id === '2026-11-17' ? {project_opened: 3, unexpected: 100} : undefined})),
  };
  const activities = new AnalyticsService(config, {db: () => db, now});
  const telemetry = new Telemetry(config, {activities, fetchImpl: async () => assert.fail('GA is unconfigured')});
  await telemetry.event('project_opened', null, {private: 'Excluded'});
  await telemetry.event('unsupported_event', null);
  assert.deepEqual(writes, [{collection: 'analyticsDaily', date: '2026-11-17', payload: {project_opened: FieldValue.increment(1)}, options: {merge: true}}]);
  const report = await activities.appReport(7);
  assert.equal(report.daily[0].date, '2026-11-11');
  assert.equal(report.daily.at(-1).date, '2026-11-17');
  assert.equal(report.totals.project_opened, 3);
  assert.equal(report.totals.unexpected, undefined);
});

test('reports use bounded GA4 queries, exclude unrelated event rows and distinguish access failure from zero', async () => {
  const requests = [];
  const service = new AnalyticsService(config, {now, auth: {getClient: async () => ({request: async ({url, data}) => {
    requests.push({url, data});
    if (url.endsWith('runReport')) return {data: {rows: [{metricValues: [{value: '2'}, {value: '3'}, {value: '4'}]}]}};
    return {data: {rows: ['project_opened', 'unrelated_event'].map(name => ({dimensionValues: [{value: name}], metricValues: [{value: '2'}]}))}};
  }})}});
  const result = await service.ga4Report(7);
  assert.deepEqual(result, {status: 'ready', metrics: {activeUsers: 2, sessions: 3, screenPageViews: 4},
    recentEvents: [{name: 'project_opened', count: 2}]});
  assert.deepEqual(requests[0].data.dateRanges, [{startDate: '6daysAgo', endDate: 'today'}]);
  assert.equal(requests.length, 2);
  await service.ga4Report(7);
  assert.equal(requests.length, 2);
  const unavailable = new AnalyticsService(config, {auth: {getClient: async () => {throw new Error('denied');}}});
  assert.deepEqual(await unavailable.ga4Report(7), {status: 'unavailable'});
});
