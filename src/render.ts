// 문제 목록을 통짜 WAV 로 굽는다. 타이머로 음을 내지 않으므로 화면이 꺼져도 박자가 밀리지 않는다.
import type { Chunk } from './gen';

const SR = 32000;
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

/** piano = 목소리(1) 대비 피아노 음 하나의 크기. 전체 크기는 끝에서 다시 맞추므로 둘의 비율만 바뀐다. */
export async function renderChunk(c: Chunk, a: Assets, piano: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(c.duration * SR), SR);
  for (const e of c.events) {
    const src = ctx.createBufferSource();
    if ('voice' in e) {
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
