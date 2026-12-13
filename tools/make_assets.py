"""public/ 의 piano.opus, voice.opus, voice.json 을 만든다. 낱말이나 음역을 바꿀 때만 다시 돌린다.

필요한 것: FluidSynth, FluidR3 GM SoundFont(Frank Wen, MIT), ffmpeg(libopus), edge-tts(인터넷).
실행: uv run --with edge-tts python tools/make_assets.py
"""
import array
import asyncio
import json
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

PUB = Path(__file__).resolve().parent.parent / "public"
FLUID = r"C:\Programming\tools\fluidsynth\bin\fluidsynth.exe"
SF2 = r"C:\Programming\Projects\guitar-transcriber\assets\FluidR3 GM2-2.SF2"
VOICE = "ko-KR-SunHiNeural"  # 다른 후보: ko-KR-InJoonNeural(남), ko-KR-HyunsuMultilingualNeural(남)

# src/render.ts 의 LO, SLOT 과 같아야 한다. 음 하나가 SLOT 초짜리 칸 하나를 차지한다.
LO, HI, SLOT, HOLD, PRE = 36, 84, 3.0, 2.2, 0.05

# id 는 파일 이름이 되므로 대소문자만 다른 id 를 쓰지 않는다(m2/M2 대신 i1/i2).
WORDS = {
    "do": "도", "re": "레", "mi": "미", "fa": "파", "sol": "솔", "la": "라", "ti": "시",
    "c": "씨", "d": "디", "e": "이", "f": "에프", "g": "지", "a": "에이", "b": "비", "sharp": "샵", "flat": "플랫",
    "i1": "단이도", "i2": "장이도", "i3": "단삼도", "i4": "장삼도", "i5": "완전사도", "i6": "증사도",
    "i7": "완전오도", "i8": "단육도", "i9": "장육도", "i10": "단칠도", "i11": "장칠도", "i12": "옥타브",
    "maj": "메이저", "min": "마이너", "dim": "디미니쉬", "aug": "오그먼트",
    "dom7": "도미넌트 세븐", "maj7": "메이저 세븐", "min7": "마이너 세븐",
    "degree": "계이름", "interval": "음정", "chord": "코드", "melody": "선율", "eq": "이큐",
    "hz100": "백 헤르츠", "hz400": "사백 헤르츠", "hz2000": "이천 헤르츠", "hz6000": "육천 헤르츠", "boost": "강함", "cut": "약함",
}


def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    return bytes(reversed(out))


def midi_bytes():
    """LO..HI 를 SLOT 초 간격으로 한 번씩 치는 MIDI. 120 bpm, 480 ppq 라서 1초 = 960 틱."""
    evs = []
    for i, n in enumerate(range(LO, HI + 1)):
        on = round((i * SLOT + PRE) * 960)
        evs += [(on, bytes([0x90, n, 96])), (on + round(HOLD * 960), bytes([0x80, n, 0]))]
    evs.sort(key=lambda e: e[0])
    trk, last = b"\x00\xff\x51\x03\x07\xa1\x20", 0
    for t, b in evs:
        trk += vlq(t - last) + b
        last = t
    trk += vlq(960) + b"\xff\x2f\x00"
    return b"MThd" + struct.pack(">IHHH", 6, 0, 1, 480) + b"MTrk" + struct.pack(">I", len(trk)) + trk


def read_wav(path):
    with wave.open(str(path)) as w:
        assert w.getsampwidth() == 2, path
        return array.array("h", w.readframes(w.getnframes())), w.getframerate(), w.getnchannels()


def to_opus(wav, out, peak, kbps):
    """소리 크기를 꼭대기 0.9 로 맞춰 모노 opus 로."""
    gain = 0.9 * 32767 / peak
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-ar", "48000",
                    "-af", f"volume={gain:.4f}", "-c:a", "libopus", "-b:a", f"{kbps}k", str(out)], check=True)


def piano(tmp):
    mid, wav = tmp / "notes.mid", tmp / "piano.wav"
    mid.write_bytes(midi_bytes())
    # 잔향·코러스를 끈다. 켜 두면 앞 음의 꼬리가 다음 칸으로 넘어간다.
    subprocess.run([FLUID, "-ni", "-q", "-R", "0", "-C", "0", "-g", "0.6", "-r", "44100",
                    "-F", str(wav), SF2, str(mid)], check=True)
    a, _, _ = read_wav(wav)
    to_opus(wav, PUB / "piano.opus", max(max(a), -min(a)), 96)


def voice(tmp):
    import edge_tts  # 음성 만들 때만 필요. 인터넷으로 Microsoft 음성 합성을 부른다.

    async def speak_all():
        for name, text in WORDS.items():
            await edge_tts.Communicate(text, VOICE).save(str(tmp / f"{name}.mp3"))

    asyncio.run(speak_all())

    sprite, index, rate = array.array("h"), {}, None
    for name in WORDS:
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp / f"{name}.mp3"),
                        "-ac", "1", "-ar", "24000", str(tmp / f"{name}.wav")], check=True)
        a, r, ch = read_wav(tmp / f"{name}.wav")
        assert ch == 1 and rate in (None, r), name
        rate = r
        loud = [i for i, v in enumerate(a) if abs(v) > 300]
        assert loud, f"{name}: 소리가 없음"
        pad = int(0.03 * r)
        clip = a[max(0, loud[0] - pad): loud[-1] + pad]
        index[name] = [round(len(sprite) / r, 3), round(len(clip) / r, 3)]
        sprite += clip + array.array("h", [0] * int(0.15 * r))

    wav = tmp / "voice.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(sprite.tobytes())
    to_opus(wav, PUB / "voice.opus", max(max(sprite), -min(sprite)), 48)
    (PUB / "voice.json").write_text(json.dumps(index), encoding="ascii")


if __name__ == "__main__":
    PUB.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        piano(Path(d))
        voice(Path(d))
    for f in sorted(PUB.iterdir()):
        print(f"{f.stat().st_size:>9,} {f.name}")
