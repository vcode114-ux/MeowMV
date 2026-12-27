"""Generate the bundled demo song, cover and LRC file (development helper)."""
import math
import random
import struct
import wave
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "demo"
DEMO.mkdir(parents=True, exist_ok=True)

SR = 44100
DUR = 48.0
BPM = 92.0
BEAT = 60.0 / BPM
random.seed(7)

# A minor 9 / F major 7 / C major 7 / G 6, one bar each.
CHORDS = [
    [220.00, 261.63, 329.63, 392.00, 493.88],
    [174.61, 220.00, 261.63, 329.63, 392.00],
    [130.81, 196.00, 246.94, 329.63, 392.00],
    [196.00, 246.94, 293.66, 329.63, 392.00],
]

N = int(SR * DUR)
pad_l = [0.0] * N
pad_r = [0.0] * N
bass = [0.0] * N
lead = [0.0] * N
drums = [0.0] * N


def add(buf, start, samples):
    i = int(start * SR)
    for k, v in enumerate(samples):
        j = i + k
        if 0 <= j < N:
            buf[j] += v


def pluck(freq, dur, amp):
    count = int(dur * SR)
    out = []
    for k in range(count):
        t = k / SR
        env = math.exp(-4.5 * t) * min(1.0, t / 0.012)
        s = math.sin(2 * math.pi * freq * t) + 0.35 * math.sin(4 * math.pi * freq * t)
        s += 0.12 * math.sin(6 * math.pi * freq * t)
        out.append(amp * env * s / 1.5)
    return out


def noise_burst(dur, amp, decay=18.0):
    count = int(dur * SR)
    out = []
    for k in range(count):
        t = k / SR
        out.append(amp * math.exp(-decay * t) * random.uniform(-1, 1))
    return out


def kick(dur=0.42, amp=0.7):
    count = int(dur * SR)
    out = []
    phase = 0.0
    for k in range(count):
        t = k / SR
        freq = 45 + 85 * math.exp(-18 * t)
        phase += 2 * math.pi * freq / SR
        env = math.exp(-7.0 * t)
        out.append(amp * env * math.sin(phase))
    return out


bars = int(DUR / (BEAT * 4)) + 1
for bar in range(bars):
    chord = CHORDS[bar % 4]
    bar_start = bar * BEAT * 4
    # Pad: slow, wide, detuned.
    length = BEAT * 4 + 0.8
    count = int(length * SR)
    for note in chord:
        for detune, pan in ((-0.12, 0.15), (0.0, 0.5), (0.12, 0.85)):
            f = note * (2 ** (detune / 12))
            phase = random.random() * 6.28
            for k in range(count):
                t = k / SR
                env = min(1.0, t / 0.6) * min(1.0, max(0.0, (length - t) / 0.8))
                s = math.sin(2 * math.pi * f * t + phase)
                s += 0.18 * math.sin(2 * math.pi * f * 2 * t + phase)
                v = 0.055 * env * s
                i = int(bar_start * SR) + k
                if i < N:
                    pad_l[i] += v * (1 - pan)
                    pad_r[i] += v * pan
    # Bass on beats 1 and 3.
    root = chord[0] / 2
    for b in (0, 2):
        t0 = bar_start + b * BEAT
        count = int(BEAT * 1.7 * SR)
        for k in range(count):
            t = k / SR
            env = min(1.0, t / 0.02) * math.exp(-1.7 * t)
            s = math.sin(2 * math.pi * root * t) + 0.25 * math.sin(4 * math.pi * root * t)
            i = int(t0 * SR) + k
            if i < N:
                bass[i] += 0.22 * env * s
    # Arpeggio, 8th notes.
    pattern = [0, 2, 1, 4, 2, 3, 1, 2]
    for step in range(8):
        t0 = bar_start + step * BEAT / 2
        note = chord[pattern[step] % len(chord)] * 2
        add(lead, t0, pluck(note, 0.9, 0.12 if step % 2 else 0.16))
    # Drums.
    for b in range(4):
        t0 = bar_start + b * BEAT
        add(drums, t0, kick(0.4, 0.55))
        if b in (1, 3):
            add(drums, t0, noise_burst(0.18, 0.16, 22))
        for half in (0, 0.5):
            add(drums, t0 + half * BEAT, noise_burst(0.06, 0.055, 45))

