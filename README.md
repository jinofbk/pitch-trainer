# pitch-trainer

운전하면서 틀어 두는 청음 연습 웹앱. 문제 → 생각할 시간 → 정답 음성 → 다시 들려줌이 끝없이 이어진다.
계이름(조 안에서), 음정, 코드, 선율 네 종류. 화면과 손을 쓰지 않는다.

- 주소: https://jinofbk.com/pitch-trainer/ (`main` 에 푸시하면 GitHub Pages 로 배포)
- 개발: `npm ci` → `npm run dev`
- 검사: `npm test` (문제 생성 자체 검사)
- 소리 재료 다시 만들기: `uv run --with edge-tts python tools/make_assets.py`

## 상태

### 어디까지 됐나
| 단위 | 내용 | 확인 |
|---|---|---|
| 배포본 (833fb89 까지) | 덩어리를 WAV로 구워 재생, 끝나기 0.6초 전에 두 번째 오디오 태그로 넘기기, 기록, 생각·쉬는 시간 슬라이더 | 833fb89 배포 성공, 실제 주소가 새 빌드로 바뀐 것 확인(2026-11-29) |
| 세부 설정 (이 README 와 같은 커밋) | "세부 설정" 접기: 선율 음 길이·음 개수·한 조 문제 수·피아노 크기 | `npm test` → `gen ok` |
- 소리 재료(`public/*.opus`, `voice.json`)와 `tools/make_assets.py`는 같은 커밋(08851c2)이라 재료가 생성기보다 낡지 않았다.
- `npx tsc --noEmit` 은 오류 59개(2026-11-29). 전부 타입 패키지가 없어서 나는 것이다: `src/main.tsx` 56개(`@types/react`·`@types/react-dom` 없음), `src/gen.test.ts` 3개(`@types/node` 없음, `.ts` 확장자 import). `src/gen.ts`·`src/render.ts` 는 0개. 빌드(`vite build`)는 타입 검사를 하지 않는다.
- 미확인: 세부 설정이 폰에서 동작하는지.

### 다음
- 세부 설정을 폰에서 확인한다.

### 하면 안 되는 것
- 다음 덩어리를 지금 것이 끝난 뒤에(`onended`) 트는 방식으로 되돌리지 않는다. 화면이 꺼진 폰에서 세 번째 넘기기에 멈췄다.
- `LO`·`HI`·`SLOT`은 `tools/make_assets.py`, `src/render.ts`, `src/gen.test.ts`에서 같아야 한다. 바꾸면 `make_assets.py`로 `public/`을 다시 만든다.
- 낱말 id는 파일 이름이 되므로 대소문자만 다른 id를 쓰지 않는다.
- 손으로 고친 자리: 없음.
