// 문제 만들기. 소리는 내지 않고 "언제 무슨 음, 언제 무슨 말"의 목록만 만든다.

export type Kind = 'degree' | 'interval' | 'chord' | 'melody';
/** think = 문제를 듣고 답을 떠올릴 시간, rest = 정답을 다시 들려준 뒤 다음 문제까지 쉬는 시간(초) */
export type Settings = { kinds: Record<Kind, boolean>; think: number; rest: number };
export type Ev = { t: number; midi: number; dur: number } | { t: number; voice: string };
export type Chunk = { events: Ev[]; marks: number[]; duration: number };

export const DEFAULTS: Settings = { kinds: { degree: true, interval: true, chord: true, melody: true }, think: 3, rest: 1.5 };

const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti'];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const CHORDS: Record<string, number[]> = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8],
  dom7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10],
};
// I - IV - V - I. 숫자는 으뜸음에서 잰 반음 수, 첫 음이 베이스.
const CADENCE = [[-12, 0, 4, 7], [-7, 0, 5, 9], [-5, -1, 2, 7], [-12, 0, 4, 7]];
const PER_ROUND = 6;

/**
 * target 초를 넘길 때까지 라운드를 이어 붙인다. 라운드 하나 = 종류 하나 + 조 하나 + 문제 PER_ROUND 개.
 * marks 는 각 문제가 시작하는 시각(건너뛰기·다시 듣기용).
 */
export function makeChunk(s: Settings, voiceDur: (id: string) => number, target = 240, rnd = Math.random): Chunk {
  const events: Ev[] = [];
  const marks: number[] = [];
  let t = 0.3;
  const int = (n: number) => Math.floor(rnd() * n);
  const pick = <T,>(a: T[]) => a[int(a.length)];
  const note = (midi: number, dur: number) => events.push({ t, midi, dur });
  const say = (id: string) => { events.push({ t, voice: id }); t += voiceDur(id); };

  const kinds = (Object.keys(s.kinds) as Kind[]).filter(k => s.kinds[k]);
  if (!kinds.length) kinds.push('degree');

  while (t < target) {
    const kind = pick(kinds);
    const tonic = 48 + int(12);
    say(kind);
    t += 0.4;
    if (kind === 'degree' || kind === 'melody') {
      CADENCE.forEach((ch, i) => {
        const d = i === 3 ? 1.4 : 0.7;
        ch.forEach(x => note(tonic + x, d));
        t += d;
      });
      t += 0.5;
    }

    for (let q = 0; q < PER_ROUND; q++) {
      marks.push(t);
      if (kind === 'degree') {
        // 음 하나 → 생각 → "솔" → 같은 음 한 번 더
        const d = int(7);
        const m = tonic + MAJOR[d] + 12 * int(2);
        note(m, 1.2); t += 1.2 + s.think;
        say(SOLFEGE[d]); t += 0.2;
        note(m, 0.8); t += 1.4;
      } else if (kind === 'interval') {
        // 따로따로 → 동시에 → 생각 → "장삼도" → 동시에 한 번 더
        const n = 1 + int(12);
        const lo = 48 + int(24);
        const [a, b] = rnd() < 0.5 ? [lo, lo + n] : [lo + n, lo];
        note(a, 0.8); t += 0.8;
        note(b, 0.8); t += 1.0;
        note(a, 1.4); note(b, 1.4); t += 1.4 + s.think;
        say('i' + n); t += 0.2;
        note(a, 1); note(b, 1); t += 1.6;
      } else if (kind === 'chord') {
        // 한꺼번에 → 생각 → "마이너 세븐" → 펼쳐서 → 한꺼번에
        const id = pick(Object.keys(CHORDS));
        const root = 48 + int(18);
        const ns = CHORDS[id].map(x => root + x);
        ns.forEach(m => note(m, 1.8)); t += 1.8 + s.think;
        say(id); t += 0.2;
        ns.forEach(m => { note(m, 0.5); t += 0.4; });
        ns.forEach(m => note(m, 1.2)); t += 1.8;
      } else {
        // 선율 → 따라 부를 시간 → "미 파 솔" → 선율 한 번 더. 숫자는 음계 안 자리(0 = 도, 7 = 높은 도).
        const len = 3 + int(3);
        let i = pick([0, 2, 4]);
        const ds = [i];
        while (ds.length < len) {
          i = Math.min(9, Math.max(0, i + pick([-2, -1, -1, 1, 1, 2])));
          ds.push(i);
        }
        const play = () => ds.forEach(d => { note(tonic + MAJOR[d % 7] + 12 * Math.floor(d / 7), 0.6); t += 0.6; });
        play(); t += s.think + len * 0.6;
        ds.forEach(d => say(SOLFEGE[d % 7])); t += 0.3;
        play(); t += 0.8;
      }
      t += s.rest;
    }
    t += 1;
  }
  return { events, marks, duration: t };
}
