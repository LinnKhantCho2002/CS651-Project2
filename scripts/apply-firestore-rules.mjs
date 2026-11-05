// Explicit manual setup for this repository's backend-only Firestore database.
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
const project = 'projects/roomwise-cs651-lcho';
const token = execFileSync('gcloud', ['auth', 'print-access-token', '--account=lcho@horizon.csueastbay.edu'], {encoding: 'utf8'}).trim();
async function call(path, method = 'GET', body) {
  const response = await fetch(`https://firebaserules.googleapis.com/v1/${project}/${path}`, {method, headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': 'roomwise-cs651-lcho'}, body: body ? JSON.stringify(body) : undefined});
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firebase Rules setup failed: HTTP ${response.status}`);
  return response.json();
}
const current = await call('releases/cloud.firestore');
if (current && !process.argv.includes('--replace-reviewed-release')) throw new Error('Existing rules release found. Review it before replacing; no change was made.');
const ruleset = await call('rulesets', 'POST', {source: {files: [{name: 'firestore.rules', content: await readFile('firestore.rules', 'utf8')}]}});
const release = await call(current ? 'releases/cloud.firestore' : 'releases', current ? 'PATCH' : 'POST', current ? {release: {name: `${project}/releases/cloud.firestore`, rulesetName: ruleset.name}} : {name: `${project}/releases/cloud.firestore`, rulesetName: ruleset.name});
console.log(JSON.stringify({name: release.name, rulesetName: release.rulesetName, updateTime: release.updateTime}));
