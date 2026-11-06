import {spawn} from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import {ApiError} from '../errors.js';

// Decode untrusted browser containers locally. No URLs, playlists or external inputs.
// Raw PCM size gives actual duration even when WebM lacks duration metadata.
export async function normalizeAudio(bytes, {signal} = {}) {
  const pcm = await new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin',
      '-protocol_whitelist', 'pipe', '-i', 'pipe:0', '-map', '0:a:0', '-vn',
      '-t', '121', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], {windowsHide: true});
    const chunks = []; let size = 0, settled = false;
    const finish = (error, value) => {
      if (settled) return; settled = true; clearTimeout(timer);
      signal?.removeEventListener('abort', abort); child.kill();
      error ? reject(error) : resolve(value);
    };
    const abort = () => finish(new ApiError(504, 'ANALYSIS_TIMEOUT', 'Analysis timed out. Try again.'));
    const timer = setTimeout(abort, 15_000);
    signal?.addEventListener('abort', abort, {once: true});
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 120 * 32000) return finish(new ApiError(413, 'AUDIO_TOO_LONG', 'Record at most two minutes of audio.'));
      chunks.push(chunk);
    });
    // Never log decoder stderr: it may include details of uploaded media.
    child.stderr.resume(); child.stdin.on('error', () => {});
    child.on('error', () => finish(new ApiError(503, 'AUDIO_DECODER_UNAVAILABLE', 'Audio processing is unavailable.')));
    child.on('close', code => {
      if (code !== 0 || size < 32000) return finish(new ApiError(400, 'INVALID_AUDIO', 'Record a valid audio brief between one second and two minutes.'));
      finish(null, Buffer.concat(chunks));
    });
    if (signal?.aborted) abort(); else child.stdin.end(bytes);
  });
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return {bytes: Buffer.concat([header, pcm]), mimeType: 'audio/wav', durationMs: pcm.length / 32};
}
