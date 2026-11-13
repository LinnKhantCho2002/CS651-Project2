import {execFile} from 'node:child_process';
import {ApiError} from '../errors.js';
// Inspect bytes through a restricted pipe; raw recordings never touch disk.
// Packet timing also handles native WebM streams without a duration header.
export async function validateAudio(file, {probe = execFile, probePath = process.env.FFPROBE_PATH || 'ffprobe'} = {}) {
  if (!file?.buffer?.length || file.buffer.length > 10 * 1024 * 1024) throw new ApiError(400, 'AUDIO_REQUIRED', 'Record a fresh voice brief under 10 MB.');
  const bytes = file.buffer;
  const webm = bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  const mp4 = bytes.subarray(4, 8).toString() === 'ftyp';
  if (!webm && !mp4) throw new ApiError(415, 'UNSUPPORTED_AUDIO', 'Record your brief again using WebM or MP4 audio.');
  let data;
  try {
    const output = await new Promise((resolve, reject) => {
      const child = probe(probePath, ['-v', 'error', '-protocol_whitelist', 'pipe', '-i', 'pipe:0', '-show_entries', 'stream=codec_name,codec_type:packet=pts_time,duration_time', '-of', 'json'], {encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 2 * 1024 * 1024}, (error, stdout) => error ? reject(error) : resolve(stdout));
      child.stdin.on('error', () => {}); child.stdin.end(bytes);
    });
    data = JSON.parse(output);
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw new ApiError(503, 'AUDIO_PROCESSOR_UNAVAILABLE', 'The server audio reader is unavailable. Check its configuration and restart the server.');
    throw new ApiError(415, 'INVALID_AUDIO', 'This recording could not be read. Record your brief again.');
  }
  const streams = data.streams || [], packets = data.packets || [];
  if (streams.length !== 1 || streams[0].codec_type !== 'audio' || !['opus', 'aac'].includes(streams[0].codec_name) || !packets.length) throw new ApiError(415, 'INVALID_AUDIO', 'Use the microphone recorder to capture an audio-only brief.');
  let start = Infinity, end = -Infinity;
  for (const packet of packets) {
    const time = Number(packet.pts_time), duration = Number(packet.duration_time || 0);
    if (!Number.isFinite(time) || !Number.isFinite(duration) || duration < 0) throw new ApiError(415, 'INVALID_AUDIO', 'This recording has invalid timing. Record it again.');
    start = Math.min(start, time); end = Math.max(end, time + duration);
  }
  const durationMs = (end - start) * 1000;
  if (durationMs < 900 || durationMs > 121000) throw new ApiError(400, 'AUDIO_DURATION', 'Record a brief between 1 second and 2 minutes.');
  return {bytes, mimeType: webm ? 'audio/webm' : 'audio/mp4', durationMs};
}
