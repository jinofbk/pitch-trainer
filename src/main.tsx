/// <reference types="vite/client" />
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { DEFAULTS, makeChunk, type Chunk, type Kind, type Settings } from './gen';
import { loadAssets, renderChunk, type Assets, type Source } from './render';
import { pickSongs, pinkNoise, randomSong, songCount } from './songs';

const KINDS: [Kind, string][] = [['degree', '계이름'], ['interval', '음정'], ['chord', '코드'], ['melody', '선율'], ['eq', 'EQ']];
// 조절 손잡이. 한 줄 = 슬라이더 하나: [설정 이름, 화면 글자, 최소, 최대, 간격, 값 표시]
type Pick1 = 'back' | 'fwd' | 'names' | 'chroma' | 'eqLow' | 'eqSrc';
type Num = Exclude<keyof Settings, 'kinds' | Pick1>;
type Slider = [Num, string, number, number, number, (v: number) => string];
const sec = (v: number) => `${v}초`;
const MAIN: Slider[] = [
  ['think', '생각할 시간', 1, 10, 0.5, sec],
  ['rest', '다음 문제까지 쉬는 시간', 0, 5, 0.5, sec],
];
const MORE: Slider[] = [
  ['melodyNote', '선율 음 하나 길이 (짧을수록 빠름)', 0.25, 1.2, 0.05, sec],
  ['melodyLen', '선율 음 개수', 2, 8, 1, v => `${v}개`],
  ['perRound', '한 조에서 낼 문제 수', 2, 12, 1, v => `${v}개`],
  ['piano', '피아노·EQ 소리 크기 (목소리 대비)', 0.1, 1, 0.05, v => `${Math.round(v * 100)}%`],
];
const EQ_DB: Slider = ['eqDb', '올리거나 내리는 양 (작을수록 어려움)', 3, 12, 1, v => `${v}dB`];
// 여럿 중 하나 고르기. [설정 이름, 화면 글자, [값, 글자]들]. back·fwd 는 소리가 안 바뀌므로 다시 굽지 않는다.
type Choice = [Pick1, string, [string, string][]];
const EQ_SRC: Choice = ['eqSrc', 'EQ 문제에 쓸 소리', [['music', '내 음악'], ['noise', '핑크 노이즈']]];
const EQ_LOW: Choice = ['eqLow', '100Hz 문제 (폰 스피커·주행 중엔 잘 안 들림)', [['on', '냄'], ['off', '안 냄']]];
const NAV: Choice[] = [
  ['names', '계이름·선율 답 (C D E 는 조 이름을 먼저 말함)', [['solfege', '도 레 미'], ['letter', 'C D E']]],
  ['chroma', '계이름 문제에 샵·플랫 음 (조 밖의 음)', [['off', '안 냄'], ['sharp', '샵으로'], ['flat', '플랫으로']]],
  ['back', '이전 버튼 (다시 듣기)', [['question', '문제 처음부터'], ['answer', '정답만 다시']]],
  ['fwd', '다음 버튼 (건너뛰기)', [['question', '다음 문제'], ['round', '다음 조']]],
];

// ── 재생기. 화면(React)과 따로 살아 있어야 화면이 꺼져도 다음 덩어리로 넘어간다. ──
// 재생기를 둘 두고 번갈아 쓴다. 지금 것이 끝나기 직전에 다른 쪽을 먼저 틀어서,
// "아무것도 재생하지 않는 순간"이 없게 한다. 그 순간이 있으면 화면 꺼진 폰이 탭을 재운다.
type Nav = Pick<Chunk, 'marks' | 'answers' | 'rounds'>;
type Made = { url: string; nav: Nav };
const players = [new Audio(), new Audio()];
let cur = 0;
const A = () => players[cur];
players.forEach((a, i) => { a.hidden = i !== cur; });

let settings = loadSettings();
let assets: Promise<Assets> | undefined;
let next: Promise<Made> | undefined; // 미리 구워 둔 다음 덩어리
let nav: Nav = { marks: [], answers: [], rounds: [] };
let count = 0; // 지금까지 튼 덩어리 수
let stale = false; // 지금 덩어리를 버리고 새로 구워야 함(설정 변경, 넘기기 실패)
let ticket = 0;
let cancelUpTo = 0; // 이 번호보다 작은 advance 는 사용자가 멈춰서 취소된 것(그냥 밀려난 것과 구분)
let notify = () => {};
let busy = false;
let error = '';
let restart: ReturnType<typeof setTimeout> | undefined;
const HANDOFF = 0.6; // 끝나기 몇 초 전에 다음 것을 트는가. 덩어리 끝은 1초 넘게 무음이라 겹쳐도 안 들린다.

