import {furniturePoint} from './drag-in-room.mjs';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {mkdtemp, rm} from 'node:fs/promises';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {build} from 'esbuild';
import {createApp} from '../../backend/src/app.js';
import {reviewedRequirements} from '../../backend/src/services/requirements.js';
import {reviewsMatch} from '../../backend/src/services/projects.js';
import {readConfig} from '../../backend/src/config.js';
import {validateAudio} from '../../backend/src/services/media.js';
import {projectSchema, validate} from '../../backend/src/schemas.js';
import {ProjectStore} from '../../backend/src/services/projects.js';
import {database} from '../../backend/test/helpers/firestore.js';
import {validateSuggestion} from '../../shared/layout-suggestions.js';

// Only the isolated fixture bundle substitutes authentication. The actual app
// bundle and backend are tested separately below with their production code.
const require = createRequire(import.meta.url);
const {chromium, webkit} = require(process.env.ROOMWISE_PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'output/sprint-2/frontend');
await mkdir(output, {recursive: true});
const buildResult = await build({
  entryPoints: [join(root, 'frontend/src/workspace.jsx')], bundle: true, write: false,
  plugins: [{name: 'isolated-workspace-auth', setup(builder) {
    // The Windows WebKit build may lack MediaRecorder. A test-only seed lets
    // that engine exercise the unchanged review/editor and persistence flow;
    // Chrome still records and validates real encoded synthetic audio.
    builder.onLoad({filter: /workspace\.jsx$/}, async args => ({loader: 'jsx', resolveDir: join(root, 'frontend/src'),
      contents: (await readFile(args.path, 'utf8')).replace(' function buildLayout(nextReview = review, freshAnalysis = false) {',
        ' window.seedFixtureAnalysis = value => {setStep("layout");setAnalysis(value);setReview(startReview(value,room));};\n function buildLayout(nextReview = review, freshAnalysis = false) {'),
    }));
    builder.onResolve({filter: /^\.\/auth\.jsx$/}, () => ({path: 'isolated-auth', namespace: 'fixture'}));
    builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({loader: 'jsx', resolveDir: join(root, 'frontend/src'), contents: `
      import React,{createContext,useContext,useState} from 'react';
      const Session=createContext(null);
      export function AuthProvider({children}) {
        const [uid,setUid]=useState(sessionStorage.getItem('isolated-account')??'alpha');
        window.switchFixtureAccount=value=>{sessionStorage.setItem('isolated-account',value);setUid(value);};
        return <Session.Provider value={{user:uid?{uid}:null,loading:false,photosConfigured:true}}>{children}</Session.Provider>;
      }
      export const useSession=()=>useContext(Session);
      export function SessionBar(){const {user}=useSession();return <section className="panel session-bar">Isolated test account: {user?.uid||'signed out'} {user&&<button onClick={()=>window.switchFixtureAccount('')}>Sign out</button>}</section>;}
      export async function apiRequest(path,{binary=false,...options}={}){
        const uid=sessionStorage.getItem('isolated-account')??'alpha';
        if(!uid)throw new Error('Sign in to continue.');
        const response=await fetch(path,{...options,headers:{...options.headers,'X-Fixture-Owner':uid,'X-Fixture-Analysis-Mode':window.fixtureAnalysisMode||'success','X-Fixture-Plan-Mode':window.fixturePlanMode||'success'}});
        if(!response.ok){const data=await response.json();throw Object.assign(new Error(data.error.message),{status:response.status,code:data.error.code});}
        if(response.status===204)return null;
        return binary?response.blob():response.json();
      }
    `}));
  }}],
});
const selections = new Map(), projects = new Map(), analyses = new Map();
const historyDb = database(), historyStore = new ProjectStore(readConfig({}), {db: historyDb});
let expireNextPicker = false;
let serial = 0, lastAudio = null, polls = 0, writes = 0;
const samplePhoto = await readFile(join(root, 'frontend/public/images/sample-room.png'));
const responseAnalysis = id => ({id, status: 'completed', photo: {
  furniture: [{id: 'fixture-desk', name: 'Desk', observation: 'Beside the window', sourcePhotoIds: ['fixture-photo'], uncertainty: 'Check its width',
    placement: {x: .65, y: .15, width: .2, depth: .3, angle: 90, outline: [{x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}, {x: .1, y: 1}, {x: 0, y: .9}]}},
    {id: 'fixture-sofa', name: 'Sofa', observation: 'Along the left wall', sourcePhotoIds: ['fixture-photo'], uncertainty: 'Confirm size', placement: {x: .05, y: .4, width: .4, depth: .25, angle: 0}}],
  uncertainties: ['The doorway is partially hidden.'],
}, audio: {transcript: 'Keep the desk and make space by the door.', goals: ['Clear the doorway'], retain: ['Desk'], changes: [], priorities: [], measurements: []}});
const send = (res, status, data) => {res.writeHead(status, {'Content-Type': 'application/json'}); res.end(JSON.stringify(data));};
const missing = res => send(res, 404, {error: {code: 'NOT_FOUND', message: 'Not found.'}});
const readBody = async req => {const parts = []; for await (const part of req) parts.push(part); return Buffer.concat(parts);};
const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const uid = req.headers['x-fixture-owner'];
    if(path === '/login.html') {res.writeHead(200, {'Content-Type':'text/html'}); return res.end('<h1>Sign in</h1>');}
    if (path === '/app.html' || path === '/') {
      res.writeHead(200, {'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self' blob:; style-src 'self' 'unsafe-inline'"});
      return res.end('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Roomwise frontend fixture</title><link rel="stylesheet" href="/assets/bootstrap.min.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/studio.css"></head><body><div id="root"></div><script defer src="/bundle.js"></script></body></html>');
    }
    if (path === '/bundle.js') {res.writeHead(200, {'Content-Type': 'text/javascript'}); return res.end(buildResult.outputFiles[0].contents);}
    if (path === '/styles.css' || path === '/studio.css' || path === '/assets/bootstrap.min.css') {res.writeHead(200, {'Content-Type': 'text/css'}); return res.end(await readFile(join(root, 'frontend/dist', path)));}
    if (path === '/images/sample-room.png') {res.writeHead(200, {'Content-Type': 'image/png'}); return res.end(samplePhoto);}
    if (path === '/api/health') return send(res, 200, {status: 'ok'});
    if (!uid) return missing(res);
    if (path === '/api/photos/connection') return send(res, 200, {connected: true});
    if (path === '/api/photos/sessions' && req.method === 'POST') {
      const id = `selection-${++serial}`; selections.set(id, uid);
      const expiresAt = Date.now() + (expireNextPicker ? -1 : 60_000); expireNextPicker = false;
      return send(res, 201, {id, pickerUri: 'https://example.invalid/picker', pollIntervalMs: 40, expiresAt});
    }
    const photoPath = path.match(/^\/api\/photos\/sessions\/([^/]+)(.*)$/);
    if (photoPath) {
      const [, id, suffix] = photoPath;
      if (selections.get(id) !== uid) return missing(res);
      if (req.method === 'DELETE') {selections.delete(id); res.writeHead(204); return res.end();}
      if (suffix === '/items') return send(res, 200, {items: [{id: 'fixture-photo', filename: 'test-room.png', mimeType: 'image/png'}]});
      if (suffix === '/items/fixture-photo/content') {res.writeHead(200, {'Content-Type': 'image/png'}); return res.end(samplePhoto);}
      return send(res, 200, {mediaItemsSet: true, pollIntervalMs: 40, expiresAt: Date.now() + 60_000});
    }
    if (path === '/api/analyses' && req.method === 'POST') {
      const form = await new Request('http://localhost/api/analyses', {method: 'POST', headers: req.headers, body: await readBody(req)}).formData();
      const metadata = JSON.parse(form.get('metadata')), audio = form.get('audio');
      assert.equal(selections.get(metadata.photoSelection.sessionId), uid, 'analysis must use a still-owned, live selection');
      assert.deepEqual(metadata.photoSelection.itemIds, ['fixture-photo']);
      assert.deepEqual(metadata.photoSelection.views,[{id:'fixture-photo',wall:'right'}]);
      assert.ok(audio.size > 0 && /^audio\/(webm|mp4)/.test(audio.type));
      assert.ok(metadata.audio.durationMs >= 1000);
      const decoded = await validateAudio({buffer: Buffer.from(await audio.arrayBuffer())});
      lastAudio = {bytes: audio.size, mimeType: audio.type, durationMs: metadata.audio.durationMs, serverDurationMs: decoded.durationMs};
      const mode = req.headers['x-fixture-analysis-mode'];
      if (mode === 'unavailable') return send(res, 501, {error: {code: 'NOT_IMPLEMENTED', message: 'Later feature'}});
      const id = `analysis-${++serial}`; analyses.set(id, uid);
      if (mode === 'malformed') return send(res, 200, {analysis: {id, status: 'completed'}});
      return send(res, 202, {analysis: {id, status: 'processing'}});
    }
    if (path.startsWith('/api/analyses/')) {
      const id = path.split('/').at(-1); if (analyses.get(id) !== uid) return missing(res);
      polls++; return send(res, 200, {analysis: responseAnalysis(id)});
    }
    if (path === '/api/plans' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req)), draft = validate(projectSchema, body.project);
      if (body.projectId) assert.equal(projects.get(body.projectId)?.uid, uid);
      else assert.equal(analyses.get(draft.review.analysisId), uid);
      const mode = req.headers['x-fixture-plan-mode'];
      if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 350));
      if (mode === 'unavailable') return send(res, 503, {error: {code: 'PLANNING_NOT_CONFIGURED', message: 'Fixture suggestions unavailable.'}});
      const items = validateSuggestion(draft, draft.items.map((item, i) => ({id: item.id, x: i ? 4 : 1, y: i ? 2 : 1, angle: 0})));
      if (mode === 'invalid') items[0].width = .01;
      const plan = {id: `fixture-plan-${++serial}`, room: draft.room, items, summary: 'A clearer entrance for your room.',
        steps: ['Move the desk, then the sofa.'], tradeoffs: ['Check real walking space.'], unmetGoals: [], goals: draft.review.audio.goals,
        requirements: [{id: 'goals-0', statement: draft.review.audio.goals[0], sourcePaths: ['review.audio.goals[0]']}],
        cautions: ['Verify your furniture measurements.'], changes: items.map(item => ({itemId: item.id, reason: 'Keep the doorway clear.', requirementIds: ['goals-0']})), model: 'fixture-model', createdAt: new Date().toISOString()};
      await historyStore.stagePlan(uid, draft, plan, body.projectId);
      return send(res, 201, {plan});
    }
    if (path === '/api/projects') {
      if (req.method === 'GET') return send(res, 200, {projects: [...projects.values()].filter(value => value.uid === uid).map(({project: {id, name, updatedAt}}) => ({id, name, updatedAt}))});
      const project = {...validate(projectSchema, JSON.parse(await readBody(req))), id: `project-${++serial}`, updatedAt: new Date().toISOString()};
      assert.ok(!project.review || analyses.get(project.review.analysisId) === uid);
      writes++; projects.set(project.id, {uid, project}); return send(res, 201, {project});
    }
    const requirementsPath = path.match(/^\/api\/projects\/([^/]+)\/requirements$/);
    if (req.method === 'POST' && requirementsPath) {
      const id = requirementsPath[1], entry = projects.get(id);
      if (entry?.uid !== uid) return missing(res);
      const project = {...entry.project, requirements: reviewedRequirements(entry.project.review)};
      projects.set(id, {uid, project});
      return send(res, 200, {project});
    }
    const historyPath = path.match(/^\/api\/projects\/([^/]+)\/plans(?:\/([^/]+))?$/);
    if (historyPath) {
      const [, id, versionId] = historyPath, entry = projects.get(id);
      if (entry?.uid !== uid) return missing(res);
      const parentPath = `users/${uid}/projects/${id}`;
      historyDb.rows.set(parentPath, {...historyDb.rows.get(parentPath), ...structuredClone(entry.project)});
      if (entry.project.review) historyDb.rows.set(`${parentPath}/analyses/${entry.project.review.analysisId}`, {id: entry.project.review.analysisId});
      if (req.method === 'POST') {
        const result = await historyStore.savePlanVersion(uid, id, JSON.parse(await readBody(req)));
        writes++;
        if (req.headers['x-fixture-plan-mode'] === 'lost-version-response') {
          const otherTab = {...result.version.project, items: result.version.project.items.map((item, index) => index ? item : {...item, x: item.x + .25})};
          projects.set(id, {uid, project: await historyStore.save(uid, id, otherTab)});
          return send(res, 503, {error: {message: 'The version response was interrupted.'}});
        }
        projects.set(id, {uid, project: result.project}); return send(res, 201, result);
      }
      return send(res, 200, versionId ? {version: await historyStore.getPlanVersion(uid, id, versionId)} : await historyStore.listPlanVersions(uid, id, new URL(req.url, 'http://localhost').searchParams.get('cursor')));
    }
    if (path.startsWith('/api/projects/')) {
      const id = path.split('/').at(-1), entry = projects.get(id);
      if (entry?.uid !== uid) return missing(res);
      if (req.method === 'GET') return send(res, 200, {project: entry.project});
      if (req.method === 'DELETE') {if (historyDb.rows.has(`users/${uid}/projects/${id}`)) await historyStore.remove(uid, id); writes++; projects.delete(id); res.writeHead(204); return res.end();}
      const project = {...validate(projectSchema, JSON.parse(await readBody(req))), id, updatedAt: new Date().toISOString()};
      if (entry.project.requirements && reviewsMatch(entry.project.review, project.review)) project.requirements = entry.project.requirements;
      writes++; projects.set(id, {uid, project}); return send(res, 200, {project});
    }
    return missing(res);
  } catch (error) {
    console.error('Isolated fixture assertion:', error.message);
    send(res, 500, {error: {message: 'Fixture request failed.'}});
  }
});
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const url = await listen(server);
const production = createApp({config: readConfig({})});
const productionServer = http.createServer(production.app), productionUrl = await listen(productionServer);

