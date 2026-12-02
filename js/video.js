// Video export.
// Preferred: WebCodecs + mp4-muxer -> frame-accurate MP4 (H.264), faster than real time.
// Fallback: MediaRecorder on a canvas stream, paced in real time.
import { clamp, sleep } from './util.js';

const MUXER_URL = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/+esm';
const RECORDER_TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export function videoSupport() {
  const webcodecs = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const mime = typeof MediaRecorder !== 'undefined' ? RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) : null;
  return { webcodecs, recorderMime: mime, recorderExt: mime?.startsWith('video/mp4') ? 'mp4' : 'webm' };
}

function seek(video, t) {
  return new Promise((res) => {
    const target = Math.min(Math.max(0, t), Math.max(0, (video.duration || 0) - 0.001));
    if (Math.abs(video.currentTime - target) < 1e-4 && video.readyState >= 2) return res();
    const done = () => { video.removeEventListener('seeked', done); res(); };
    video.addEventListener('seeked', done);
    video.currentTime = target;
  });
}

async function pickCodec(w, h, fps, bitrate) {
  for (const codec of ['avc1.640034', 'avc1.640033', 'avc1.64002a', 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f']) {
    const config = { codec, width: w, height: h, bitrate, framerate: fps, latencyMode: 'quality', avc: { format: 'avc' } };
    try {
      const r = await VideoEncoder.isConfigSupported(config);
      if (r.supported) return r.config;
    } catch { /* try next */ }
  }
  return null;
}

/**
 * opts: { w, h, fps, duration, video (HTMLVideoElement|null), render(ctx, t), onProgress(p), cancelled() }
 * Returns { blob, ext } or null when cancelled.
 */
export async function exportVideo(opts) {
  const { w, h, fps } = opts;
  const frames = Math.max(1, Math.round(clamp(opts.duration || 1, 0.1, 600) * fps));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const bitrate = clamp(Math.round(w * h * fps * 0.22), 8e6, 80e6);
  if (opts.video) opts.video.pause();

  const sup = videoSupport();
  if (sup.webcodecs) {
    try {
      const res = await encodeWebCodecs(opts, canvas, ctx, frames, bitrate);
      if (res !== undefined) return res;
    } catch (e) {
      console.warn('WebCodecs export failed, falling back to MediaRecorder', e);
    }
  }
  if (!sup.recorderMime) throw new Error('This browser can’t record video. Try Chrome or Safari.');
  return recordRealtime(opts, canvas, ctx, frames, bitrate, sup.recorderMime);
}

async function encodeWebCodecs(opts, canvas, ctx, frames, bitrate) {
  const { w, h, fps } = opts;
  const config = await pickCodec(w, h, fps, bitrate);
  if (!config) return undefined;
  const { Muxer, ArrayBufferTarget } = await import(MUXER_URL);
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: w, height: h, frameRate: fps },
    fastStart: 'in-memory',
  });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { failure = e; },
  });
  encoder.configure(config);
  const dur = 1e6 / fps;
  for (let i = 0; i < frames; i++) {
    if (opts.cancelled()) { encoder.close(); return null; }
    if (failure) throw failure;
    const t = i / fps;
    if (opts.video) await seek(opts.video, t);
    opts.render(ctx, t);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * dur), duration: Math.round(dur) });
    encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 6) await sleep(4);
    opts.onProgress((i + 1) / frames);
    if (i % 4 === 0) await sleep(0); // let the UI breathe
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
  muxer.finalize();
  return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4' };
}

async function recordRealtime(opts, canvas, ctx, frames, bitrate, mime) {
  const { fps } = opts;
  let stream = canvas.captureStream(0);
  let track = stream.getVideoTracks()[0];
  const manual = typeof track.requestFrame === 'function';
  if (!manual) {
    stream = canvas.captureStream(fps);
    track = stream.getVideoTracks()[0];
  }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));

  if (opts.video) await seek(opts.video, 0);
  opts.render(ctx, 0);
  rec.start();
  const t0 = performance.now();
  let cancelled = false;
  for (let i = 0; i < frames; i++) {
    if (opts.cancelled()) { cancelled = true; break; }
    const t = i / fps;
    if (i > 0) {
      if (opts.video) await seek(opts.video, t);
      opts.render(ctx, t);
    }
    if (manual) track.requestFrame();
    opts.onProgress((i + 1) / frames);
    await sleep(Math.max(0, t0 + ((i + 1) * 1000) / fps - performance.now()));
  }
  rec.stop();
  await stopped;
  if (cancelled) return null;
  const type = mime.split(';')[0];
  return { blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm' };
}