// 무슨 일이 언제 있었는지. 폰에 저장되므로 탭이 죽었다 살아나도 남는다.
const log: string[] = (() => { try { return JSON.parse(localStorage.getItem('log') || '[]'); } catch { return []; } })();
function diag(msg: string) {
  log.unshift(`${new Date().toTimeString().slice(0, 8)}  ${msg}`);
  log.length = Math.min(log.length, 200);
  try { localStorage.setItem('log', JSON.stringify(log)); } catch { /* 저장 못 해도 연습은 된다 */ }
  notify();
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const text = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem('settings') || '{}');
    return { ...DEFAULTS, ...s, kinds: { ...DEFAULTS.kinds, ...s.kinds } };
  } catch {
    return DEFAULTS;
  }
}

let songs = 0; // 저장된 곡 수
let picking = false, songMsg = '';
songCount().then(n => { songs = n; notify(); }, e => diag(`곡 목록 읽기 실패: ${text(e)}`));

async function pick(files: File[]) {
  if (!files.length) return;
  picking = true; songMsg = ''; notify();
  try {
    const r = await pickSongs(files);
    songMsg = r.bad.length ? `못 쓴 파일: ${r.bad.join(', ')}` : '';
    if (r.bad.length < files.length) setSettings({ ...settings, eqSrc: 'music' });
  } catch (e) {
    songMsg = `저장 실패: ${text(e)}`;
  }
  songs = await songCount().catch(() => 0);
  picking = false; notify();
}

/** EQ 문제의 소리. 곡이 없거나 못 읽어도 운전 중에 멈추지 않게 노이즈로 대신하고 기록에 남긴다. */
async function eqSource(): Promise<Source> {
  if (settings.eqSrc === 'noise') return pinkNoise();
  try {
    const s = await randomSong();
    if (s) return s;
    diag('고른 곡이 없어서 핑크 노이즈로 냄');
  } catch (e) {
    diag(`곡을 못 읽어서 핑크 노이즈로 냄: ${text(e)}`);
  }
  return pinkNoise();
}

async function make(): Promise<Made> {
  const t0 = performance.now();
  try {
    const a = await (assets ??= loadAssets().catch(e => { assets = undefined; throw e; }));
    const c = makeChunk(settings, id => a.index[id][1]);
    const source = c.events.some(e => 'clip' in e) ? await eqSource() : undefined;
    const url = URL.createObjectURL(await renderChunk(c, a, settings.piano, source));
    diag(`굽기 끝: ${((performance.now() - t0) / 1000).toFixed(1)}초 걸림, 길이 ${clock(c.duration)}`);
    return { url, nav: c };
  } catch (e) {
    diag(`굽기 실패: ${text(e)}`);
    throw e;
  }
}
const drop = (p?: Promise<Made>) => p?.then(m => URL.revokeObjectURL(m.url), () => {});

/** 다음 덩어리를 튼다. fresh 면 미리 구워 둔 것을 버리고 지금 설정으로 새로 굽는다. */
async function advance(fresh = false) {
  const mine = ++ticket;
  busy = true; error = ''; notify();
  let m: Made | undefined;
  try {
    if (fresh) { drop(next); next = undefined; }
    const p = next ?? make();
    m = await p;
    if (mine !== ticket) { // 기다리는 사이 더 새로운 요청이 들어옴, 또는 멈춤이 들어와 취소됨
      if (p !== next) URL.revokeObjectURL(m.url); // 다음 요청이 같은 덩어리를 쓸 수 있으면 남겨 둔다
      return;
    }
    const old = A(), nu = players[1 - cur];
    nu.src = m.url;
    next = make();
    next.catch(() => {}); // 실패는 다음 advance 에서 다시 만나 화면에 뜬다
    await nu.play(); // 새것을 먼저 틀고
    if (mine < cancelUpTo) { nu.pause(); URL.revokeObjectURL(m.url); return; } // 트는 사이 멈춤이 들어옴
    cur = 1 - cur;
    nav = m.nav;
    stale = false;
    count++;
    old.pause(); // 그다음에 앞의 것을 내린다
    if (old.src.startsWith('blob:')) URL.revokeObjectURL(old.src);
    old.hidden = true;
    nu.hidden = false;
    diag(`덩어리 ${count} 시작`);
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: '청음 연습', artist: `덩어리 ${count}` });
  } catch (e) {
    diag(`재생 실패: ${text(e)}`);
    if (m) URL.revokeObjectURL(m.url);
    stale = true; // 다음에 ▶ 를 누르면 새로 구워서 시작
    if (mine === ticket) error = text(e);
  } finally {
    if (mine === ticket) { busy = false; notify(); }
  }
}

