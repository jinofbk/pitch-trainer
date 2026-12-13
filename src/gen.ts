// 문제 만들기. 소리는 내지 않고 "언제 무슨 음, 언제 무슨 말"의 목록만 만든다.

export type Kind = 'degree' | 'interval' | 'chord' | 'melody' | 'eq';
export type Settings = {
  kinds: Record<Kind, boolean>;
  think: number; // 문제를 듣고 답을 떠올릴 시간(초)
  rest: number; // 정답을 다시 들려준 뒤 다음 문제까지 쉬는 시간(초)
  perRound: number; // 한 라운드(같은 종류, 같은 조)의 문제 수
  melodyLen: number; // 선율 한 문제의 음 개수
  melodyNote: number; // 선율의 음 하나 길이(초). 작을수록 빠르다
  names: 'solfege' | 'letter'; // 계이름·선율의 답: 도레미(조 안의 자리) / C D E(실제 음 이름, 조를 먼저 말해 준다)
  chroma: 'off' | 'sharp' | 'flat'; // 계이름 문제에 조 밖의 음도 낸다: 안 냄 / "도 샵"으로 부름 / "레 플랫"으로 부름
  piano: number; // 목소리 대비 피아노·EQ 소리 크기(0–1). 굽는 쪽(render.ts)에서 쓴다
  eqDb: number; // EQ 문제에서 올리거나 내리는 양(dB). 작을수록 어렵다
  eqLow: 'on' | 'off'; // EQ 문제에 100Hz 를 내는가(폰 스피커·주행 중엔 듣기 어렵다)
  eqSrc: 'music' | 'noise'; // EQ 문제의 소리: 고른 음악 / 핑크 노이즈. 재생 쪽(main.tsx)에서 쓴다
  back: 'question' | 'answer'; // 이전 버튼: 문제 처음부터 / 정답만 다시. 굽기와 무관, 재생 쪽(main.tsx)에서 쓴다
  fwd: 'question' | 'round'; // 다음 버튼: 다음 문제 / 다음 조
};
/** clip = 음악의 어느 구간인가(0–1, 쓸 만한 구간 목록 안의 위치). hz 를 db 만큼 올리거나 내린다(0 = 원본). */
export type Clip = { t: number; clip: number; dur: number; hz: number; db: number };
export type Ev = { t: number; midi: number; dur: number } | { t: number; voice: string } | Clip;
export const EQ_HZ = [100, 400, 2000, 6000]; // 바꾸면 tools/make_assets.py 의 hz 낱말도 바꾼다
export const EQ_LEN = 5; // EQ 문제에서 한 번에 들려주는 길이(초)
/** marks = 문제 시작, answers = 그 문제의 정답 시작(marks 와 짝), rounds = 조(라운드) 시작. */
export type Chunk = { events: Ev[]; marks: number[]; answers: number[]; rounds: number[]; duration: number };

export const DEFAULTS: Settings = {
  kinds: { degree: true, interval: true, chord: true, melody: true, eq: false },
  think: 3, rest: 1.5, perRound: 6, melodyLen: 4, melodyNote: 0.6, names: 'solfege', chroma: 'off', piano: 0.5,
  eqDb: 9, eqLow: 'on', eqSrc: 'music',
  back: 'question', fwd: 'question',
};

const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti'];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];
// 으뜸음(반음 0–11)이 어느 글자인가: C D♭ D E♭ E F F♯ G A♭ A B♭ B
const TONIC_LETTER = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

/** 으뜸음이 pc(0 = C)인 장조의 d 번째 음(0 = 으뜸음)을 낱말로. 예: spell(7, 6) = ['f', 'sharp'] */
export function spell(pc: number, d: number): string[] {
  const l = (TONIC_LETTER[pc] + d) % 7;
  const acc = ((pc + MAJOR[d] - MAJOR[l] + 18) % 12) - 6;
  return acc ? [LETTERS[l], acc > 0 ? 'sharp' : 'flat'] : [LETTERS[l]];
}
const CHORDS: Record<string, number[]> = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8],
  dom7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10],
};
// I - IV - V - I. 숫자는 으뜸음에서 잰 반음 수, 첫 음이 베이스.
const CADENCE = [[-12, 0, 4, 7], [-7, 0, 5, 9], [-5, -1, 2, 7], [-12, 0, 4, 7]];

/**
 * target 초를 넘길 때까지 라운드를 이어 붙인다. 라운드 하나 = 종류 하나 + 조 하나 + 문제 perRound 개.
 * 설정이 느긋해서 라운드가 아주 길면 target 을 30초 넘긴 데서 라운드를 끊는다(덩어리가 메모리를 먹으므로).
 * marks 는 각 문제가 시작하는 시각(건너뛰기·다시 듣기용).
 */
