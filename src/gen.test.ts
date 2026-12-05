// 실행: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChunk, spell, type Kind, type Settings } from './gen.ts';

const index: Record<string, [number, number]> = JSON.parse(readFileSync('public/voice.json', 'utf8'));
const LO = 36, HI = 84, SLOT = 3; // tools/make_assets.py 와 같은 값

for (const only of ['degree', 'interval', 'chord', 'melody', 'all'] as const) {
  const kinds = Object.fromEntries(['degree', 'interval', 'chord', 'melody'].map(k => [k, only === 'all' || only === k])) as Record<Kind, boolean>;
  for (let run = 0; run < 200; run++) {
    // 슬라이더 양 끝을 골고루 섞는다
    const s: Settings = { kinds, think: 1 + (run % 10), rest: run % 6, perRound: 2 + (run % 11), melodyLen: 2 + (run % 7), melodyNote: 0.25 + (run % 5) * 0.2375, names: run % 2 ? 'letter' : 'solfege', chroma: (['off', 'sharp', 'flat'] as const)[run % 3], piano: 0.5, back: 'question', fwd: 'question' };
    const c = makeChunk(s, id => {
      assert.ok(index[id], `${only}: 음성에 없는 낱말 ${id}`);
      return index[id][1];
    });
    assert.ok(c.duration >= 240 && c.duration < 340, `${only}: 길이 ${c.duration}`);
    assert.ok(c.marks.length >= 2 &&c.marks.every((m, i) => i === 0 || m > c.marks[i - 1]), `${only}: 문제 시각이 뒤섞임`);
    // 정답은 자기 문제 안에 있어야 한다(이전 버튼 "정답만 다시"가 딴 문제로 튀지 않게)
    assert.ok(c.answers.length === c.marks.length && c.answers.every((a, i) => a > c.marks[i] && a < (c.marks[i + 1] ?? c.duration)), `${only}: 정답 시각이 문제 밖`);
    assert.ok(c.rounds[0] < c.marks[0] && c.rounds.every((r, i) => i === 0 || r > c.rounds[i - 1]) && c.rounds.every(r => !c.marks.includes(r)), `${only}: 조 시각이 이상함`);
    // 조 밖의 음: 샵은 도·레·파·솔·라 뒤에만, 플랫은 레·미·솔·라·시 뒤에만 붙고, 꺼 두면 안 나온다
    if (only === 'degree' && s.names === 'solfege') {
      const v = c.events.flatMap(e => ('voice' in e ? [e.voice] : []));
      const ok = { sharp: s.chroma === 'sharp' ? 'do re fa sol la' : '', flat: s.chroma === 'flat' ? 're mi sol la ti' : '' };
      v.forEach((w, i) => {
        if (w === 'sharp' || w === 'flat') assert.ok(ok[w].split(' ').includes(v[i - 1]), `${s.chroma}: ${v[i - 1]} ${w}`);
      });
    }
    for (const e of c.events) {
      assert.ok(e.t >= 0 && e.t < c.duration, `${only}: 시각 ${e.t}`);
      if ('midi' in e) {
        assert.ok(e.midi >= LO && e.midi <= HI, `${only}: 음역 밖 ${e.midi}`);
        assert.ok(e.dur + 0.35 < SLOT, `${only}: 음이 칸보다 김 ${e.dur}`);
      }
    }
  }
}
// 실제 음 이름: G장조 시 = F#, F장조 파 = Bb, F#장조 시 = E#, Db장조 = Db Eb F Gb Ab Bb C
assert.deepEqual(spell(7, 6), ['f', 'sharp']);
assert.deepEqual(spell(5, 3), ['b', 'flat']);
assert.deepEqual(spell(6, 6), ['e', 'sharp']);
assert.equal([0, 1, 2, 3, 4, 5, 6].map(d => spell(1, d).join('')).join(' '), 'dflat eflat f gflat aflat bflat c');
console.log('gen ok');
