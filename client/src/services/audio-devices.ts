export interface AudioDeviceLists {
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
  cameras: MediaDeviceInfo[];
}

export const supportsSetSinkId = (): boolean =>
  typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

export async function listMediaDevices(): Promise<AudioDeviceLists> {
  if (!navigator.mediaDevices?.enumerateDevices) return { inputs: [], outputs: [], cameras: [] };
  const all = await navigator.mediaDevices.enumerateDevices();
  return {
    inputs: all.filter((d) => d.kind === 'audioinput'),
    outputs: all.filter((d) => d.kind === 'audiooutput'),
    cameras: all.filter((d) => d.kind === 'videoinput'),
  };
}

/** Requests microphone permission once so browsers reveal input/output device labels. */
export async function ensureMicPermission(deviceId?: string): Promise<boolean> {
  const constraints: MediaStreamConstraints = {
    audio: deviceId ? { deviceId: { exact: deviceId } } : true,
  };
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  stream.getTracks().forEach((t) => t.stop());
  return true;
}

export function deviceLabel(d: MediaDeviceInfo, index: number, fallbackPrefix: string): string {
  if (d.label) return d.label;
  if (d.deviceId === 'default' || d.deviceId === 'communications') return `System ${fallbackPrefix.toLowerCase()}`;
  return `${fallbackPrefix} ${index + 1}`;
}

export async function setSinkIdSafe(el: HTMLMediaElement | null | undefined, deviceId?: string): Promise<boolean> {
  if (!el || !supportsSetSinkId()) return false;
  const id = deviceId || 'default';
  try {
    await (el as HTMLMediaElement & { setSinkId: (v: string) => Promise<void> }).setSinkId(id);
    return true;
  } catch {
    return false;
  }
}

function buildToneWav(notes: Array<{ freq: number; start: number; duration: number }>, totalSeconds = 1.1): Blob {
  const sr = 24000;
  const n = Math.round(sr * totalSeconds);
  const buf = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buf);
  const str = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sr, true); view.setUint32(28, sr * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let sample = 0;
    for (const note of notes) {
      if (t >= note.start && t <= note.start + note.duration) {
        const local = (t - note.start) / note.duration;
        const env = Math.sin(Math.PI * local) ** 0.7;
        sample += Math.sin(2 * Math.PI * note.freq * t) * 0.32 * env;
      }
    }
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

let lastToneUrl: string | null = null;

/** Plays a short chime through the chosen audio output device. */
export async function playSpeakerTest(outputDeviceId?: string): Promise<void> {
  if (lastToneUrl) URL.revokeObjectURL(lastToneUrl);
  const blob = buildToneWav([
    { freq: 523.25, start: 0, duration: 0.26 },
    { freq: 659.25, start: 0.28, duration: 0.26 },
    { freq: 783.99, start: 0.56, duration: 0.45 },
  ], 1.05);
  lastToneUrl = URL.createObjectURL(blob);
  const audio = new Audio(lastToneUrl);
  audio.volume = 0.85;
  audio.setAttribute('referrerpolicy', 'no-referrer');
  await setSinkIdSafe(audio, outputDeviceId);
  await audio.play();
}

/** Creates a mic test loopback routed to the selected output device, with a level meter callback. */
export async function startMicTest(opts: {
  inputDeviceId?: string;
  outputDeviceId?: string;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  onLevel: (level0to1: number) => void;
}): Promise<() => void> {
  const constraints: MediaStreamConstraints = {
    audio: {
      ...(opts.inputDeviceId ? { deviceId: { exact: opts.inputDeviceId } } : {}),
      echoCancellation: opts.echoCancellation ?? true,
      noiseSuppression: opts.noiseSuppression ?? true,
    },
  };
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.resume().catch(() => {});
  const source = ctx.createMediaStreamSource(stream);

  // Analyser for level bar.
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const data = new Uint8Array(analyser.fftSize);

  // Route voice back to speakers through a media element so setSinkId(output) is respected.
  const dest = ctx.createMediaStreamDestination();
  source.connect(dest);
  const outAudio = new Audio();
  outAudio.srcObject = dest.stream;
  outAudio.autoplay = true;
  outAudio.volume = 0.7;
  outAudio.setAttribute('referrerpolicy', 'no-referrer');
  document.body.appendChild(outAudio);
  outAudio.style.display = 'none';
  await setSinkIdSafe(outAudio, opts.outputDeviceId);
  await outAudio.play().catch(() => {});

  let raf = 0;
  let stopped = false;
  const loop = () => {
    if (stopped) return;
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i] - 128) / 128;
      if (v > peak) peak = v;
    }
    opts.onLevel(Math.min(1, peak * 1.8));
    raf = window.setTimeout(loop, 60);
  };
  loop();

  return () => {
    stopped = true;
    window.clearTimeout(raf);
    opts.onLevel(0);
    try { outAudio.pause(); } catch { /* ignore */ }
    outAudio.srcObject = null;
    outAudio.remove();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
  };
}
