// 문제 목록을 통짜 WAV 로 굽는다. 타이머로 음을 내지 않으므로 화면이 꺼져도 박자가 밀리지 않는다.
import type { Chunk, Clip } from './gen';

export const SR = 32000;
const LO = 36, SLOT = 3; // tools/make_assets.py 와 같은 값
const RELEASE = 0.3;

export type Assets = { piano: AudioBuffer; voice: AudioBuffer; index: Record<string, [number, number]> };

export async function loadAssets(): Promise<Assets> {
  const dec = new OfflineAudioContext(1, 1, SR);
  const get = async (f: string) => {
    const r = await fetch(import.meta.env.BASE_URL + f);
    if (!r.ok) throw new Error(`${f} 받기 실패 (${r.status})`);
    return r;
  };
  const sound = (f: string) => get(f).then(r => r.arrayBuffer()).then(b => dec.decodeAudioData(b));
  const [piano, voice, index] = await Promise.all([sound('piano.opus'), sound('voice.opus'), get('voice.json').then(r => r.json())]);
  return { piano, voice, index };
}

/** EQ 문제의 원재료. starts = 들려줄 만한 구간의 시작 시각(초)들. */
export type Source = { buf: AudioBuffer; starts: number[] };

/**
 * 구간 하나에 EQ 를 걸고, 귀에 들리는 크기(저음을 덜 치는 K 가중 RMS)가 1 이 되게 하는 배율을 같이 잰다.
 * 원본과 EQ 건 소리의 크기가 같아야 "커졌다/작아졌다"로 답을 맞히지 못한다.
 */
export async function eqClip(e: Clip, s: Source): Promise<{ buf: AudioBuffer; unit: number }> {
  const ctx = new OfflineAudioContext(2, Math.ceil(e.dur * SR), SR);
  const src = new AudioBufferSourceNode(ctx, { buffer: s.buf });
  const mono = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit' });
  const eq = new BiquadFilterNode(ctx, { type: 'peaking', frequency: e.hz, Q: 1, gain: e.db });
  const out = new ChannelMergerNode(ctx, { numberOfInputs: 2 }); // 0 = 들려줄 소리, 1 = 크기 재는 소리
  src.connect(mono).connect(eq).connect(out, 0, 0);
  eq.connect(new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 1500, gain: 4 }))
    .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 38 })).connect(out, 0, 1);
  out.connect(ctx.destination);
  src.start(0, s.starts[Math.floor(e.clip * s.starts.length)]);
  const r = await ctx.startRendering();
  const rms = Math.sqrt(r.getChannelData(1).reduce((x, v) => x + v * v, 0) / r.length);
  const buf = new AudioBuffer({ length: r.length, sampleRate: SR });
  buf.copyToChannel(r.getChannelData(0), 0);
  return { buf, unit: 1 / Math.max(rms, 1e-4) };
}

/** piano = 목소리(1) 대비 피아노 음 하나(와 EQ 문제 소리)의 크기. 전체 크기는 끝에서 다시 맞추므로 비율만 바뀐다. */
export async function renderChunk(c: Chunk, a: Assets, piano: number, source?: Source): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(c.duration * SR), SR);
  for (const e of c.events) {
    const src = ctx.createBufferSource();
    if ('clip' in e) {
      const { buf, unit } = await eqClip(e, source!);
      const g = ctx.createGain(), level = unit * piano * 0.2, fade = 0.03;
      g.gain.setValueAtTime(0, e.t);
      g.gain.linearRampToValueAtTime(level, e.t + fade);
      g.gain.setValueAtTime(level, e.t + e.dur - fade);
      g.gain.linearRampToValueAtTime(0, e.t + e.dur);
      src.buffer = buf;
      src.connect(g).connect(ctx.destination);
      src.start(e.t);
    } else if ('voice' in e) {
      const [off, dur] = a.index[e.voice];
      src.buffer = a.voice;
      src.connect(ctx.destination);
      src.start(e.t, off, dur);
    } else {
      const g = ctx.createGain();
      g.gain.setValueAtTime(piano, 0);
      g.gain.setValueAtTime(piano, e.t + e.dur);
      g.gain.linearRampToValueAtTime(0, e.t + e.dur + RELEASE);
      src.buffer = a.piano;
      src.connect(g).connect(ctx.destination);
      src.start(e.t, (e.midi - LO) * SLOT, e.dur + RELEASE);
    }
  }
  return wav((await ctx.startRendering()).getChannelData(0));
}

/** 가장 큰 순간이 0.95 가 되게 맞춰 16비트 모노 WAV 로. */
function wav(x: Float32Array): Blob {
  let peak = 1e-9;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const k = (0.95 * 32767) / peak;
  const pcm = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) pcm[i] = x[i] * k;

  const h = new DataView(new ArrayBuffer(44));
  const str = (o: number, s: string) => [...s].forEach((ch, i) => h.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); str(8, 'WAVEfmt ');
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, SR, true); h.setUint32(28, SR * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  str(36, 'data'); h.setUint32(40, pcm.byteLength, true);
  return new Blob([h, pcm], { type: 'audio/wav' });
}