export function makeChunk(s: Settings, voiceDur: (id: string) => number, target = 240, rnd = Math.random): Chunk {
  const events: Ev[] = [];
  const marks: number[] = [], answers: number[] = [], rounds: number[] = [];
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
    const letter = s.names === 'letter';
    // d = 음계 안 자리(0 = 도, 7 = 높은 도)
    const name = (d: number) => (letter ? spell(tonic % 12, d % 7) : [SOLFEGE[d % 7]]).forEach(say);
    rounds.push(t);
    say(kind);
    // 조 밖의 음(semi = 으뜸음에서 잰 반음 수). 도레미: 아래 음 + 샵 / 위 음 + 플랫.
    // ponytail: C D E 에서는 조와 상관없이 건반 이름(C# 또는 Db)으로 부른다. 조에 맞는 철자(겹올림 등)가 필요해지면 spell 을 넓힌다.
    const outside = (semi: number) => {
      const up = s.chroma === 'sharp' ? 1 : -1, acc = up > 0 ? 'sharp' : 'flat';
      const pc = (tonic + semi) % 12;
      if (!letter) { say(SOLFEGE[MAJOR.indexOf(semi - up)]); say(acc); }
      else if (MAJOR.includes(pc)) say(LETTERS[MAJOR.indexOf(pc)]);
      else { say(LETTERS[MAJOR.indexOf(pc - up)]); say(acc); }
    };
    if (letter && (kind === 'degree' || kind === 'melody')) { t += 0.3; name(0); say('maj'); } // "지 메이저"
    t += 0.4;
    if (kind === 'degree' || kind === 'melody') {
      CADENCE.forEach((ch, i) => {
        const d = i === 3 ? 1.4 : 0.7;
        ch.forEach(x => note(tonic + x, d));
        t += d;
      });
      t += 0.5;
    }

    for (let q = 0; q < s.perRound && t < target + 30; q++) {
      marks.push(t);
      if (kind === 'degree') {
        // 음 하나 → 생각 → "솔" → 같은 음 한 번 더
        const semi = s.chroma === 'off' ? MAJOR[int(7)] : int(12);
        const d = MAJOR.indexOf(semi); // -1 = 조 밖의 음
        const m = tonic + semi + 12 * int(2);
        note(m, 1.2); t += 1.2 + s.think;
        answers.push(t);
        if (d < 0) outside(semi); else name(d);
        t += 0.2;
        note(m, 0.8); t += 1.4;
      } else if (kind === 'interval') {
        // 따로따로 → 동시에 → 생각 → "장삼도" → 동시에 한 번 더
        const n = 1 + int(12);
        const lo = 48 + int(24);
        const [a, b] = rnd() < 0.5 ? [lo, lo + n] : [lo + n, lo];
        note(a, 0.8); t += 0.8;
        note(b, 0.8); t += 1.0;
        note(a, 1.4); note(b, 1.4); t += 1.4 + s.think;
        answers.push(t);
        say('i' + n); t += 0.2;
        note(a, 1); note(b, 1); t += 1.6;
      } else if (kind === 'chord') {
        // 한꺼번에 → 생각 → "마이너 세븐" → 펼쳐서 → 한꺼번에
        const id = pick(Object.keys(CHORDS));
        const root = 48 + int(18);
        const ns = CHORDS[id].map(x => root + x);
        ns.forEach(m => note(m, 1.8)); t += 1.8 + s.think;
        answers.push(t);
        say(id); t += 0.2;
        ns.forEach(m => { note(m, 0.5); t += 0.4; });
        ns.forEach(m => note(m, 1.2)); t += 1.8;
      } else if (kind === 'eq') {
        // 원본 → EQ 건 소리 → 생각 → "사백 헤르츠 강함" → 같은 구간 앞부분을 원본, EQ 순으로 한 번 더
        const at = rnd(), hz = pick(s.eqLow === 'on' ? EQ_HZ : EQ_HZ.slice(1));
        const db = rnd() < 0.5 ? s.eqDb : -s.eqDb;
        const ab = (dur: number) => [0, db].forEach(g => { events.push({ t, clip: at, dur, hz, db: g }); t += dur + 0.4; });
        ab(EQ_LEN); t += s.think;
        answers.push(t);
        say('hz' + hz); t += 0.3; say(db > 0 ? 'boost' : 'cut'); t += 1.2; // 답을 새길 틈
        ab(3);
      } else {
        // 선율 → 따라 부를 시간 → "미 파 솔" → 선율 한 번 더. 숫자는 음계 안 자리(0 = 도, 7 = 높은 도).
        const len = s.melodyLen, step = s.melodyNote;
        let i = pick([0, 2, 4]);
        const ds = [i];
        while (ds.length < len) {
          i = Math.min(9, Math.max(0, i + pick([-2, -1, -1, 1, 1, 2])));
          ds.push(i);
        }
        const play = () => ds.forEach(d => { note(tonic + MAJOR[d % 7] + 12 * Math.floor(d / 7), step); t += step; });
        play(); t += s.think + len * step;
        answers.push(t);
        ds.forEach(name); t += 0.3;
        play(); t += 0.8;
      }
      t += s.rest;
    }
    t += 1;
  }
  return { events, marks, answers, rounds, duration: t };
}
