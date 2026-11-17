import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {validateAudio} from '../src/services/media.js';

const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);

test('audio reader uses an explicit server executable path and keeps bytes on the restricted stdin pipe', async () => {
  let received;
  const probe = (path, args, options, callback) => {
    const stdin = new PassThrough(), parts = [];
    stdin.on('data', part => parts.push(part));
    stdin.on('finish', () => {
      received = {path, args, options, bytes: Buffer.concat(parts)};
      callback(null, JSON.stringify({streams: [{codec_type: 'audio', codec_name: 'opus'}], packets: [{pts_time: '0', duration_time: '1.5'}]}));
    });
    return {stdin};
  };
  const result = await validateAudio({buffer: bytes}, {probe, probePath: 'C:/tools/ffmpeg/bin/ffprobe.exe'});
  assert.equal(result.durationMs, 1500);
  assert.equal(received.path, 'C:/tools/ffmpeg/bin/ffprobe.exe');
  assert.deepEqual(received.bytes, bytes);
  assert.equal(received.args[received.args.indexOf('-protocol_whitelist') + 1], 'pipe');
  assert.equal(received.args[received.args.indexOf('-i') + 1], 'pipe:0');
  assert.equal(received.options.windowsHide, true);
  assert.equal(received.options.timeout, 5000);
});

test('an unavailable executable is a server failure, while invalid audio remains a rejected upload', async () => {
  for (const code of ['ENOENT', 'EACCES', 'EPERM', 1]) {
    const probe = (_path, _args, _options, callback) => {
      const stdin = new PassThrough(); stdin.resume();
      stdin.on('finish', () => callback(Object.assign(new Error('private process details'), {code})));
      return {stdin};
    };
    await assert.rejects(validateAudio({buffer: bytes}, {probe}), error => {
      assert.equal(error.status, code === 1 ? 415 : 503);
      assert.equal(error.code, code === 1 ? 'INVALID_AUDIO' : 'AUDIO_PROCESSOR_UNAVAILABLE');
      assert.equal(error.message.includes('private process details'), false);
      return true;
    });
  }
});
