import {FieldValue} from 'firebase-admin/firestore';
import {GoogleAuth} from 'google-auth-library';
import {activityLabels, ga4EventLabels} from '../../../shared/analytics-events.js';
import {logEvent} from './telemetry.js';

const activities = Object.keys(activityLabels);
const ga4Events = Object.keys(ga4EventLabels);
const ga4Metrics = ['activeUsers', 'sessions', 'screenPageViews'];
const day = 86_400_000;
const count = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const utcDate = milliseconds => new Date(milliseconds).toISOString().slice(0, 10);

export function mayViewAnalytics(config, user, verifiedGoogleEmail) {
  return config.analytics?.enabled && !!user && (
    user.admin || user.uid === config.analytics.viewerUid ||
    config.analytics.viewerEmails?.has(verifiedGoogleEmail?.toLowerCase())
  );
}

export class AnalyticsService {
  constructor(config, {db, now = Date.now, auth} = {}) {
    this.config = config;
    this.db = db;
    this.now = now;
    this.auth = auth || new GoogleAuth({scopes: ['https://www.googleapis.com/auth/analytics.readonly']});
    this.ga4Cache = new Map();
  }

  ref(date) {return this.db().collection('analyticsDaily').doc(date);}

  async record(name) {
    if (!this.config.analytics?.enabled || !this.config.databaseEnabled || !Object.hasOwn(activityLabels, name)) return;
    let deadline;
    try {
      const action = this.ref(utcDate(this.now())).set({[name]: FieldValue.increment(1)}, {merge: true});
      await Promise.race([action, new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('Activity write timed out')), 1500);
      })]);
    } catch {
      logEvent('analytics_activity_write', {eventName: name, outcome: 'failed'});
    } finally {clearTimeout(deadline);}
  }

  async appReport(days) {
    if (!this.config.databaseEnabled) return {status: 'unavailable'};
    const now = this.now(), dates = Array.from({length: days}, (_, index) => utcDate(now - (days - 1 - index) * day));
    try {
      const snapshots = await this.db().getAll(...dates.map(date => this.ref(date)));
      const documents = new Map(snapshots.map(snapshot => [snapshot.id, snapshot.data()]));
      const totals = Object.fromEntries(activities.map(name => [name, 0]));
      const daily = dates.map(date => {
        const data = documents.get(date);
        const events = Object.fromEntries(activities.map(name => [name, count(data?.[name])]));
        for (const name of activities) totals[name] += events[name];
        return {date, events};
      });
      return {status: 'ready', daily, totals};
    } catch {
      logEvent('analytics_report', {source: 'app', outcome: 'failed'});
      return {status: 'unavailable'};
    }
  }

  async queryGa4(days) {
    const propertyId = this.config.ga4.propertyId;
    try {
      const client = await this.auth.getClient();
      const request = (method, data) => client.request({
        url: `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:${method}`,
        method: 'POST', data, timeout: 5000, retry: false,
      });
      const [{data: history}, {data: realtime}] = await Promise.all([
        request('runReport', {dateRanges: [{startDate: `${days - 1}daysAgo`, endDate: 'today'}], metrics: ga4Metrics.map(name => ({name}))}),
        request('runRealtimeReport', {dimensions: [{name: 'eventName'}], metrics: [{name: 'eventCount'}],
          dimensionFilter: {filter: {fieldName: 'eventName', inListFilter: {values: ga4Events}}}, limit: ga4Events.length}),
      ]);
      const metrics = Object.fromEntries(ga4Metrics.map((name, index) => [name, count(history.rows?.[0]?.metricValues?.[index]?.value)]));
      const recentEvents = (realtime.rows || []).flatMap(row => {
        const name = row.dimensionValues?.[0]?.value;
        return ga4Events.includes(name) ? [{name, count: count(row.metricValues?.[0]?.value)}] : [];
      }).sort((a, b) => b.count - a.count);
      return {status: 'ready', metrics, recentEvents};
    } catch (error) {
      logEvent('analytics_report', {source: 'ga4', outcome: 'failed', status: Number(error.response?.status) || null});
      return {status: 'unavailable'};
    }
  }

  ga4Report(days) {
    if (!this.config.ga4?.propertyId) return {status: 'unconfigured'};
    const timestamp = this.now(), cached = this.ga4Cache.get(days);
    if (cached && timestamp < cached.expires) return cached.report;
    const report = this.queryGa4(days);
    this.ga4Cache.set(days, {expires: timestamp + 45_000, report});
    return report;
  }

  async report(days) {
    const [app, ga4] = await Promise.all([this.appReport(days), this.ga4Report(days)]);
    return {days, app, ga4, ga4ServerEventsConfigured: Boolean(this.config.ga4?.measurementId && this.config.ga4?.apiSecret)};
  }
}