/** 만드는 중에 멈춤이 들어오면 그 advance 를 취소한다. 안 그러면 다 만든 뒤 저절로 재생된다. 다음 ▶ 는 새로 만든다. */
function cancel() {
  if (!busy) return;
  cancelUpTo = ++ticket;
  busy = false; stale = true;
  drop(next); next = undefined;
  notify();
}
const sounding = () => count > 0 && !A().paused;
function stop() { A().pause(); cancel(); }

function toggle() {
  if (sounding()) stop(); // 만드는 중이라도 소리가 나면 멈출 수 있다
  else if (busy) return;
  else if (!count || stale) advance(true);
  else A().play();
}

/**
 * 앞(+1): 다음 문제(또는 다음 조)로. 뒤(-1): 이 문제(또는 정답) 처음으로, 막 시작했으면 그 앞의 것으로.
 * 어느 쪽인지는 설정 back·fwd 가 고른다.
 */
function skip(dir: 1 | -1) {
  if (busy && A().paused) return; // 소리 없이 준비 중: 옛 덩어리를 다시 틀지 않게 기다린다
  if (A().paused && (stale || !count)) return advance(true); // 멈춰 있고 옛 덩어리면(또는 아직 없으면) 새로 만들어 시작
  const t = A().currentTime;
  if (dir > 0) {
    const m = (settings.fwd === 'round' ? nav.rounds : nav.marks).find(m => m > t + 0.1);
    if (m === undefined) return advance();
    A().currentTime = m;
  } else {
    A().currentTime = [...(settings.back === 'answer' ? nav.answers : nav.marks)].reverse().find(m => m < t - 1.5) ?? 0;
  }
  if (A().paused) A().play(); // 멈춘 채로 누르면 옮긴 자리에서 재생도 시작
}

/** rebake = false: 소리가 안 바뀌는 설정(버튼 동작)이라 지금 덩어리를 그대로 둔다. */
function setSettings(s: Settings, rebake = true) {
  settings = s;
  try { localStorage.setItem('settings', JSON.stringify(s)); } catch { /* 저장 못 해도 연습은 된다 */ }
  if (!rebake) return notify();
  stale = true;
  notify();
  // 슬라이더를 끄는 동안 매번 굽지 않도록 손을 뗀 뒤 한 번만 갈아탄다
  clearTimeout(restart);
  restart = setTimeout(() => { if (count && stale && !A().paused) advance(true); }, 500);
}

players.forEach(a => {
  a.onplay = () => notify();
  // advance 가 부르는 old.pause()(cur 이 이미 바뀐 뒤)와 곡 끝의 pause 는 a === A() 가 아니거나 ended 라서 걸러진다
  a.onpause = () => { if (a === A() && !a.ended) { diag(`멈춤: ${clock(a.currentTime)} 지점`); cancel(); } notify(); };
  a.ontimeupdate = () => { if (a === A() && !busy && a.duration - a.currentTime < HANDOFF) advance(); };
  a.onended = () => { if (a === A()) { diag('끝까지 감: 다음 것을 미리 못 틀었음'); if (!busy) advance(); } };
});
document.addEventListener('visibilitychange', () => diag(document.hidden ? '화면 꺼짐' : '화면 켜짐'));
document.addEventListener('freeze', () => diag('탭 얼림'));
document.addEventListener('resume', () => diag('탭 풀림'));
if ('mediaSession' in navigator) {
  // 차 핸들·블루투스의 다음 곡/이전 곡 버튼
  navigator.mediaSession.setActionHandler('nexttrack', () => skip(1));
  navigator.mediaSession.setActionHandler('previoustrack', () => skip(-1));
  navigator.mediaSession.setActionHandler('play', () => toggle());
  navigator.mediaSession.setActionHandler('pause', () => stop());
}
diag('페이지 열림');

