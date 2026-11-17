import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
import {requirementsSchema, validate} from '../schemas.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');
const script = resolve(root, 'agents/requirements_agent/cli.py');

// The Python runner is deliberately isolated behind this small interface. The
// saved project is its input, so a live invocation uses the same reviewed data
// as the Firestore-backed project instead of a fixture or browser draft.
export class RequirementsAgent {
  constructor({python = process.env.REQUIREMENTS_AGENT_PYTHON || 'python3', timeoutMs = 15000} = {}) {
    this.python = python; this.timeoutMs = timeoutMs;
  }
  run(project) {
    return new Promise((resolveResult, reject) => {
      const child = spawn(this.python, [script, '-'], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']});
      let stdout = '', stderr = '', settled = false;
      const timer = setTimeout(() => {child.kill('SIGTERM'); finish(new Error('Requirements agent timed out.'));}, this.timeoutMs);
      const finish = (error, value) => {if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolveResult(value);};
      child.stdout.on('data', chunk => {stdout += chunk;});
      child.stderr.on('data', chunk => {stderr += chunk;});
      child.on('error', error => finish(error));
      child.on('close', code => {
        if (code !== 0) return finish(new Error(stderr.trim() || `Requirements agent exited with code ${code}.`));
        try {finish(null, JSON.parse(stdout));} catch (error) {finish(error);}
      });
      child.stdin.end(JSON.stringify(project));
    }).then(result => validate(requirementsSchema, result)).catch(error => {
      error.code ||= 'REQUIREMENTS_AGENT_FAILED'; throw error;
    });
  }
}
