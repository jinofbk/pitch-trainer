/// <reference types="vite/client" />
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { DEFAULTS, makeChunk, type Kind, type Settings } from './gen';
import { loadAssets, renderChunk, type Assets } from './render';

const KINDS: [Kind, string][] = [['degree', '계이름'], ['interval', '음정'], ['chord', '코드'], ['melody', '선율']];
const SLIDERS: ['think' | 'rest', string, number, number][] = [['think', '생각할 시간', 1, 10], ['rest', '다음 문제까지 쉬는 시간', 0, 5]];

// ── 재생기. 화면(React)과 따로 살아 있어야 화면이 꺼져도 다음 덩어리로 넘어간다. ──
type Made = { url: string; marks: number[] };
const audio = new Audio();
audio.controls = true;
let settings = loadSettings();
let assets: Promise<Assets> | undefined;
let next: Promise<Made> | undefined; // 미리 구워 둔 다음 덩어리
let marks: number[] = [];
let count = 0; // 지금까지 튼 덩어리 수
let stale = false; // 설정이 바뀌어서 지금 덩어리를 버려야 함
let ticket = 0;
let notify = () => {};
let busy = false;
let error = '';
const log: string[] = [];

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem('settings') || '{}');
    return { kinds: { ...DEFAULTS.kinds, ...s.kinds }, think: s.think ?? DEFAULTS.think, rest: s.rest ?? DEFAULTS.rest };
  } catch {
    return DEFAULTS;
  }
}

async function make(): Promise<Made> {
  const a = await (assets ??= loadAssets().catch(e => { assets = undefined; throw e; }));
  const c = makeChunk(settings, id => a.index[id][1]);
  return { url: URL.createObjectURL(await renderChunk(c, a)), marks: c.marks };
}
const drop = (p?: Promise<Made>) => p?.then(m => URL.revokeObjectURL(m.url), () => {});

/** 다음 덩어리를 튼다. fresh 면 미리 구워 둔 것을 버리고 지금 설정으로 새로 굽는다. */
async function advance(fresh = false) {
  const mine = ++ticket;
  busy = true; error = ''; notify();
  try {
    if (fresh) { drop(next); next = undefined; }
    const m = await (next ?? make());
    if (mine !== ticket) return; // 기다리는 사이 더 새로운 요청이 들어옴
    const old = audio.src;
    audio.src = m.url;
    marks = m.marks;
    stale = false;
    next = make();
    next.catch(() => {}); // 실패는 다음 advance 에서 다시 만나 화면에 뜬다
    await audio.play();
    if (old.startsWith('blob:')) URL.revokeObjectURL(old);
    count++;
    log.unshift(`${new Date().toLocaleTimeString('ko-KR', { hour12: false })}  덩어리 ${count} 시작`);
    log.length = Math.min(log.length, 6);
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: '청음 연습', artist: `덩어리 ${count}` });
  } catch (e) {
    next = undefined;
    if (mine === ticket) error = String(e instanceof Error ? e.message : e);
  } finally {
    if (mine === ticket) { busy = false; notify(); }
  }
}

function toggle() {
  if (busy) return;
  if (!count || stale) advance(true);
  else if (audio.paused) audio.play();
  else audio.pause();
}

/** 앞(+1): 다음 문제로. 뒤(-1): 이 문제 처음으로, 막 시작했으면 앞 문제로. */
function skip(dir: 1 | -1) {
  const t = audio.currentTime;
  if (dir > 0) {
    const m = marks.find(m => m > t + 0.1);
    if (m === undefined) advance();
    else audio.currentTime = m;
  } else {
    audio.currentTime = [...marks].reverse().find(m => m < t - 1.5) ?? 0;
  }
}

function setSettings(s: Settings) {
  settings = s;
  try { localStorage.setItem('settings', JSON.stringify(s)); } catch { /* 저장 못 해도 연습은 된다 */ }
  stale = true;
  notify();
  // 슬라이더를 끄는 동안 매번 굽지 않도록 손을 뗀 뒤 한 번만 갈아탄다
  clearTimeout(restart);
  restart = setTimeout(() => { if (count && stale && !audio.paused) advance(true); }, 500);
}
let restart: ReturnType<typeof setTimeout> | undefined;

audio.onended = () => advance();
audio.onplay = audio.onpause = () => notify();
if ('mediaSession' in navigator) {
  // 차 핸들·블루투스의 다음 곡/이전 곡 버튼
  navigator.mediaSession.setActionHandler('nexttrack', () => skip(1));
  navigator.mediaSession.setActionHandler('previoustrack', () => skip(-1));
  navigator.mediaSession.setActionHandler('play', () => toggle());
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
}

// ── 화면 ──
function App() {
  const [, redraw] = useState(0);
  useEffect(() => { notify = () => redraw(x => x + 1); return () => { notify = () => {}; }; }, []);
  const playing = count > 0 && !audio.paused;

  return <main><section className="card">
    <header><div><p className="eyebrow">EAR TRAINING · HANDS FREE</p><h1>청음 연습</h1></div></header>
    <p className="sub">틀어 두면 문제 → 생각할 시간 → 정답 순서로 끝없이 나옵니다.</p>

    <button className="play primary" onClick={toggle} disabled={busy}>{busy ? '굽는 중…' : playing ? '⏸ 멈춤' : '▶ 시작'}</button>
    <div className="pair">
      <button onClick={() => skip(-1)} disabled={!count}>⏮ 다시 듣기</button>
      <button onClick={() => skip(1)} disabled={!count}>건너뛰기 ⏭</button>
    </div>
    <div ref={el => { el?.append(audio); }} className="bar" />
    {error && <p className="error">{error}</p>}

    <h2>낼 문제</h2>
    <div className="options">{KINDS.map(([k, name]) =>
      <button key={k} className={settings.kinds[k] ? 'on' : ''} aria-pressed={settings.kinds[k]}
        onClick={() => {
          const kinds = { ...settings.kinds, [k]: !settings.kinds[k] };
          if (Object.values(kinds).some(Boolean)) setSettings({ ...settings, kinds }); // 마지막 하나는 못 끈다
        }}>{name}</button>)}
    </div>
    {SLIDERS.map(([key, name, min, max]) => <label key={key} className="slider">
      <h2>{name} <b>{settings[key]}초</b></h2>
      <input type="range" min={min} max={max} step={0.5} value={settings[key]}
        onChange={e => setSettings({ ...settings, [key]: +e.target.value })} />
    </label>)}

    <p className="hint">핸들의 다음 곡 = 건너뛰기, 이전 곡 = 다시 듣기</p>
    <ol className="log">{log.map(l => <li key={l}>{l}</li>)}</ol>
  </section></main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