# Simple stereo widening / delay for lead.
delay = int(0.375 * SR)
for i in range(delay, N):
    lead[i] += 0.18 * lead[i - delay]

# Fade and mix.
fade = int(2.0 * SR)
for i in range(N):
    t = i / SR
    env = 1.0
    if i < fade:
        env = i / fade
    if i > N - fade:
        env = min(env, (N - i) / fade)
    l = (pad_l[i] + bass[i] + lead[i] * 0.9 + drums[i]) * env
    r = (pad_r[i] + bass[i] + lead[i] * 0.75 + drums[i] * 0.95) * env
    # Soft clip.
    pad_l[i] = math.tanh(l * 1.15) * 0.82
    pad_r[i] = math.tanh(r * 1.15) * 0.82

with wave.open(str(DEMO / "demo.wav"), "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    frames = bytearray()
    for l, r in zip(pad_l, pad_r):
        frames += struct.pack("<hh", int(l * 32767), int(r * 32767))
    wf.writeframes(frames)

# Cover art.
size = 1400
img = Image.new("RGB", (size, size), "#10131f")
px = img.load()
for y in range(size):
    for x in range(size):
        u = x / size
        v = y / size
        r = int(10 + 24 * u + 18 * v)
        g = int(18 + 10 * u + 32 * (1 - v))
        b = int(38 + 75 * (1 - u) + 28 * v)
        px[x, y] = (r, g, b)
draw = ImageDraw.Draw(img, "RGBA")
# Glow orbs.
for cx, cy, rad, color in [
    (1080, 290, 340, (255, 96, 140, 45)),
    (300, 1050, 420, (70, 190, 255, 42)),
    (760, 720, 300, (255, 194, 92, 30)),
]:
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=color)
    layer = layer.filter(ImageFilter.GaussianBlur(rad // 3))
    img = Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")
draw = ImageDraw.Draw(img, "RGBA")
# Fine grid.
for i in range(0, size, 70):
    draw.line((i, 0, i, size), fill=(255, 255, 255, 9), width=1)
    draw.line((0, i, size, i), fill=(255, 255, 255, 9), width=1)
# Rings.
for r in (250, 330, 410):
    draw.ellipse((1080 - r, 310 - r, 1080 + r, 310 + r), outline=(255, 255, 255, 18), width=2)
# Waveform.
mid = 980
for i in range(170):
    x = 120 + i * 6.7
    h = (0.25 + 0.75 * abs(math.sin(i * 0.43) * math.cos(i * 0.11))) * 95
    draw.rounded_rectangle((x, mid - h, x + 2.4, mid + h), radius=2, fill=(255, 255, 255, 55))
font_path = Path("C:/Windows/Fonts/NotoSansSC-VF.ttf")
if not font_path.exists():
    font_path = Path("C:/Windows/Fonts/msyh.ttc")
font_big = ImageFont.truetype(str(font_path), 132)
font_mid = ImageFont.truetype(str(font_path), 46)
font_small = ImageFont.truetype(str(font_path), 30)
draw.text((112, 660), "夜色信号", font=font_big, fill=(255, 255, 255, 245))
draw.text((118, 825), "MIDNIGHT SIGNAL", font=font_mid, fill=(255, 190, 205, 220))
draw.text((118, 900), "喵影演示 · DEMO TRACK", font=font_small, fill=(255, 255, 255, 150))
draw.text((118, 1190), "MEOW MOTION", font=font_small, fill=(255, 255, 255, 110))
img.save(DEMO / "demo_cover.jpg", quality=94)

lyrics = """[ti:夜色信号]
[ar:喵影演示]
[al:Demo Sessions]
[00:00.00]夜色信号
[00:05.20]城市把霓虹调成静音
[00:10.40]风从高架桥下经过
[00:15.60]我把未说出口的名字
[00:20.80]交给凌晨三点的信号
[00:26.00]如果远方也有回声
[00:31.20]就让这一秒慢慢亮起
[00:36.40]所有沉睡的街道
[00:41.60]都在等同一段旋律
[00:46.00]夜色信号
"""
(DEMO / "demo.lrc").write_text(lyrics, encoding="utf-8")
print("demo assets written to", DEMO)