async function run(engine, browserType, options) {
  selections.clear(); projects.clear(); analyses.clear(); historyDb.rows.clear(); lastAudio = null; polls = 0; writes = 0;
  const browser = await browserType.launch(options);
  let page;
  const pageErrors = [];
  try {
    page = await browser.newPage({viewport: {width: 1280, height: 900}});
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(mp4Only => {
      // Use native MediaRecorder with a generated audio track; no OS mic or prerecorded file.
      window.fixtureMicDenied = true; window.fixtureTracks = [];
      if (mp4Only && globalThis.MediaRecorder) {
        // Exercise the MP4 fallback with WebKit's native encoder.
        const supports = MediaRecorder.isTypeSupported.bind(MediaRecorder);
        MediaRecorder.isTypeSupported = type => type.startsWith('audio/mp4') && supports(type);
      }
      if (navigator.mediaDevices) Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {configurable: true, value: async () => {
        if (window.fixtureMicDenied) throw new DOMException('Fixture denial', 'NotAllowedError');
        const context = new AudioContext(), destination = context.createMediaStreamDestination(), oscillator = context.createOscillator();
        const gain = context.createGain(); gain.gain.value = .08;
        oscillator.connect(gain).connect(destination); oscillator.start(); await context.resume();
        for (const track of destination.stream.getAudioTracks()) {
          const stop = track.stop.bind(track);
          track.stop = () => {stop(); context.close().catch(() => {});};
          window.fixtureTracks.push(track);
        }
        return destination.stream;
      }});
    }, engine === 'webkit');
    const button = name => page.getByRole('button', {name, exact: true});
    async function expand(selector) {
      const details=page.locator(selector).first();
      if (!await details.evaluate(element=>element.open)) await details.locator(':scope > summary').click();
    }
    const reviewDetails=async()=>{
      await expand('.review-disclosure'); await expand('.analysis-review > details');
    };
    const sizeControls=()=>expand('.measurement-panel > details');
    const savedView = () => page.getByRole('link', {name: 'My saved layouts', exact: true}).click();
    const editorView = () => page.getByRole('link', {name: 'Room editor', exact: true}).click();
    const valueEquals = async (locator, expected) => {
      await page.waitForFunction(({element, expected}) => element.value === expected, {element: await locator.elementHandle(), expected});
      assert.equal(await locator.inputValue(), expected);
    };
    const shown = text => page.getByText(text, {exact: false}).filter({visible:true}).first().waitFor();
    const mobileFits = async () => {
      try {await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth, null, {timeout: 5000});}
      catch (error) {console.error('Mobile layout bounds:', await page.evaluate(() => ({viewport: innerWidth, width: document.documentElement.scrollWidth, overflowing: [...document.querySelectorAll('main *')].filter(element => element.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map(element => ({tag: element.tagName, class: element.className, right: element.getBoundingClientRect().right}))}))); throw error;}
    };
    const missingText = async text => assert.equal(await page.getByText(text, {exact: false}).count(), 0, text);
    await page.goto(url + '/app.html?example=1');
    await shown('Example living room'); await savedView();
    assert.equal(await button('Save project').count(),0);
    await page.goto(`${url}/app.html`);
    await button('Choose room photos').waitFor(); await savedView();
    await shown('You haven’t saved any projects yet.');
    assert.equal(await button('Save project').count(),0);
    await button('Start my first room').click();
    assert.equal(await page.locator('.sample-source, #room-canvas-section').count(),0);
    const nativeRecording = await page.evaluate(() => !!(globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder));
    await button('Choose room photos').click(); await page.locator('.brief-photos img').waitFor();
    assert.equal(selections.size, 1);
    assert.ok(await button('Analyze room').isEnabled());
    await savedView(); await button('Start my first room').click(); await shown('Replace this draft?');
    await button('Cancel').click(); await editorView(); await page.locator('.brief-photos img').waitFor();
    await button('← Room photo').click(); await expand('.photo-grid details');
    await page.getByLabel('Wall faced in this photo').selectOption('right');
    await expand('.room-brief-step details'); await expand('.room-brief-step details:has(input[type=checkbox])');
    await page.getByLabel('Review furniture and measurements before building').check();
    const audio = page.locator('audio');
    const memoDir = await mkdtemp(join(tmpdir(), 'roomwise-memo-'));
    try {
      const input = join(memoDir, 'brief.m4a');
      execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','aac',input]);
      await page.getByLabel('Choose a voice memo').setInputFiles(input);
      await shown('Your voice brief is ready');
      assert.ok(await button('Analyze room').isEnabled());
      await button('Remove recording').click();
    } finally {await rm(memoDir,{recursive:true,force:true});}
    if (nativeRecording) {
    await button('Record voice brief').click(); await shown('Microphone access was denied');
    await page.evaluate(() => {window.fixtureMicDenied = false;});
    await button('Record voice brief').click(); await button('Stop recording').waitFor({timeout: 8000}).catch(async error => {console.error(engine, await page.locator('.voice-brief').innerText()); throw error;});
    await page.getByLabel('Recording duration 0:02', {exact: true}).waitFor();
    await button('Stop recording').click(); await shown('Your voice brief is ready');
    await audio.evaluate(async element => {element.muted = true; await element.play(); element.pause();});
    assert.ok(await page.evaluate(() => window.fixtureTracks.every(track => track.readyState === 'ended')));
    expireNextPicker = true; await button('← Room photo').click();
    await button('Choose room photos').click(); await shown('Photo selection timed out'); await button('Keep selected photos').click();
    assert.ok(await button('Analyze room').isEnabled()); assert.equal(await page.locator('.photo-grid img').count(), 1);
    const firstClip = await audio.getAttribute('src');
    assert.ok(await page.evaluate(async url => (await (await fetch(url)).blob()).size > 0, firstClip));
    await button('Remove recording').click(); assert.ok(await button('Analyze room').isEnabled());
    assert.equal(await audio.count(), 0);
    assert.ok(await page.evaluate(async url => {try {await fetch(url); return false;} catch {return true;}}, firstClip));
    await button('Record voice brief').click(); await page.getByLabel('Recording duration 0:02', {exact: true}).waitFor();
    await button('Stop recording').click(); await shown('Your voice brief is ready');
    await page.evaluate(() => {window.fixtureAnalysisMode = 'unavailable';});
    await button('Analyze room').click(); await shown('Photo and voice analysis is not available yet');
    assert.ok(await audio.isVisible()); assert.equal(selections.size, 1);
    await page.evaluate(() => {window.fixtureAnalysisMode = 'malformed';});
    await button('Analyze room').click(); await shown('The server returned incomplete room information');
    await page.evaluate(() => {window.fixtureAnalysisMode = 'success';});
    await button('Analyze room').click(); await shown('Analyzing your photos and voice brief');
    await button('Cancel analysis').click(); assert.equal(polls, 0);
    await button('Analyze room').click(); await page.getByRole('heading',{name:'Review furniture and measurements',exact:true}).waitFor();
    assert.equal(polls, 1);
    } else {
      const seeded = responseAnalysis('fixture-seeded-analysis'); analyses.set(seeded.id, 'alpha');
      await page.evaluate(value => window.seedFixtureAnalysis(value), seeded);
      await page.getByRole('heading',{name:'Review furniture and measurements',exact:true}).waitFor();
    }
    await reviewDetails(); await shown('The doorway is partially hidden.');
    await page.getByLabel('Furniture 1', {exact: true}).fill('Standing desk');
    await page.getByLabel('Furniture 1 width (m)', {exact: true}).fill('1.6');
    await page.getByLabel('Furniture 1 depth (m)', {exact: true}).fill('0.7');
    await page.getByRole('checkbox', {name: 'I measured this furniture.', exact: true}).first().check();
    await page.getByLabel('Room goals', {exact: false}).fill('Keep a clear path to the door');
    await savedView(); await page.getByLabel('Project name').fill('Fixture living room');
    await button('Save project').click(); await shown('Confirm the room dimensions and doorway area'); await editorView();
    assert.equal(writes, 0);
    assert.ok(await button('Build editable layout').isDisabled());
    await page.getByLabel('Confirmed room width (m)', {exact: true}).fill('6');
    await page.getByLabel('Confirmed room depth (m)', {exact: true}).fill('4');
    await page.getByLabel('Door area X (m)', {exact: true}).fill('5.2');
    await page.getByLabel('Door area Y (m)', {exact: true}).fill('3.2');
    await page.getByLabel('Door area width (m)', {exact: true}).fill('0.8');
    await page.getByLabel('Door area depth (m)', {exact: true}).fill('0.8');
    await button('Add window').click();
    await page.getByLabel('I checked the room dimensions.').check();
    await page.getByLabel('I checked the doorway clearance.').check();
    await savedView(); await button('Save project').click(); await shown('Build your editable layout before saving this project.'); await editorView();
    assert.equal(writes, 0, 'a new analyzed draft still needs its first layout build');
    await button('Build editable layout').click(); await shown('Room dimensions and inventory');
    const useEditorPlan = () => page.locator('#room-canvas-section').getByRole('button',{name:'2D floor plan',exact:true}).click();
    assert.equal(await button('2D floor plan').getAttribute('aria-pressed'),'true'); await button('3D view').click();
    await page.getByRole('img',{name:'Interactive 3D room model'}).waitFor();
    assert.equal(await button('3D view').getAttribute('aria-pressed'),'true');
    await useEditorPlan();
    const canvas = page.getByRole('group', {name: 'Editable top-down room plan', exact: true});
    assert.equal(await canvas.locator('[data-item]').count(), 2);
    assert.equal(await page.locator('.sample-source').count(), 0);
    assert.equal(await canvas.getByText('Window · fixed').count(), 0);
    const doorway = canvas.getByLabel('Confirmed doorway clearance').locator('rect');
    assert.equal(await doorway.getAttribute('x'), '560');
    assert.equal(await doorway.getAttribute('y'), '360');
    await reviewDetails(); await sizeControls();
    // Reset must not silently discard a pending doorway measurement edit.
    await page.getByLabel('Door area X (m)', {exact: true}).fill('4.6');
    assert.equal(await page.getByLabel('I checked the doorway clearance.').isChecked(), false);
    await button('Reset layout').click();
    await valueEquals(page.getByLabel('Door area X (m)', {exact: true}), '4.6');
    assert.equal(await page.getByLabel('I checked the doorway clearance.').isChecked(), false);
    // Restore the reviewed doorway so the remainder of the fixture follows
    // the normal saved-project flow.
    await page.getByLabel('Door area X (m)', {exact: true}).fill('5.2');
    await page.getByLabel('I checked the doorway clearance.').check();
    await valueEquals(page.getByLabel('Width (m)', {exact: true}), '1.6');
    await valueEquals(page.getByLabel('Depth (m)', {exact: true}), '0.7');
    const desk = canvas.locator('[data-item="fixture-desk"]');
    const dragTarget = desk.locator('polygon.furniture-footprint');
    assert.equal((await dragTarget.getAttribute('points')).split(' ').length, 5);
    assert.equal(Number(await desk.getAttribute('data-x')), 3.9);
    await button('Move right').click();
    assert.equal(Number(await desk.getAttribute('data-x')), 4);
    await button('Starting estimate').click();
    assert.equal(Number(await page.locator('[data-item="fixture-desk"]').getAttribute('data-x')), 3.9);
    assert.ok(await button('Rotate 90°').isDisabled());
    await button('Your layout').click(); await button('Rotate 90°').click();
    await page.getByLabel('Width (m)', {exact: true}).fill('1.8');
    assert.equal(Math.max(...(await dragTarget.getAttribute('points')).split(' ').map(point => Number(point.split(',')[0]))), 180);
    assert.ok(await button('Suggest a new layout').isDisabled());
    // Real pointer dragging stays within room bounds and leaves the baseline intact.
    await desk.scrollIntoViewIfNeeded();
    await dragTarget.hover();
    const box = await dragTarget.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2 + 30, {steps: 4}); await page.mouse.up();
    await page.waitForFunction(() => Number(document.querySelector('[data-item="fixture-desk"]').dataset.x) !== 4);
    assert.notEqual(Number(await desk.getAttribute('data-x')), 4);
    const editedX = await desk.getAttribute('data-x');
    await reviewDetails(); await page.getByLabel('Furniture 1', {exact: true}).fill('Updated desk');
    await shown('Your review has changed.');
    assert.equal(await desk.getAttribute('data-x'), editedX);
    await savedView(); await button('Save project').click(); await shown('The review has changed. Update your editable layout'); await editorView();
    page.once('dialog', dialog => dialog.dismiss()); await button('Update editable layout').click();
    assert.equal(await desk.getAttribute('data-x'), editedX);
    page.once('dialog', dialog => dialog.accept()); await button('Update editable layout').click();
    assert.equal(Number(await desk.getAttribute('data-x')), 3.9);
    await expand('.measurement-panel > details:last-child'); await page.getByLabel('Room width (m)', {exact: true}).fill('7');
    await reviewDetails(); await valueEquals(page.getByLabel('Confirmed room width (m)', {exact: true}), '7');
    assert.equal(await page.getByLabel('I checked the room dimensions.').isChecked(), false);
    assert.ok(await button('Update editable layout').isDisabled());
    await button('Reset layout').click();
    await valueEquals(page.getByLabel('Room width (m)', {exact: true}), '6');
    await valueEquals(page.getByLabel('Confirmed room width (m)', {exact: true}), '6');
    assert.equal(await page.getByLabel('I checked the room dimensions.').isChecked(), true);
    assert.equal(await page.getByLabel('Room goals', {exact: false}).inputValue(), 'Keep a clear path to the door');
    await page.locator('#room-canvas-section').screenshot({path: join(output, `${engine}-photo-layout-fixture.png`)});
    await savedView();

    const goals = page.getByRole('textbox', {name: 'Room goals (one per line)', exact: true});
    const correctedGoals = Array.from({length: 30}, (_, index) => index < 3 ? 'x'.repeat(1000) : `Goal ${index + 1}`);
    let saveRequests = 0;
    page.on('request', request => {
      if (request.url() === `${url}/api/projects` && request.method() === 'POST') saveRequests++;
    });

    for (const [input, message] of [
      [[...correctedGoals, 'One more goal'].join('\n'), 'Room goals can have at most 30 lines.'],
      ['x'.repeat(1001), 'Room goals can have at most 1,000 characters per line.'],
    ]) {
      await editorView(); await reviewDetails(); await goals.fill(input);
      await page.locator('.analysis-review').getByText(message, {exact: true}).first().waitFor();
      assert.equal(await goals.getAttribute('aria-invalid'), 'true');
      assert.equal(await goals.evaluate(field => document.getElementById(field.getAttribute('aria-describedby'))?.textContent), message);
      await savedView(); await button('Save project').click();
      await page.getByRole('alert').getByText(message, {exact: true}).waitFor();
      assert.equal(saveRequests, 0, 'invalid voice edits must not send a project save request');
    }
    await editorView(); await reviewDetails(); await goals.fill(correctedGoals.join('\n'));
    assert.equal(await goals.getAttribute('aria-invalid'), null);
    await page.getByLabel('Room name', {exact:true}).fill('Fixture living room');
    await button('Save room').click(); await shown('Saved room · Fixture living room');
    assert.equal(new URL(page.url()).hash,'#editor');
    await savedView(); await shown('Saved Fixture living room.');
    assert.equal(saveRequests, 1);
    assert.equal(projects.size, 1);
    const first = [...projects.values()][0].project;
    assert.equal(first.review.inventory[0].name, 'Updated desk');
    assert.deepEqual(first.review.audio.goals, correctedGoals);
    await button('Generate requirements').click();
    await shown('Requirements generated and saved.');
    await shown('Room requirements');
    await shown('review.audio.goals[0]');

    assert.equal(first.review.geometry.windows[0].wall,'top');
    assert.equal(first.items.length, 2); assert.equal(first.layout.source, 'photo-estimate');
    assert.equal(first.layout.startingItems[0].x, 3.9);
    assert.deepEqual(first.layout.door, {x: 5.2, y: 3.2, width: .8, depth: .8});
    await editorView(); await button('Change room photos').click(); const [previousSelection] = selections.keys();
    await button('Choose room photos').click(); await page.locator('.brief-photos img').waitFor();
    assert.equal(selections.size, 1); assert.ok(!selections.has(previousSelection));
    await button('← Room photo').click(); await button('Disconnect Photos').click(); await shown('Photos disconnected from Roomwise.'); assert.equal(selections.size, 0);
    await editorView();
    await button('Return to current layout').click(); await page.getByRole('link', {name: 'Versions and print', exact: true}).click();
    assert.equal(await page.getByRole('link', {name: 'My saved layouts', exact: true}).count(), 1);
    assert.equal(await page.getByRole('link', {name: 'Plan history', exact: true}).count(), 0);
    assert.equal(await page.getByText('SAVED IN THIS TAB', {exact: true}).count(), 0);
    await shown('Plan versions — Fixture living room');
    await editorView();
    await page.setViewportSize({width: 390, height: 844});
    await mobileFits();
    await reviewDetails(); await page.locator('.analysis-review').screenshot({path: join(output, `${engine}-review-fixture.png`)});
    await page.reload(); await savedView(); await button('Open Fixture living room').click(); await shown('Editing Fixture living room.');
    await useEditorPlan();
    await reviewDetails(); await valueEquals(page.getByLabel('Furniture 1', {exact: true}), 'Updated desk');
    assert.equal(await page.locator('[data-item]').count(), 2);
    assert.equal(await page.locator('.sample-source').count(), 0);
    await savedView(); await page.getByLabel('Project name').fill('Renamed room');
    await editorView(); await button('Move right').click();
    await page.route('**/api/projects/'+first.id, route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Save temporarily unavailable.'}})}),{times:1});
    await button('Save changes').click(); await shown('Save temporarily unavailable.');
    await shown('Unsaved layout changes');
    await button('Save changes').click(); await shown('Saved room · Renamed room');
    assert.equal(new URL(page.url()).hash,'#editor');
    assert.ok(await button('Save changes').isDisabled());
    assert.equal(projects.size, 1); assert.equal([...projects.values()][0].project.name, 'Renamed room');
    assert.notEqual([...projects.values()][0].project.items.find(i => i.id === 'fixture-desk').x, first.items.find(i => i.id === 'fixture-desk').x);
    const panel = page.locator('.measurement-panel');
    await sizeControls(); await expand('.measurement-panel details details');
    await panel.getByLabel('Left wall (m)').fill('1.24');
    await panel.getByLabel('Top wall (m)').fill('0.35');
    await panel.getByLabel('I measured both wall distances.').check();
    await panel.getByLabel('Keep this piece fixed in every layout.').check();
    await panel.getByRole('button',{name:'Set starting position'}).click();
    assert.ok(await button('Rotate 90°').isDisabled());
    await desk.focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await desk.getAttribute('data-x'),'1.24');
    if (!await panel.getByLabel('Left wall (m)').isVisible()) {await sizeControls(); await expand('.measurement-panel details details');}
    await mobileFits();
    await panel.screenshot({path:join(output,engine+'-fixed-editor.png')});
    await savedView(); await button('Save plan version').click(); await shown('Saved plan version 1.');
    await button('View plan version 1').click();
    const detail = page.getByRole('article',{name:'Saved plan version 1'});
    await detail.getByRole('img',{name:'Interactive 3D room model'}).waitFor();
    assert.equal(await detail.getByRole('button',{name:'3D view'}).getAttribute('aria-pressed'),'true');
    await detail.getByText('Recorded starting positions').waitFor();
    assert.match(await detail.innerText(),/left 1.24 m, top 0.35 m/);
    assert.equal(await page.locator('.moving-print [data-item="fixture-desk"]').getAttribute('data-y'),'0.35');
    await detail.screenshot({path:join(output,engine+'-fixed-version.png')});
    await page.emulateMedia({media:'print'});
    await page.locator('.moving-print').screenshot({path:join(output,engine+'-fixed-print.png')});
    await page.emulateMedia({media:'screen'});
    await button('Open this version in editor').click(); await button('Open saved version').click();
    await shown('Opened plan version 1.'); await useEditorPlan();
    assert.equal(await desk.getAttribute('data-x'),'1.24');
    assert.ok(await button('Move right').isDisabled());
    await page.evaluate(() => {window.fixtureMicDenied = false;});
    if (nativeRecording) {await button('Change room photos').click(); await button('Choose room photos').click(); await page.locator('.brief-photos img').waitFor(); await expand('.room-brief-step details'); await button('Record voice brief').click(); await button('Stop recording').waitFor({timeout: 8000});}
    await button('Sign out').click(); await page.waitForURL('**/login.html');
    await missingText('Review furniture and measurements'); assert.equal(await audio.count(), 0);
    await page.evaluate(() => sessionStorage.setItem('isolated-account','beta')); await page.goto(url+'/app.html#saved'); await savedView(); await shown('You haven’t saved any projects yet.');
    assert.equal(await button('Open Renamed room').count(), 0);
    await page.evaluate(() => window.switchFixtureAccount('alpha')); await savedView(); await button('Delete Renamed room').click();
    await button('Cancel').click(); assert.equal(projects.size, 1);
    await button('Delete Renamed room').click(); await button('Delete project permanently').click();
    await shown('Deleted Renamed room.'); assert.equal(projects.size, 0);
    // Projects saved before photo-layout metadata existed must keep their actual
    // arrangement through rename, editing, reload and version-history navigation.
    await page.setViewportSize({width: 1280, height: 900});
    const oldAnalysis = responseAnalysis('legacy-analysis');
    const legacyProject = {id: 'legacy-project', name: 'Existing room', room: {width: 7, depth: 5},
      items: [{id: 'fixture-desk', name: 'My desk', x: 1.23, y: 2.1, width: 1.6, depth: .7, angle: 90, color: '#7b9277'},
        {id: 'fixture-sofa', name: 'My sofa', x: 3.5, y: 1.5, width: 2, depth: .9, angle: 0, color: '#cfac89'}],
      review: {analysisId: oldAnalysis.id, inventory: oldAnalysis.photo.furniture.map(({placement, ...item}) => item), audio: oldAnalysis.audio,
        geometry: {width: 7, depth: 5, confirmed: true, door: {x: 0, y: 0, width: .9, depth: .9, confirmed: true}}},
      updatedAt: new Date().toISOString()};
    projects.set(legacyProject.id, {uid: 'alpha', project: structuredClone(legacyProject)});
    await page.reload(); await savedView(); await button('Open Existing room').click(); await shown('Editing Existing room.');
    const saveExisting = async () => {
      await savedView(); await button('Update project').click();
      await page.waitForFunction(() => {
        const section = document.querySelector('.project-history');
        return section.querySelector('[role="alert"]') || section.textContent.includes('Saved Legacy renamed room.');
      });
      assert.equal(await page.locator('.project-history [role="alert"]').count(), 0, 'an existing project must save without rebuilding');
      await shown('Saved Legacy renamed room.');
      await editorView(); return projects.get('legacy-project').project;
    };
    await savedView(); await page.getByLabel('Project name').fill('Legacy renamed room');
    let legacySaved = await saveExisting();
    assert.deepEqual(legacySaved.items, legacyProject.items); assert.deepEqual(legacySaved.room, legacyProject.room);
    assert.equal(Object.hasOwn(legacySaved, 'layout'), false);
    await button('Move right').click(); await button('Rotate 90°').click();
    await sizeControls(); await page.getByLabel('Width (m)', {exact: true}).fill('1.75');
    legacySaved = await saveExisting();
    const legacyEdits = [{...legacyProject.items[0], x: 1.33, width: 1.75, angle: 180}, legacyProject.items[1]];
    assert.deepEqual(legacySaved.items, legacyEdits); assert.equal(Object.hasOwn(legacySaved, 'layout'), false);
    await page.reload(); await savedView(); await button('Open Legacy renamed room').click(); await shown('Editing Legacy renamed room.'); await useEditorPlan();
    await valueEquals(page.getByLabel('Width (m)', {exact: true}), '1.75');
    assert.equal(Number(await page.locator('[data-item="fixture-desk"]').getAttribute('data-x')), 1.33);
    await savedView(); await shown('Plan versions — Legacy renamed room');
    await editorView(); assert.deepEqual((await saveExisting()).items, legacyEdits);
    await reviewDetails(); assert.ok(await button('Rebuild starting layout').isDisabled(), 'legacy sizes do not become confirmed measurements automatically');
    for (const [index, item] of legacyEdits.entries()) {
      await page.getByLabel(`Furniture ${index + 1} width (m)`, {exact: true}).fill(String(item.width));
      await page.getByLabel(`Furniture ${index + 1} depth (m)`, {exact: true}).fill(String(item.depth));
      await page.getByRole('checkbox', {name: 'I measured this furniture.', exact: true}).nth(index).check();
    }
    page.once('dialog', dialog => dialog.dismiss()); await button('Rebuild starting layout').click();
    assert.deepEqual((await saveExisting()).items, legacyEdits);
    assert.equal(Object.hasOwn(projects.get('legacy-project').project, 'layout'), false);
    page.once('dialog', dialog => dialog.accept()); await button('Rebuild starting layout').click();
    await shown('Room dimensions and inventory');
    legacySaved = await saveExisting();
    assert.equal(legacySaved.layout.source, 'photo-estimate');
    assert.deepEqual(legacySaved.layout.startingItems, legacySaved.items);
    // Suggestions are previews until applied; cancel, stale data, invalid output
    // and account changes must never replace or implicitly save the current room.
    const beforeSuggestion = structuredClone(legacySaved.items), beforeSuggestionWrites = writes;
    const editablePlan = page.getByRole('group', {name: 'Editable top-down room plan', exact: true});
    const canvasPositions = async () => {await editablePlan.waitFor(); return editablePlan.locator('[data-item]').evaluateAll(elements => elements.map(element => ({id: element.dataset.item, x: Number(element.dataset.x), y: Number(element.dataset.y)})));};
    const beforePositions = await canvasPositions();
    await button('Suggest a new layout').click(); await shown('A clearer entrance for your room.');
    assert.deepEqual(await canvasPositions(), beforePositions); assert.equal(writes, beforeSuggestionWrites);
    assert.equal(await page.getByRole('group', {name: 'Suggested top-down room plan', exact: true}).count(), 1);
    assert.equal(await page.locator('.recommendation-panel .placement-reasons').locator('details.notes-evidence').count(), 2);
    await page.locator('.recommendation-panel .placement-reasons').locator('.notes-position').first().getByText('1.00 m', {exact:true}).first().waitFor();
    const notes = page.locator('.recommendation-panel .layout-notes');
    await notes.locator('.notes-evidence summary').first().click();
    assert.ok(await notes.locator('.notes-evidence[open] li').first().isVisible());
    await notes.locator('.notes-evidence summary').first().click();
    await notes.screenshot({path:join(output,engine+'-layout-notes-desktop.png')});
    await page.locator('.recommendation-comparison').screenshot({path: join(output, engine+'-desktop-comparison.png')});
    await page.setViewportSize({width: 390, height: 844});
    await mobileFits();
    await notes.getByRole('button',{name:'Moving guide'}).click();
    assert.ok(await notes.getByRole('heading',{name:'Moving checklist'}).isVisible());
    assert.equal(await notes.getByRole('heading',{name:'Furniture placements'}).isVisible(),false);
    await notes.screenshot({path:join(output,engine+'-layout-notes-phone.png')});
    await page.locator('.recommendation-panel').screenshot({path: join(output, `${engine}-suggestion-fixture.png`)});
    await page.setViewportSize({width: 1280, height: 900});
    await button('Keep current layout').click(); assert.deepEqual(await canvasPositions(), beforePositions);
    await button('Suggest a new layout').click(); await shown('A clearer entrance for your room.');
    await button('Apply suggested layout').click(); await shown('Suggestion applied. You can keep editing');
    await page.waitForFunction(() => Number(document.querySelector('[aria-label="Editable top-down room plan"] [data-item="fixture-desk"]').dataset.x) === 1);
    assert.equal(writes, beforeSuggestionWrites);
    await saveExisting();
    assert.equal(projects.get('legacy-project').project.items[0].x, 1);
    assert.deepEqual(projects.get('legacy-project').project.layout.startingItems, legacySaved.layout.startingItems);
    await button('Undo applied suggestion').click(); assert.deepEqual(await canvasPositions(), beforePositions);
    await saveExisting(); assert.deepEqual(projects.get('legacy-project').project.items, beforeSuggestion);
    await button('Suggest a new layout').click(); await shown('A clearer entrance for your room.');
    await button('Move right').click(); await shown('Your room or goals changed.');
    assert.ok(await button('Apply suggested layout').isDisabled());
    await button('Keep current layout').click();
    const editedPositions = await canvasPositions();
    await page.evaluate(() => {window.fixturePlanMode = 'slow';});
    await button('Suggest a new layout').click(); await shown('Generating and checking the layout');
    await button('Cancel suggestion').click(); await new Promise(resolve => setTimeout(resolve, 400));
    assert.deepEqual(await canvasPositions(), editedPositions);
    assert.equal(await page.getByRole('group', {name: 'Suggested top-down room plan', exact: true}).count(), 0);
    await page.evaluate(() => {window.fixturePlanMode = 'unavailable';});
    await button('Suggest a new layout').click(); await shown('Fixture suggestions unavailable.');
    assert.deepEqual(await canvasPositions(), editedPositions);
    await page.evaluate(() => {window.fixturePlanMode = 'invalid';});
    await button('Suggest a new layout').click(); await shown('The server returned an unreliable layout suggestion.');
    assert.deepEqual(await canvasPositions(), editedPositions);
    await page.evaluate(() => {window.fixturePlanMode = 'slow';});
    await button('Suggest a new layout').click(); await shown('Generating and checking the layout');
    await page.evaluate(() => window.switchFixtureAccount('beta')); await savedView(); await shown('You haven’t saved any projects yet.');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(await page.getByRole('group', {name: 'Suggested top-down room plan', exact: true}).count(), 0);
    await page.evaluate(() => window.switchFixtureAccount('alpha'));
    await savedView(); await button('Open Legacy renamed room').click(); await shown('Editing Legacy renamed room.');
    // Persist and inspect real ProjectStore versions through the history UI.
    await page.evaluate(() => {window.fixturePlanMode = 'success';});
    await button('Suggest a new layout').click(); await shown('A clearer entrance for your room.');
    await button('Apply suggested layout').click();
    await savedView();
    await shown('No plan versions saved yet.');
    await page.getByLabel('Version label (optional)').fill('Clear entrance');
    await page.evaluate(() => {window.fixturePlanMode = 'lost-version-response';});
    await button('Save plan version').click(); await shown('The version response was interrupted.');
    await page.evaluate(() => {window.fixturePlanMode = 'success';});
    await button('Save plan version').click(); await shown('The current project changed in another session.');
    await shown('There are unsaved changes in this room.');
    await button('Update project').click(); await shown('Saved Legacy renamed room.');

    await shown('Layout notes');
    const versionOne = await historyStore.getPlanVersion('alpha', 'legacy-project', (await historyStore.listPlanVersions('alpha', 'legacy-project')).plans[0].id);
    assert.equal(versionOne.source, 'suggestion'); assert.equal(versionOne.editedSinceSuggestion, false);
    assert.equal(versionOne.recommendation.requirements[0].statement, legacySaved.review.audio.goals[0]);
    await page.locator('.plan-version-detail .placement-reasons').locator('.notes-position').first().getByText('1.00 m', {exact:true}).first().waitFor();
    await page.getByRole('link', {name: 'Room editor', exact: true}).click();
    await button('Move right').click();
    await useEditorPlan();
    await sizeControls(); await button('Edit outline').click();
    await button('Trace new outline').click();
    assert.equal(await button('Apply outline').isDisabled(),true);
    const board = page.locator('.outline-board');
    await board.scrollIntoViewIfNeeded();
    const trace = [[0,0],[1,0],[1,.45],[.55,.45],[.55,1],[0,1]];
    for (const [x,y] of trace) {
      const point = await board.locator('rect').boundingBox();
      await page.mouse.click(point.x+x*point.width,point.y+y*point.height);
    }
    await button('Apply outline').click();
    const editedPolygon = page.locator('#room-canvas-section [data-item="fixture-desk"] polygon');
    let tracedPoints = await editedPolygon.getAttribute('points');
    assert.equal(tracedPoints.split(' ').length,trace.length);
    await button('3D view').click();
    await page.getByLabel('Interactive 3D room model').waitFor();
    await page.getByLabel('Furniture style').selectOption('desk');
    await page.getByLabel('Measured height (m)').fill('0.83');
    await page.getByLabel('Measured height (m)').press('Enter');
    await button('Orbit left').click();
    const deskPoint = await furniturePoint(page,'fixture-desk');
    const before3D = await page.locator('.position-readout').innerText();
    await page.mouse.move(deskPoint.x,deskPoint.y);
    await page.mouse.down();
    await page.mouse.move(deskPoint.x+35,deskPoint.y-15,{steps:6});
    await page.mouse.up();
    const after3D = await page.locator('.position-readout').innerText();
    assert.notEqual(after3D,before3D,'dragging the desk in the rotated 3D view must edit its position');
    await button('Reset view').click();
    await button('2D floor plan').click();
    assert.equal(await editedPolygon.getAttribute('points'),tracedPoints);
    await page.getByLabel('Rotation (degrees clockwise)').fill('37');
    await page.getByLabel('Rotation (degrees clockwise)').press('Enter');
    const rotatedPoints=await editedPolygon.getAttribute('points');
    assert.notEqual(rotatedPoints,tracedPoints);
    tracedPoints=rotatedPoints;
    const secondPositions = await canvasPositions();
    const draggedDesk = secondPositions.find(entry=>entry.id==='fixture-desk');
    assert.equal(await page.locator('.position-readout').innerText(),`Position: X ${draggedDesk.x.toFixed(2)} m · Y ${draggedDesk.y.toFixed(2)} m`);
    await savedView();
    await button('Save plan version').click(); await shown('Saved plan version 2.');
    await shown('This layout was edited after the suggestion.');
    await button('3D view').click();
    await page.getByLabel('Interactive 3D room model').waitFor();
    await page.getByLabel('Furniture in 3D').selectOption('fixture-desk');
    await shown('0.83 m entered height');
    assert.equal(await page.getByLabel('Measured height (m)').count(),0);
    await button('2D floor plan').click();
    assert.equal(await page.locator('.plan-version-detail svg [tabindex="0"]').count(),0, 'viewing a saved snapshot should not add inactive controls to the tab order');
    await page.emulateMedia({media:'print'});
    assert.ok(await page.locator('.moving-print').isVisible());
    for (const root of ['.moving-print','.plan-version-detail']) {
      assert.equal(await page.locator(root+' [data-item="fixture-desk"] polygon').getAttribute('points'),tracedPoints);
    }
    assert.equal(Number(await page.locator('.moving-print [data-item="fixture-desk"]').getAttribute('data-x')), secondPositions[0].x);
    assert.ok((await page.locator('.moving-print').innerText()).includes('X '+secondPositions[0].x.toFixed(2)+' m'));
    assert.ok(await page.locator('.moving-print').innerText().then(text=>text.includes('Version 2')));
    if(engine==='chrome') await page.pdf({path:join(output,'moving-plan.pdf'),format:'A4',printBackground:true});
    await page.emulateMedia({media:'screen'});
    await page.getByRole('button', {name: 'View plan version 1', exact: true}).click();
    await page.getByRole('article', {name: 'Saved plan version 1', exact: true}).waitFor();
    const writesBeforeOpen = writes;
    await button('Open this version in editor').click();
    await button('Keep editing current layout').click();
    await page.getByRole('link', {name: 'Room editor', exact: true}).click();
    assert.deepEqual(await canvasPositions(), secondPositions);
    await savedView();
    await page.getByRole('button', {name: 'View plan version 1', exact: true}).click();
    await page.getByRole('article', {name: 'Saved plan version 1', exact: true}).waitFor();
    await button('Open this version in editor').click(); await button('Open saved version').click();
    await shown('Opened plan version 1.'); await useEditorPlan();
    assert.equal(writes, writesBeforeOpen, 'opening a version must not write to the project');
    assert.equal(projects.get('legacy-project').project.items[0].x, draggedDesk.x);
    assert.equal((await canvasPositions())[0].x, versionOne.project.items[0].x);
    await savedView();
    await button('Save plan version').click(); await shown('Saved plan version 3.');
    assert.deepEqual(await historyStore.getPlanVersion('alpha', 'legacy-project', versionOne.id), versionOne);
    await page.setViewportSize({width: 390, height: 844});
    await mobileFits();
    await page.locator('.plan-history').screenshot({path: join(output, `${engine}-plan-history-fixture.png`)});
    await page.setViewportSize({width: 1280, height: 900});
    // Pagination uses the actual store's sequence/cursor behavior.
    for (let i = 4; i <= 22; i++) {
      const current = projects.get('legacy-project').project;
      const {id, updatedAt, createdAt, planVersionCount, latestPlanId, ...body} = current;
      await historyStore.savePlanVersion('alpha', 'legacy-project', {requestId: `seed-version-${i}`, label: '', project: body});
    }
    // Keep the fixture project's parent metadata consistent with direct fixture seeds.
    projects.set('legacy-project', {uid: 'alpha', project: await historyStore.get('alpha', 'legacy-project')});
    await button('Refresh plan history').click();
    await page.getByRole('button', {name: 'View plan version 22', exact: true}).waitFor();
    assert.equal(await page.getByRole('button', {name: 'View plan version 1', exact: true}).count(), 0);
    await button('Load older versions').click();
    await page.getByRole('button', {name: 'View plan version 1', exact: true}).waitFor();
    await page.reload(); await shown('Save a project or open one');
    await button('History for Legacy renamed room').click(); await shown('Plan versions — Legacy renamed room');
    assert.equal(await page.getByRole('group', {name: 'Editable top-down room plan', exact: true}).count(), 0);
    await savedView();
    await page.getByRole('button', {name: 'View plan version 3', exact: true}).waitFor();
    await page.evaluate(() => window.switchFixtureAccount('beta')); await shown('Save a project or open one');
    assert.equal(await page.getByRole('button', {name: 'View plan version 3', exact: true}).count(), 0);
    await page.evaluate(() => window.switchFixtureAccount('alpha'));
    await savedView(); await button('Open Legacy renamed room').click(); await shown('Editing Legacy renamed room.');
    await savedView(); await button('New project').click(); await shown('Started a new room draft.');
    await page.evaluate(value => window.seedFixtureAnalysis(value), responseAnalysis('fresh-after-legacy'));
    await savedView(); await page.getByLabel('Project name').fill('Fresh draft'); await editorView();
    await reviewDetails(); await page.getByLabel('Confirmed room width (m)',{exact:true}).fill('6'); await page.getByLabel('Confirmed room depth (m)',{exact:true}).fill('4');
    await page.getByLabel('I checked the room dimensions.').check();
    await page.getByLabel('I checked the doorway clearance.').check();
    const beforeFreshSave = writes;
    await savedView(); await button('Save project').click(); await shown('Build your editable layout before saving this project.'); await editorView();
    assert.equal(writes, beforeFreshSave, 'the legacy exception must clear when starting a new project');
    const response = await page.goto(`${productionUrl}/app.html?example=1`); await shown('Example living room');
    assert.match(response.headers()['content-security-policy'], /media-src 'self' blob:/);
    await button('Move table away from door').click(); await savedView();
    await shown('Sign in to save projects and browse their plan versions.');
    assert.equal(await page.getByRole('link', {name: 'Plan history', exact: true}).count(), 0);
    assert.equal(await button('Record voice brief').count(), 0);
    assert.equal(await page.locator('.project-history').count(), 0);
    assert.deepEqual(pageErrors, []);
    return {engine, version: browser.version(), nativeRecording, skipped: nativeRecording ? [] : ['Native MediaRecorder is unavailable in this engine; only review/editor/project flow is exercised'], syntheticAudio: lastAudio, checks: [...(nativeRecording?['permission denial/retry','native recording, playback and removal with server validation','501 and malformed responses','cancel and poll']:[]), 'photo inventory to canvas', 'non-square room scaling and confirmed sizes', 'user-positioned doorway', 'drag/resize/rotate and starting comparison', 'stale review and explicit rebuild confirmation', 'voice field validation', 'single saved-layout destination with project-linked version history', 'create/reload/open/update/delete', 'legacy project rename/edit/reload without rebuilding and explicit conversion', 'fresh-draft build requirement after legacy reset', 'suggestion preview/apply/undo/save, stale protection, invalid response, cancel, account cleanup and mobile comparison', 'Picker session replacement/disconnect', 'account switch and microphone cleanup', 'mobile width', 'immutable version save, explanations, edit notice, cancel/open, reload, account isolation and mobile history', 'production example editor and audio policy'], pageErrors};
  } catch (error) {
    console.error('Fixture page errors:', JSON.stringify(pageErrors));
    if (page) await page.screenshot({path: join(output, `${engine}-failure.png`), fullPage: true}).catch(() => {});
    throw error;
  } finally {await browser.close();}
}
try {
  const results = [];
  for (const [engine, type, options] of [['chrome', chromium, {channel: 'chrome'}], ['webkit', webkit, {}]]) {
    if (process.env.ROOMWISE_TEST_ENGINE && process.env.ROOMWISE_TEST_ENGINE !== engine) continue;
    const result = await run(engine, type, options); results.push(result); console.log(JSON.stringify(result));
  }
  await writeFile(join(output, 'browser-fixtures.json'), JSON.stringify({scope: 'Isolated frontend fixture API; native browser encoders receive synthetic audio. Signed-out editor checked against real Express. No live Gemini, Firestore, or physical microphone.', results}, null, 2));
} finally {
  production.close(); productionServer.close(); server.close();
}