// ── 화면 ──
const slider = ([key, name, min, max, step, show]: Slider) => <label key={key} className="slider">
  <h2>{name} <b>{show(settings[key])}</b></h2>
  <input type="range" min={min} max={max} step={step} value={settings[key]}
    onChange={e => setSettings({ ...settings, [key]: +e.target.value })} />
</label>;

const choice = ([key, name, opts]: Choice) => <div key={key}>
  <h2>{name}</h2>
  <div className={`options ${opts.length === 3 ? 'three' : 'pair'}`}>{opts.map(([v, label]) =>
    <button key={v} className={settings[key] === v ? 'on' : ''} aria-pressed={settings[key] === v}
      onClick={() => setSettings({ ...settings, [key]: v }, key !== 'back' && key !== 'fwd')}>{label}</button>)}
  </div>
</div>;

function App() {
  const [, redraw] = useState(0);
  // 붙자마자 한 번 그린다: 그 전에 끝난 일(저장된 곡 수 읽기)의 알림은 놓쳤으므로
  useEffect(() => { notify = () => redraw(x => x + 1); notify(); return () => { notify = () => {}; }; }, []);
  const playing = sounding();

  return <main>
    <a className="back" href="/">← 김성진</a>
    <h1>청음 연습</h1>
    <p className="sub">소리로 문제를 내고, 잠시 뒤 목소리로 정답을 말해 줍니다. 속으로 맞혀 보세요.</p>

    <div className="deck">
      <button className={`play ${playing ? 'playing' : 'primary'}`} onClick={toggle} disabled={busy && !playing}>
        {playing ? '⏸ 멈추기' : busy ? '준비 중…' : count && !stale ? '▶ 계속' : '▶ 시작'}</button>
      <div className="pair">
        <button onClick={() => skip(-1)} disabled={!count || (busy && !playing)}>⏮ 다시 듣기</button>
        <button onClick={() => skip(1)} disabled={!count || (busy && !playing)}>건너뛰기 ⏭</button>
      </div>
    </div>
    <p className="hint keys">차나 이어폰의 이전 곡·다음 곡 버튼으로도 됩니다.</p>
    <div ref={el => { if (el && !el.childElementCount) el.append(...players); }} className="bar" />
    {error && <p className="error">{error}</p>}

    <h2>낼 문제</h2>
    <div className="options five">{KINDS.map(([k, name]) =>
      <button key={k} className={settings.kinds[k] ? 'on' : ''} aria-pressed={settings.kinds[k]}
        onClick={() => {
          const kinds = { ...settings.kinds, [k]: !settings.kinds[k] };
          if (Object.values(kinds).some(Boolean)) setSettings({ ...settings, kinds }); // 마지막 하나는 못 끈다
        }}>{name}</button>)}
    </div>
    {settings.kinds.eq && <>
      {choice(EQ_SRC)}
      {settings.eqSrc === 'music' && <>
        <button className="songs" disabled={picking} onClick={e => (e.currentTarget.nextElementSibling as HTMLInputElement).click()}>
          {picking ? '곡 살펴보는 중…' : songs ? `음악 바꾸기 (지금 ${songs}곡)` : '음악 고르기'}</button>
        <input type="file" accept="audio/*" multiple hidden
          onChange={e => { pick([...e.target.files!]); e.target.value = ''; }} />
        <p className="hint">{songs ? '새로 고르면 지금 목록이 통째로 바뀝니다.' : '고르기 전에는 핑크 노이즈로 냅니다.'} 음악은 이 브라우저 안에만 저장됩니다.</p>
        {songMsg && <p className="error">{songMsg}</p>}
      </>}
      {slider(EQ_DB)}
      {choice(EQ_LOW)}
    </>}
    {MAIN.map(slider)}
    <details><summary>세부 설정</summary>
      {MORE.map(slider)}
      {NAV.map(choice)}
    </details>

    <details><summary>문제가 생겼을 때 보는 기록</summary>
      <ol className="log">{log.map((l, i) => <li key={i}>{l}</li>)}</ol>
    </details>
  </main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
