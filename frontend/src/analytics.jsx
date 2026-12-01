import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import {accountLabel, AuthProvider, useSession, apiRequest} from './auth.jsx';
import {Navigation, Footer} from './components.jsx';
import {activityLabels, ga4EventLabels} from '../../shared/analytics-events.js';

const metrics = {activeUsers: 'Active users', sessions: 'Sessions', screenPageViews: 'Page views'};
const formatNumber = new Intl.NumberFormat();
const dayFormat = new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric', timeZone: 'UTC'});
const shortDate = value => dayFormat.format(new Date(value + 'T00:00:00Z'));

function Metrics({labels, values}) {
  return <dl className="analytics-metrics">
    {Object.entries(labels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{formatNumber.format(values[key])}</dd></div>)}
  </dl>;
}

function Activity({report}) {
  if (report.status !== 'ready') return <section className="panel analytics-panel"><h2>Roomwise activity</h2><p role="status">Roomwise activity is temporarily unavailable.</p></section>;
  const daily = report.daily.map(({date, events}) => ({date, total: Object.values(events).reduce((sum, count) => sum + count, 0)}));
  const maximum = Math.max(1, ...daily.map(({total}) => total));
  return <section className="panel analytics-panel" aria-labelledby="app-activity-heading">
    <header><h2 id="app-activity-heading">Roomwise activity</h2><p>Counts of successful Cloud Run actions since the dashboard was enabled.</p></header>
    <Metrics labels={activityLabels} values={report.totals}/>
    <div className="analytics-chart-heading"><h3>Actions by day</h3><span>UTC</span></div>
    <div className="analytics-chart" aria-hidden="true">
      {daily.map(({date, total}) => <div className="analytics-column" key={date} title={`${shortDate(date)} · ${total} actions`}>
        <div className="analytics-bar" style={{height: `${total / maximum * 100}%`}}/>
      </div>)}
    </div>
    <div className="analytics-chart-axis"><span>{shortDate(daily[0].date)}</span><span>{shortDate(daily.at(-1).date)}</span></div>
    <details className="analytics-table"><summary>Daily counts</summary><table className="table table-sm mb-0">
      <thead><tr><th scope="col">Day (UTC)</th><th scope="col">Actions</th></tr></thead>
      <tbody>{daily.map(({date, total}) => <tr key={date}><th scope="row">{date}</th><td>{formatNumber.format(total)}</td></tr>)}</tbody>
    </table></details>
  </section>;
}

function Ga4({report, serverEventsConfigured}) {
  const ready = report.status === 'ready';
  return <section className="panel analytics-panel" aria-labelledby="ga4-heading">
    <header><h2 id="ga4-heading">Google Analytics</h2><p>Reports use the GA4 property’s time zone. Today’s totals may take time to appear.</p></header>
    {ready ? <>
      <Metrics labels={metrics} values={report.metrics}/>
      <div className="analytics-chart-heading"><h3>Realtime events</h3><span>Last 30 minutes</span></div>
      {report.recentEvents.length ? <table className="table table-sm analytics-events">
        <thead><tr><th scope="col">Event</th><th scope="col">Count</th></tr></thead>
        <tbody>{report.recentEvents.map(({name, count}) => <tr key={name}><th scope="row">{ga4EventLabels[name]}</th><td>{formatNumber.format(count)}</td></tr>)}</tbody>
      </table> : <p>No tracked events in the last 30 minutes.</p>}
    </> : <p className="analytics-status" role="status">{report.status === 'unconfigured'
      ? 'A GA4 property needs to be configured for this dashboard.'
      : 'Roomwise could not read the GA4 property. Check property access and try again.'}</p>}
    <p className="analytics-delivery">Server event delivery {serverEventsConfigured ? 'configured' : 'needs a Measurement Protocol secret'}.</p>
  </section>;
}

function Reports() {
  const [days, setDays] = useState(7);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState({status: 'loading'});
  useEffect(() => {
    const request = new AbortController();
    setResult({status: 'loading'});
    apiRequest(`/api/analytics?days=${days}`, {signal: request.signal}).then(data => {
      if (!request.signal.aborted) setResult({status: 'ready', data});
    }).catch(error => {
      if (!request.signal.aborted) setResult({status: error.status === 403 ? 'forbidden' : 'error', message: error.message});
    });
    return () => request.abort();
  }, [days, version]);
  if (result.status === 'forbidden') return <p className="panel analytics-status" role="status">{result.message}</p>;
  const current = result.status === 'ready' && result.data.days === days ? result.data : null;
  return <>
    <div className="analytics-controls">
      <div className="filter-group" role="group" aria-label="Reporting period">
        {[7, 30].map(period => <button type="button" className={days === period ? 'selected' : ''} key={period}
          aria-pressed={days === period} onClick={() => setDays(period)}>Last {period} days</button>)}
      </div>
      <button type="button" className="btn btn-outline-primary" disabled={result.status === 'loading'} onClick={() => setVersion(value => value + 1)}>Refresh</button>
    </div>
    {current ? <div className="analytics-panels">
      <Activity report={current.app}/>
      <Ga4 report={current.ga4} serverEventsConfigured={current.ga4ServerEventsConfigured}/>
    </div> : <p className="panel analytics-status" role={result.status === 'error' ? 'alert' : 'status'}>{result.status === 'error' ? result.message : 'Loading analytics…'}</p>}
  </>;
}

function Dashboard() {
  const {user, loading, error} = useSession();
  return <><Navigation account={loading ? "Account" : accountLabel(user)}/><main id="main-content" tabIndex={-1} className="container analytics-page">
    <div className="analytics-heading"><h1>Analytics</h1><a href="app.html">Back to Roomwise</a></div>
    {loading ? <p role="status">Checking your account…</p> : user ? <Reports key={user.uid}/> : <section className="panel analytics-status">
      <p>{error || 'Sign in with an authorized Roomwise account to see reports.'}</p><a className="btn btn-primary" href="login.html">Sign in</a>
    </section>}
  </main><Footer/></>;
}
createRoot(document.getElementById('root')).render(<AuthProvider trackWorkspace={false}><Dashboard/></AuthProvider>);
