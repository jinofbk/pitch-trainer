// EQ 문제에 쓸 소리: 사용자가 고른 음악(이 브라우저 안에만 저장) 또는 핑크 노이즈.
import { EQ_HZ, EQ_LEN } from './gen';
import { SR, type Source } from './render';

const STORE = 'songs', MAX_MIN = 10; // 길이 상한: 통째로 풀어 메모리에 올리므로
const decode = async (b: Blob) => new OfflineAudioContext(1, 1, SR).decodeAudioData(await b.arrayBuffer());

/** 통째로 풀기 전에 길이만 본다. */
const seconds = (f: File) => new Promise<number>((ok, no) => {
  const a = new Audio(), url = URL.createObjectURL(f);
  a.onloadedmetadata = () => { URL.revokeObjectURL(url); ok(a.duration); };
  a.onerror = () => { URL.revokeObjectURL(url); no(new Error('읽을 수 없는 파일')); };
  a.src = url;
});

/**
 * 물어볼 대역이 모두 소리 나는 구간의 시작 시각들. 베이스가 쉬는 곳에서 100Hz 를 올려 봐야 안 들리기 때문.
 * ponytail: 곡 평균과만 견준다. 곡 전체에 고음이 없는 녹음이면 6000Hz 문제가 안 들린다. 그런 곡을 쓰게 되면 대역별로 거른다.
 */
async function usable(buf: AudioBuffer): Promise<number[]> {
  const secs = Math.floor(buf.duration);
  if (secs < EQ_LEN) throw new Error(`${EQ_LEN}초보다 짧음`);
  const ok = Array.from({ length: secs - EQ_LEN + 1 }, () => true);
  for (const hz of EQ_HZ) {
    const ctx = new OfflineAudioContext(1, secs * SR, SR);
    const src = new AudioBufferSourceNode(ctx, { buffer: buf });
    src.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: hz, Q: 1 })).connect(ctx.destination);
    src.start();
    const x = (await ctx.startRendering()).getChannelData(0);
    const power = Array.from({ length: secs }, (_, s) => x.subarray(s * SR, (s + 1) * SR).reduce((p, v) => p + v * v, 0));
    const mean = power.reduce((p, v) => p + v, 0) / secs;
    ok.forEach((_, s) => {
      const here = power.slice(s, s + EQ_LEN).reduce((p, v) => p + v, 0) / EQ_LEN;
      if (!(here > mean * 0.1)) ok[s] = false; // 곡 평균보다 10dB 넘게 작으면 뺀다
    });
  }
  const starts = ok.flatMap((v, s) => (v ? [s] : []));
  if (!starts.length) throw new Error('문제로 낼 만한 구간이 없음');
  return starts;
}

/** 고른 파일로 곡 목록을 통째로 바꾼다. 쓸 수 있는 파일이 하나도 없으면 전의 목록을 그대로 둔다. */
export async function pickSongs(files: File[]): Promise<{ count: number; bad: string[] }> {
  const good: [File, number[]][] = [], bad: string[] = [];
  for (const f of files) {
    try {
      if (!(await seconds(f) <= MAX_MIN * 60)) throw new Error(`${MAX_MIN}분보다 김`);
      good.push([f, await usable(await decode(f))]);
    } catch (e) {
      bad.push(`${f.name}: ${e instanceof DOMException ? '읽을 수 없는 파일' : (e as Error).message}`);
    }
  }
  if (good.length) {
    await caches.delete(STORE);
    const c = await caches.open(STORE);
    for (const [i, [f, starts]] of good.entries()) await c.put(`/song/${i}`, new Response(f, { headers: { 'x-starts': JSON.stringify(starts) } }));
    navigator.storage?.persist?.().catch(() => {}); // 저장 공간이 모자랄 때 브라우저가 지우지 않게 부탁
  }
  return { count: await songCount(), bad };
}

export async function songCount(): Promise<number> {
  return 'caches' in window ? (await (await caches.open(STORE)).keys()).length : 0;
}

/** 저장된 곡 하나를 아무거나 꺼낸다. 없으면 undefined. */
export async function randomSong(): Promise<Source | undefined> {
  if (!('caches' in window)) return;
  const c = await caches.open(STORE), keys = await c.keys();
  const r = keys.length ? await c.match(keys[Math.floor(Math.random() * keys.length)]) : undefined;
  return r && { starts: JSON.parse(r.headers.get('x-starts')!), buf: await decode(await r.blob()) };
}

let noise: Source | undefined;
/** 핑크 노이즈 30초(Paul Kellet 의 간이 필터). */
export function pinkNoise(): Source {
  if (noise) return noise;
  const buf = new AudioBuffer({ length: 30 * SR, sampleRate: SR }), x = buf.getChannelData(0);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const w = Math.random() * 2 - 1;
    a = 0.99765 * a + w * 0.099046;
    b = 0.963 * b + w * 0.2965164;
    c = 0.57 * c + w * 1.0526913;
    x[i] = (a + b + c + w * 0.1848) * 0.1;
  }
  return (noise = { buf, starts: Array.from({ length: 30 - EQ_LEN + 1 }, (_, s) => s) });
}
