// 실행: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChunk, type Kind, type Settings } from './gen.ts';

const index: Record<string, [number, number]> = JSON.parse(readFileSync('public/voice.json', 'utf8'));
const LO = 36, HI = 84, SLOT = 3; // tools/make_assets.py 와 같은 값

for (const only of ['degree', 'interval', 'chord', 'melody', 'all'] as const) {
  const kinds = Object.fromEntries(['degree', 'interval', 'chord', 'melody'].map(k => [k, only === 'all' || only === k])) as Record<Kind, boolean>;
  for (let run = 0; run < 200; run++) {
    // 슬라이더 양 끝을 골고루 섞는다
    const s: Settings = { kinds, think: 1 + (run % 10), rest: run % 6, perRound: 2 + (run % 11), melodyLen: 2 + (run % 7), melodyNote: 0.25 + (run % 5) * 0.2375, piano: 0.5, back: 'question', fwd: 'question' };
    const c = makeChunk(s, id => {
      assert.ok(index[id], `${only}: 음성에 없는 낱말 ${id}`);
      return index[id][1];
    });
    assert.ok(c.duration >= 240 && c.duration < 340, `${only}: 길이 ${c.duration}`);
    assert.ok(c.marks.length >= 2 &&c.marks.every((m, i) => i === 0 || m > c.marks[i - 1]), `${only}: 문제 시각이 뒤섞임`);
    // 정답은 자기 문제 안에 있어야 한다(이전 버튼 "정답만 다시"가 딴 문제로 튀지 않게)
    assert.ok(c.answers.length === c.marks.length && c.answers.every((a, i) => a > c.marks[i] && a < (c.marks[i + 1] ?? c.duration)), `${only}: 정답 시각이 문제 밖`);
    assert.ok(c.rounds[0] < c.marks[0] && c.rounds.every((r, i) => i === 0 || r > c.rounds[i - 1]) && c.rounds.every(r => !c.marks.includes(r)), `${only}: 조 시각이 이상함`);
    for (const e of c.events) {
      assert.ok(e.t >= 0 && e.t < c.duration, `${only}: 시각 ${e.t}`);
      if ('midi' in e) {
        assert.ok(e.midi >= LO && e.midi <= HI, `${only}: 음역 밖 ${e.midi}`);
        assert.ok(e.dur + 0.35 < SLOT, `${only}: 음이 칸보다 김 ${e.dur}`);
      }
    }
  }
}
console.log('gen ok');
