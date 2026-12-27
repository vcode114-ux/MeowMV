import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DIRS, abs, rel, safeName, uniquePath, isInside } from './paths.js';
import { runFFmpeg, runRaw, ffmpegPath, detectHardwareEncoders } from './ffmpeg.js';
import { parseLyricsFile, buildAss } from './lyrics.js';
import { resolveFont } from './fonts.js';

const FONT_MAP = {
  'Microsoft YaHei': {
    family: 'Microsoft YaHei',
    regular: 'C:\\Windows\\Fonts\\msyh.ttc',
    bold: 'C:\\Windows\\Fonts\\msyhbd.ttc',
  },
  'SimHei': {
    family: 'SimHei',
    regular: 'C:\\Windows\\Fonts\\simhei.ttf',
    bold: 'C:\\Windows\\Fonts\\simhei.ttf',
  },
  'Noto Sans SC': {
    family: 'Noto Sans SC',
    regular: 'C:\\Windows\\Fonts\\NotoSansSC-VF.ttf',
    bold: 'C:\\Windows\\Fonts\\NotoSansSC-VF.ttf',
  },
  'SimSun': {
    family: 'SimSun',
    regular: 'C:\\Windows\\Fonts\\simsun.ttc',
    bold: 'C:\\Windows\\Fonts\\simsun.ttc',
  },
};

function even(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function resolveLayout(settings, width, height, scale = 1, opts = {}) {
  const W = width;
  const H = height;
  const portrait = H > W * 1.05;
  const player = settings.layout === 'player' && W > H * 1.05;
  const playerFallback = settings.layout === 'player' && !player;
  const split = settings.layout === 'split' && W > H * 1.05;
  const coverVisible = Boolean(settings.cover.show);
  const coverSize = player
    ? Math.round(H * 0.58)
    : split
      ? Math.round(H * 0.54)
      : Math.round(Math.min(W, H) * settings.cover.size);
  const coverX = player
    ? Math.round(W * 0.055)
    : split
      ? Math.round(W * 0.09)
      : Math.round((W - coverSize) / 2 + (settings.cover.x || 0) * W);
  let coverY = player
    ? Math.round(H * 0.1)
    : split
      ? Math.round((H - coverSize) / 2)
      : Math.round(H * settings.cover.y);
  const titleSize = Math.max(12, Math.round(settings.title.size * scale));
  const artistSize = Math.max(10, Math.round(settings.artist.size * scale));
  const lyricSize = Math.max(12, Math.round(settings.lyrics.size * scale));
  const hasTranslation = Boolean(settings.lyrics.translation && opts.hasTranslation);
  const transSize = Math.max(10, Math.round(lyricSize * (Number(settings.lyrics.translationSize) || 30) / 56));
  const transGap = hasTranslation ? Math.round(transSize * 1.7) : 0;

  let titleY;
  let artistY;
  let titleLeft;
  let titleRight;
  let titleAlign;
  let lyricLeft;
  let lyricRight;
  let lyricBottom;
  let lyricAlign;

  if (player) {
    titleY = coverY + coverSize + Math.round(H * 0.055);
    artistY = titleY + Math.round(titleSize * 1.12) + Math.max(2, Math.round(8 * scale));
    titleLeft = coverX;
    titleRight = Math.max(0, W - (coverX + coverSize));
    titleAlign = 'left';
    lyricLeft = Math.round(W * 0.55);
    lyricRight = Math.round(W * 0.045);
    lyricBottom = Math.round(H * 0.5);
    lyricAlign = 'left';
  } else if (split) {
    titleY = Math.round(H * 0.3);
    artistY = Math.round(H * 0.4);
    titleLeft = Math.round(W * 0.56);
    titleRight = Math.round(W * 0.06);
    titleAlign = 'left';
    lyricLeft = Math.round(W * 0.56);
    lyricRight = Math.round(W * 0.06);
    lyricBottom = Math.round(H * 0.88);
    lyricAlign = 'left';
  } else {
    const lyricWidth = Math.round(W * (playerFallback ? 0.82 : settings.lyrics.width));
    lyricLeft = Math.round((W - lyricWidth) / 2);
    lyricRight = lyricLeft;
    lyricBottom = Math.round(H * (playerFallback ? 0.84 : settings.lyrics.y));
    lyricAlign = playerFallback ? 'center' : settings.lyrics.align;
    const lyricTop = settings.lyrics.show
      ? Math.max(0, lyricBottom - Math.round(lyricSize * 3.2))
      : Math.round(H * 0.9);
    const anchor = coverVisible ? coverY + coverSize : Math.round(H * 0.12);
    const blockGap = Math.max(2, Math.round(6 * scale));
    const blockHeight = Math.round(titleSize * 1.1) + blockGap + artistSize;
    const edgeGap = Math.max(4, Math.round(8 * scale));
    let areaTop = anchor + Math.max(4, Math.round(H * 0.014));
    let areaBottom = Math.max(areaTop, lyricTop - edgeGap);
    if (coverVisible && areaBottom - areaTop < blockHeight) {
      const deficit = blockHeight - (areaBottom - areaTop);
      const nextCoverY = Math.max(0, coverY - deficit);
      if (nextCoverY < coverY) {
        coverY = nextCoverY;
        areaTop = coverY + coverSize + Math.max(4, Math.round(H * 0.014));
        areaBottom = Math.max(areaTop, lyricTop - edgeGap);
      }
    }
    if (settings.title.autoY) {
      const slack = Math.max(0, areaBottom - areaTop - blockHeight);
      titleY = settings.artist.autoY
        ? Math.round(areaTop + slack * 0.32)
        : Math.min(Math.round(H * 0.88), areaTop);
    } else {
      titleY = Math.round(H * settings.title.y);
    }
    if (settings.artist.autoY) {
      artistY = settings.title.autoY
        ? titleY + Math.round(titleSize * 1.1) + blockGap
        : Math.min(Math.round(H * 0.94), titleY + Math.round(titleSize * 1.1) + blockGap);
    } else {
      artistY = Math.round(H * settings.artist.y);
    }
    titleAlign = playerFallback ? 'center' : settings.title.align;
    titleLeft = Math.round(W * 0.08);
    titleRight = Math.round(W * 0.08);
    if (playerFallback) {
      titleY = Math.round(coverY + coverSize + H * 0.035);
      artistY = titleY + Math.round(titleSize * 1.1) + blockGap;
    }
  }

  const visHeight = Math.max(12, Math.round(H * settings.visualizer.height));
  const visBottom = Math.round(H * settings.visualizer.y);
  const visTop = Math.max(0, Math.min(H - visHeight, visBottom - visHeight));
  const progressHeight = Math.max(1, Math.round(settings.progress.height * scale));

  return {
    width: W,
    height: H,
    scale,
    portrait,
    split,
    player,
    playerX: lyricLeft,
    playerWidth: Math.max(0, W - lyricLeft - lyricRight),
    playerCenterY: Math.round(H * 0.5),
    playerRows: 7,
    playerRowHeight: Math.max(24, Math.round(lyricSize * 2.8)),
    coverVisible,
    coverSize,
    coverX,
    coverY,
    coverRadius: Math.max(0, Math.round(settings.cover.radius * scale)),
    titleSize,
    titleY,
    titleLeft,
    titleRight,
    titleAlign,
    artistSize,
    artistY,
    lyricSize,
    lyricLeft,
    lyricRight,
    lyricBottom,
    lyricAlign,
    lyricReserve: Math.round(lyricSize * 3.2),
    visHeight,
    visTop,
    progressHeight,
    duration: 0,
    previewStart: 0,
  };
}

export function previewWindow(song, lyrics) {
  const total = Math.max(0.5, song.duration || 0);
  const first = lyrics?.lines?.find((l) => l.text)?.start || 0;
  let start = Math.max(0, Math.min(first - 0.8, 30));
  const duration = Math.min(8, total);
  if (start + duration > total) start = Math.max(0, total - duration);
  return { start: Math.round(start * 100) / 100, duration: Math.round(duration * 100) / 100 };
}

export function exportWindow(song, settings) {
  const total = Math.max(0.5, song.duration || 0);
  const start = Math.max(0, Math.min(Number(settings.audio.start) || 0, Math.max(0, total - 1)));
  let duration = Number(settings.audio.duration) > 0
    ? Math.min(Number(settings.audio.duration), total - start)
    : total - start;
  duration = Math.max(0.5, Math.round(duration * 100) / 100);
  return { start: Math.round(start * 100) / 100, duration };
}

function hex(value, fallback = 'FFFFFF') {
  const raw = String(value || '').replace('#', '').trim();
  return /^[0-9a-f]{6}$/i.test(raw) ? raw.toUpperCase() : fallback;
}

function prepareFonts(workDir, fontName, prefix = '') {
  const resolved = resolveFont(fontName);
  const font = resolved
    ? { family: resolved.family, regular: resolved.regular, bold: resolved.bold }
    : (FONT_MAP[fontName] || FONT_MAP['Microsoft YaHei']);
  const dir = path.join(workDir, 'fonts');
  fs.mkdirSync(dir, { recursive: true });
  const regularExt = path.extname(font.regular) || '.ttf';
  const boldExt = path.extname(font.bold) || regularExt;
  const regularName = `${prefix}font${regularExt}`;
  const boldName = `${prefix}font-bold${boldExt}`;
  try {
    if (fs.existsSync(font.regular)) fs.copyFileSync(font.regular, path.join(dir, regularName));
    if (fs.existsSync(font.bold)) fs.copyFileSync(font.bold, path.join(dir, boldName));
  } catch {
    // fall back to system lookup
  }
  return {
    family: font.family,
    regular: `fonts/${regularName}`,
    bold: `fonts/${boldName}`,
    hasRegular: fs.existsSync(path.join(dir, regularName)),
    hasBold: fs.existsSync(path.join(dir, boldName)),
  };
}

function writeText(file, value) {
  fs.writeFileSync(file, String(value ?? '').replace(/\r?\n/g, ' ').trim(), 'utf8');
}

function overlayPosition(layout, motion, shadow = false) {
  const { coverX, coverY, coverSize } = layout;
  let x;
  let y;
  if (motion === 'vinyl') {
    const cx = coverX + coverSize / 2;
    const cy = coverY + coverSize / 2;
    x = `${cx}-w/2`;
    y = `${cy}-h/2`;
  } else {
    x = String(coverX);
    y = motion === 'float'
      ? `${coverY}+sin(t*0.9)*${Math.max(2, Math.round(coverSize * 0.012))}`
      : String(coverY);
  }
  if (shadow) {
    if (motion === 'vinyl') {
      x = `${coverX + coverSize / 2 + 9}-w/2`;
      y = `${coverY + coverSize / 2 + 13}-h/2`;
    } else if (motion === 'float') {
      x = `${coverX + 10}`;
      y = `${coverY + 13}+sin(t*0.9)*${Math.max(2, Math.round(coverSize * 0.012))}`;
    } else {
      x = String(coverX + 10);
      y = String(coverY + 13);
    }
  }
  return { x, y };
}

function drawtextAlignX(align, layout) {
  if (align === 'left') return String(layout.titleLeft);
  if (align === 'right') return `w-text_w-${layout.titleRight}`;
  return '(w-text_w)/2';
}

function buildFilterGraph({ settings, layout, duration, hasLyrics, imageInput = 1, coverInput = 1, baseReady = false, baseOnly = false }) {
  const W = layout.width;
  const H = layout.height;
  const scale = layout.scale;
  const fps = settings.output.fps;
  const parts = [];
  let base = '';
  let serial = 0;
  const next = (prefix) => `${prefix}${serial += 1}`;

  if (baseReady) {
    parts.push('[1:v]null[basein]');
    base = 'basein';
  } else {
    const bgMode = settings.background.mode;
    if (bgMode === 'blur' || bgMode === 'full') {
      const bw = Math.ceil(W * 1.08);
      const bh = Math.ceil(H * 1.08);
      const blur = Math.max(0, Math.round(settings.background.blur * scale));
      const dim = Math.min(0.9, Math.max(0, Number(settings.background.dim) || 0));
      const sat = Math.max(0, Number(settings.background.saturation) || 1);
      // 背景只需要“糊”的观感：在半分辨率上模糊再放大，比在 1080p 上做大半径
      // boxblur 快很多，画面差异几乎看不出来。
      const smallW = Math.max(2, Math.ceil(bw / 2));
      const smallH = Math.max(2, Math.ceil(bh / 2));
      const blurFilter = blur > 0 ? `,boxblur=${Math.max(1, Math.round(blur / 2))}:1` : '';
      parts.push(`[${imageInput}:v]scale=${smallW}:${smallH}:force_original_aspect_ratio=increase,crop=${smallW}:${smallH}${blurFilter},scale=${W}:${H}:flags=bilinear,eq=brightness=-${dim.toFixed(3)}:saturation=${sat.toFixed(3)}[bg]`);
      base = 'bg';
    } else {
      parts.push(`color=c=0x${hex(settings.background.color, '0B0812')}:s=${W}x${H}:r=${fps}:d=${duration}[bg]`);
      base = 'bg';
    }

    if (settings.cover.show) {
      const csize = layout.coverSize;
      const radius = settings.cover.shape === 'circle'
        ? Math.round(csize / 2)
        : Math.min(Math.round(layout.coverRadius), Math.round(csize / 2));
      parts.push(coverInput === 2
        ? '[2:v]format=rgba[cover0]'
        : `[${coverInput}:v]scale=${csize}:${csize}:force_original_aspect_ratio=increase,crop=${csize}:${csize},format=rgba[cover0]`);
      let shapeLabel = 'cover0';
      if (coverInput !== 2 && settings.cover.shape !== 'square' && radius > 0) {
        shapeLabel = 'cover1';
        parts.push(`[cover0]geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(pow(max(abs(X-W/2)-(W/2-${radius}),0),2)+pow(max(abs(Y-H/2)-(H/2-${radius}),0),2),${radius * radius}),255,0)'[cover1]`);
      }
      let motionLabel = shapeLabel;
      if (settings.cover.motion === 'vinyl') {
        motionLabel = next('coverm');
        parts.push(`[${shapeLabel}]rotate='2*PI*t/12':c=black@0:ow=rotw(iw):oh=roth(ih)[${motionLabel}]`);
      } else if (settings.cover.motion === 'zoom') {
        motionLabel = next('coverz');
        parts.push(`[${shapeLabel}]zoompan=z='min(zoom+0.00018,1.06)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${csize}x${csize}:fps=${fps}[${motionLabel}]`);
      }

      const shadow = Number(settings.cover.shadow) || 0;
      if (shadow > 0.01) {
        const fg = next('fg');
        const sh = next('sh');
        parts.push(`[${motionLabel}]split=2[${fg}][${sh}]`);
        const alpha = Math.max(0.06, Math.min(0.8, shadow * 0.9)).toFixed(2);
        const blur = Math.max(4, Math.round((6 + shadow * 26) * scale));
        parts.push(`[${sh}]lutrgb=r=0:g=0:b=0,colorchannelmixer=aa=${alpha},boxblur=${blur}:2[shadow]`);
        const shadowPos = overlayPosition(layout, settings.cover.motion, true);
        const outShadow = next('bs');
        parts.push(`[${base}][shadow]overlay=x=${shadowPos.x}:y=${shadowPos.y}[${outShadow}]`);
        base = outShadow;
        const fgPos = overlayPosition(layout, settings.cover.motion, false);
        const outCover = next('bc');
        parts.push(`[${base}][${fg}]overlay=x=${fgPos.x}:y=${fgPos.y}[${outCover}]`);
        base = outCover;
      } else {
        const fgPos = overlayPosition(layout, settings.cover.motion, false);
        const outCover = next('bc');
        parts.push(`[${base}][${motionLabel}]overlay=x=${fgPos.x}:y=${fgPos.y}[${outCover}]`);
        base = outCover;
      }
    }

    const vignette = Math.max(0, Math.min(1, Number(settings.overlay.vignette) || 0));
    if (vignette > 0.01) {
      const out = next('vig');
      const angle = (Math.PI / (2.4 + (1 - vignette) * 3.4)).toFixed(4);
      parts.push(`[${base}]vignette=angle=${angle}[${out}]`);
      base = out;
    }
  }

  const grain = Math.max(0, Math.min(24, Number(settings.overlay.grain) || 0));
  if (!baseReady && grain > 0.01) {
    const out = next('grain');
    parts.push(`[${base}]noise=alls=${Math.round(grain)}:allf=t+u[${out}]`);
    base = out;
  }

  if (!baseOnly && settings.visualizer.type !== 'none') {
    const visH = layout.visHeight;
    const visColor = `0x${hex(settings.visualizer.color, 'FF6E9A')}`;
    const opacity = Math.max(0, Math.min(1, Number(settings.visualizer.opacity) || 0.55));
    // 波形用低分辨率绘制再放大，避免 showwaves 把上千个采样点挤成
    // 一串“小圆环”；网页 canvas 本身就是 128 点折线，观感也更接近。
    const visW = Math.max(256, Math.round(W / 4));
    const rgb = visColor.slice(2);
    const r = parseInt(rgb.slice(0, 2), 16);
    const g = parseInt(rgb.slice(2, 4), 16);
    const b = parseInt(rgb.slice(4, 6), 16);
    const waveInput = next('visraw');
    // showwaves/showfreqs 直接把彩色画进 YUV 会产生蓝边；这里只取它的
    // alpha 作为遮罩，再用纯色 alphamerge，颜色和网页预览一致。
    if (settings.visualizer.type === 'bars') {
      parts.push(`[0:a]showfreqs=s=${visW}x${visH}:mode=bar:ascale=log:fscale=log:colors=white:win_size=2048:rate=${fps},format=rgba,alphaextract[${waveInput}]`);
    } else {
      parts.push(`[0:a]showwaves=s=${visW}x${visH}:mode=line:colors=white:scale=sqrt:rate=${fps},format=rgba,alphaextract[${waveInput}]`);
    }
    const colorInput = next('viscolor');
    const merged = next('vism');
    parts.push(`color=c=${visColor}:s=${visW}x${visH}:r=${fps}:d=${duration.toFixed(3)},format=rgba[${colorInput}]`);
    parts.push(`[${colorInput}][${waveInput}]alphamerge[${merged}]`);

    const layers = settings.visualizer.type === 'bars'
      ? [{ blur: 0, alpha: 2 }]
      : [
        { blur: Math.max(2, Math.round(visH * 0.16)), alpha: 2 },
        { blur: Math.max(1, Math.round(visH * 0.05)), alpha: 4 },
        { blur: 1, alpha: 8 },
      ];
    const split = next('vissplit');
    parts.push(`[${merged}]split=${layers.length}[${Array.from({ length: layers.length }, (_, i) => `${split}${i}`).join('][')}]`);
    for (let i = 0; i < layers.length; i += 1) {
      const pad = next('visp');
      const chips = [];
      if (layers[i].blur > 0) chips.push(`boxblur=${layers[i].blur}:2`);
      for (let j = 0; j < Math.log2(layers[i].alpha); j += 1) chips.push('colorchannelmixer=aa=2');
      const pre = chips.length ? `${chips.join(',')},` : '';
      parts.push(`[${split}${i}]${pre}scale=${W}:${visH}:flags=bilinear,pad=${W}:${H}:0:${layout.visTop}:color=black@0[${pad}]`);
      const baseRgba = next('brgba');
      parts.push(`[${base}]format=rgba[${baseRgba}]`);
      const out = next('vov');
      parts.push(`[${baseRgba}][${pad}]overlay=0:0:format=auto:shortest=1[${out}]`);
      base = out;
    }
  }

  if (!baseReady) {
    if (settings.title.show) {
      if (settings.title.accentLine !== false) {
        const accent = `0x${hex(settings.background.accent, 'FF6E9A')}`;
        const lineW = Math.max(18, Math.round(40 * scale));
        const lineX = layout.titleAlign === 'left'
          ? layout.titleLeft
          : layout.titleAlign === 'right'
            ? W - layout.titleRight - lineW
            : Math.round((W - lineW) / 2);
        const out = next('accent');
        parts.push(`[${base}]drawbox=x=${lineX}:y=${Math.max(0, layout.titleY - Math.round(16 * scale))}:w=${lineW}:h=${Math.max(1, Math.round(3 * scale))}:color=${accent}@0.9:t=fill[${out}]`);
        base = out;
      }
      const out = next('title');
      parts.push(`[${base}]drawtext=fontfile=${layout.titleFont?.bold || 'fonts/font-bold.ttf'}:textfile=title.txt:fontsize=${layout.titleSize}:fontcolor=0x${hex(settings.title.color, 'FFFFFF')}:x=${drawtextAlignX(layout.titleAlign, layout)}:y=${layout.titleY}:shadowcolor=0x000000@0.5:shadowx=0:shadowy=${Math.max(1, Math.round(4 * scale))}[${out}]`);
      base = out;
    }

    if (settings.artist.show) {
      const out = next('artist');
      parts.push(`[${base}]drawtext=fontfile=${layout.titleFont?.regular || 'fonts/font.ttf'}:textfile=artist.txt:fontsize=${layout.artistSize}:fontcolor=0x${hex(settings.artist.color, 'D9D5E8')}:x=${drawtextAlignX(layout.titleAlign, layout)}:y=${layout.artistY}:shadowcolor=0x000000@0.35:shadowx=0:shadowy=${Math.max(1, Math.round(2 * scale))}[${out}]`);
      base = out;
    }

    if (settings.overlay.cornerTextShow) {
      const out = next('corner');
      parts.push(`[${base}]drawtext=fontfile=${layout.titleFont?.regular || 'fonts/font.ttf'}:textfile=corner.txt:fontsize=${Math.max(10, Math.round(18 * scale))}:fontcolor=0xFFFFFF@0.42:x=${Math.max(12, Math.round(44 * scale))}:y=${Math.max(10, Math.round(34 * scale))}[${out}]`);
      base = out;
    }
  }

  if (baseOnly) {
    parts.push(`[${base}]format=yuv420p[baseout]`);
    return parts.join(';\n');
  }

  if (settings.lyrics.show) {
    if (hasLyrics) {
      const out = next('lyrics');
      parts.push(`[${base}]ass=lyrics.ass:fontsdir=fonts[${out}]`);
      base = out;
    } else {
      const out = next('instr');
      const fontsize = layout.lyricSize;
      parts.push(`[${base}]drawtext=fontfile=${layout.titleFont?.regular || 'fonts/font.ttf'}:textfile=instrumental.txt:fontsize=${fontsize}:fontcolor=0x${hex(settings.lyrics.color, 'FFFFFF')}:x=(w-text_w)/2:y=${Math.max(0, layout.lyricBottom - Math.round(fontsize * 1.1))}:shadowcolor=0x000000@0.4:shadowx=0:shadowy=2[${out}]`);
      base = out;
    }
  }

  if (settings.progress.show) {
    const ph = layout.progressHeight;
    const barY = Math.max(0, H - ph);
    const out0 = next('pbar');
    parts.push(`[${base}]drawbox=x=0:y=${barY}:w=${W}:h=${ph}:color=0xFFFFFF@0.14:t=fill[${out0}]`);
    base = out0;
    const accent = `0x${hex(settings.progress.color, 'FF6E9A')}`;
    const opacity = Math.max(0.2, Math.min(1, Number(settings.progress.opacity) || 0.9));
    // 完整色条从左侧滑入，只露出 x>=0 的部分：可见宽度 = W*t/duration。
    // 一个 overlay 就能逐帧平滑增长，比 100 个 drawbox 更快也更顺。
    const barIn = next('barin');
    parts.push(`color=c=${accent}@${opacity.toFixed(2)}:s=${W}x${ph}:r=${fps}:d=${duration.toFixed(3)},format=rgba[${barIn}]`);
    const out = next('p');
    parts.push(`[${base}][${barIn}]overlay=x='-${W}+${W}*t/${duration.toFixed(3)}':y=${barY}:shortest=1:format=auto[${out}]`);
    base = out;
  }

  const fadeIn = Math.min(0.7, duration * 0.2);
  const fadeOut = Math.min(0.7, duration * 0.2);
  parts.push(`[${base}]fade=t=in:st=0:d=${fadeIn.toFixed(2)},fade=t=out:st=${Math.max(0, duration - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)},format=yuv420p[vout]`);
  return parts.join(';\n');
}

export async function renderSong({ song, template, mode = 'export', jobId, onProgress, signal, previewStart = null, index = 1, outputDir = '' }) {
  const settings = template.settings;
  const designW = Number(settings.output.width);
  const designH = Number(settings.output.height);
  const preview = mode === 'preview';
  let W = even(designW);
  let H = even(designH);
  if (preview) {
    W = even(designW * 0.5);
    H = even((designH * W) / designW);
  }
  // Layout sizes are authored against a 1080px short side. Scale them with
  // the actual canvas so 720p / 4K / square outputs keep the same proportions.
  const scale = Math.min(W, H) / 1080;

  const lyrics = song.lyrics
    ? parseLyricsFile(abs(song.lyrics), song.duration)
    : { lines: [], format: 'empty', meta: {} };
  let win;
  if (preview) {
    const auto = previewWindow(song, lyrics);
    const start = previewStart != null
      ? Math.max(0, Math.min(Number(previewStart) || 0, Math.max(0, (song.duration || 1) - 0.5)))
      : auto.start;
    win = { start, duration: Math.min(8, Math.max(0.5, (song.duration || 1) - start)) };
  } else {
    win = exportWindow(song, settings);
  }
  win.duration = Math.max(0.5, Math.min(win.duration, Math.max(0.5, song.duration - win.start)));

  const hasTranslation = Boolean(lyrics.lines?.some((line) => line.translation));
  const layout = resolveLayout(settings, W, H, scale, { hasTranslation });
  layout.duration = win.duration;
  layout.previewStart = win.start;

  const workDir = path.join(DIRS.cache, `render-${jobId || Date.now()}`);
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  const fonts = prepareFonts(workDir, settings.lyrics.font, 'main-');
  layout.titleFont = fonts;
  layout.lyricFontFamily = fonts.family;
  const translationFontName = settings.lyrics.translationFont || settings.lyrics.font;
  const translationFonts = prepareFonts(workDir, translationFontName, 'trans-');
  layout.translationFontFamily = translationFonts.family;
  layout.workDir = workDir;

  const title = settings.title.uppercase ? String(song.title || '').toUpperCase() : String(song.title || '');
  const artist = settings.artist.uppercase ? String(song.artist || '').toUpperCase() : String(song.artist || '');
  writeText(path.join(workDir, 'title.txt'), title || '未命名');
  writeText(path.join(workDir, 'artist.txt'), artist || '未知艺人');
  writeText(path.join(workDir, 'corner.txt'), settings.overlay.cornerText || 'MEOW MOTION');
  writeText(path.join(workDir, 'instrumental.txt'), '纯音乐 · INSTRUMENTAL');

  const hasLyrics = Boolean(settings.lyrics.show && lyrics.lines?.length);
  if (hasLyrics) {
    const ass = buildAss(lyrics, settings, layout);
    fs.writeFileSync(path.join(workDir, 'lyrics.ass'), ass.ass, 'utf8');
  }

  // 静态底图：背景 + 封面 + 阴影 + 暗角只渲染一次，成片时每帧只叠
  // 可视化器/标题/歌词/进度。圆形封面的 geq 和整张背景的模糊都不再逐帧跑。
  const canStaticBase = settings.cover.motion === 'none'
    && Number(settings.overlay.grain || 0) <= 0.01;
  let baseReady = false;
  let baseStill = '';
  if (canStaticBase) {
    baseStill = path.join(workDir, 'base.png');
    const baseGraph = buildFilterGraph({
      settings,
      layout,
      duration: 1,
      hasLyrics: false,
      imageInput: 0,
      coverInput: 0,
      baseOnly: true,
    });
    fs.writeFileSync(path.join(workDir, 'base-filters.txt'), baseGraph, 'utf8');
    try {
      const result = await runRaw(ffmpegPath(), [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', abs(song.cover),
        '-/filter_complex', 'base-filters.txt',
        '-map', '[baseout]', '-frames:v', '1', baseStill,
      ], { cwd: workDir, timeout: 60000 });
      baseReady = result.code === 0 && fs.existsSync(baseStill) && fs.statSync(baseStill).size > 0;
    } catch {
      baseReady = false;
    }
  }

  // 有动效/颗粒时不能预合成，仍只预渲染圆角 alpha，避免逐帧 geq。
  let coverInput = 1;
  let roundedStill = '';
  if (!baseReady && settings.cover.show && settings.cover.shape !== 'square') {
    const csize = layout.coverSize;
    const radius = settings.cover.shape === 'circle'
      ? Math.round(csize / 2)
      : Math.min(Math.round(layout.coverRadius), Math.round(csize / 2));
    if (radius > 0) {
      roundedStill = path.join(workDir, 'cover-rounded.png');
      const roundFilter = `scale=${csize}:${csize}:force_original_aspect_ratio=increase,crop=${csize}:${csize},format=rgba,`
        + `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(pow(max(abs(X-W/2)-(W/2-${radius}),0),2)+pow(max(abs(Y-H/2)-(H/2-${radius}),0),2),${radius * radius}),255,0)'`;
      try {
        const result = await runRaw(ffmpegPath(), [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-i', abs(song.cover), '-vf', roundFilter, '-frames:v', '1', roundedStill,
        ], { cwd: workDir, timeout: 30000 });
        if (result.code === 0 && fs.existsSync(roundedStill) && fs.statSync(roundedStill).size > 0) {
          coverInput = 2;
        }
      } catch {
        coverInput = 1;
      }
    }
  }

  const filterGraph = buildFilterGraph({
    settings,
    layout,
    duration: win.duration,
    hasLyrics,
    coverInput,
    baseReady,
  });
  fs.writeFileSync(path.join(workDir, 'filters.txt'), filterGraph, 'utf8');

  const outDir = preview ? DIRS.previews : (outputDir ? path.resolve(outputDir) : DIRS.output);
  fs.mkdirSync(outDir, { recursive: true });
  // Some Windows security setups allow Node to write a drive but deny the
  // bundled ffmpeg binary (observed on E:). Render outside the workspace to a
  // cache directory first, then let Node copy the finished file into place.
  const stageOutside = !preview && Boolean(outputDir) && !isInside(outDir, ROOT);
  const renderDir = stageOutside ? path.join(workDir, 'export') : outDir;
  fs.mkdirSync(renderDir, { recursive: true });
  let filename;
  if (preview) {
    filename = `preview-${song.id}-${Date.now()}.mp4`;
  } else {
    const pattern = settings.output.filename || '{artist} - {title}';
    const raw = pattern
      .replaceAll('{artist}', song.artist || '未知艺人')
      .replaceAll('{title}', song.title || '未命名')
      .replaceAll('{album}', song.album || '')
      .replaceAll('{index}', String(index).padStart(2, '0'))
      .replaceAll('{date}', new Date().toISOString().slice(0, 10))
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const base = safeName(raw || `${song.artist} - ${song.title}`, 'music-video');
    filename = `${base.replace(/\.mp4$/i, '')}.mp4`;
  }
  const outFile = uniquePath(renderDir, filename);

  const baseArgs = ['-y'];
  if (win.start > 0) baseArgs.push('-ss', String(win.start));
  baseArgs.push('-i', abs(song.audio));
  if (baseReady) {
    baseArgs.push('-loop', '1', '-framerate', String(settings.output.fps), '-t', String(win.duration), '-i', baseStill);
  } else {
    baseArgs.push('-loop', '1', '-framerate', String(settings.output.fps), '-t', String(win.duration));
    baseArgs.push('-i', abs(song.cover));
    if (coverInput === 2) {
      baseArgs.push('-loop', '1', '-framerate', String(settings.output.fps), '-t', String(win.duration), '-i', roundedStill);
    }
  }
  baseArgs.push('-/filter_complex', 'filters.txt');
  baseArgs.push('-map', '[vout]', '-map', '0:a:0');
  baseArgs.push('-t', String(win.duration), '-r', String(settings.output.fps));

  const audioArgs = ['-c:a', 'aac', '-b:a', preview ? '192k' : settings.output.audioBitrate];
  const af = [];
  const fadeIn = Number(settings.audio.fadeIn) || 0;
  const fadeOut = Number(settings.audio.fadeOut) || 0;
  if (fadeIn > 0) af.push(`afade=t=in:st=0:d=${Math.min(fadeIn, win.duration).toFixed(2)}`);
  if (fadeOut > 0) af.push(`afade=t=out:st=${Math.max(0, win.duration - fadeOut).toFixed(2)}:d=${Math.min(fadeOut, win.duration).toFixed(2)}`);
  if (settings.audio.normalize) af.push('loudnorm=I=-14:TP=-1.5:LRA=11');
  if (af.length) audioArgs.push('-af', af.join(','));
  audioArgs.push('-movflags', '+faststart');

  const encoderArgs = (encoder) => {
    if (encoder === 'nvenc') {
      const preset = {
        ultrafast: 'p1', veryfast: 'p2', fast: 'p3', medium: 'p4', slow: 'p5',
      }[preview ? 'ultrafast' : settings.output.preset] || 'p4';
      return [
        '-c:v', 'h264_nvenc',
        '-preset', preset,
        '-tune', 'hq',
        '-rc', 'vbr',
        '-cq', String(preview ? 27 : Math.max(12, Math.min(34, Number(settings.output.crf) || 20))),
        '-b:v', '0',
        '-pix_fmt', 'yuv420p',
      ];
    }
    if (encoder === 'qsv') {
      return [
        '-c:v', 'h264_qsv',
        '-preset', 'veryfast',
        '-global_quality', String(Math.max(1, Math.min(51, Math.round(Number(settings.output.crf) * 1.1 + 2)))),
        '-look_ahead', '0',
        '-pix_fmt', 'yuv420p',
      ];
    }
    return [
      '-c:v', 'libx264',
      '-preset', preview ? 'ultrafast' : settings.output.preset,
      '-crf', String(preview ? 27 : settings.output.crf),
      '-pix_fmt', 'yuv420p',
    ];
  };

  // 预览始终用 CPU x264（短片段、最快）；导出按用户选择或自动探测结果走硬件编码。
  const requested = settings.output.encoder;
  let encoder = 'x264';
  let preflightFallback = '';
  if (!preview && ['nvenc', 'auto', 'qsv'].includes(requested)) {
    const hw = await detectHardwareEncoders();
    const target = requested === 'auto' ? 'nvenc' : requested;
    if (hw[target]?.available) {
      encoder = target;
    } else if (requested !== 'auto') {
      // 用户明确选了硬件编码器但本机不可用：直接走 CPU，并在任务里标明回退原因。
      preflightFallback = hw[target]?.reason || `${hw[target]?.label || target} 不可用`;
    }
  }
  const attempts = encoder === 'x264' ? ['x264'] : [encoder, 'x264'];
  let lastError;
  let fallbackReason = '';
  for (const attempt of attempts) {
    const args = [...baseArgs, ...encoderArgs(attempt), ...audioArgs, outFile];
    try {
      await runFFmpeg(args, {
        cwd: workDir,
        duration: win.duration,
        onProgress,
        signal,
        timeout: preview ? 240000 : 7200000,
      });
      let finalFile = outFile;
      if (stageOutside) {
        fs.mkdirSync(outDir, { recursive: true });
        finalFile = uniquePath(outDir, filename);
        await fs.promises.copyFile(outFile, finalFile);
        try { fs.rmSync(outFile, { force: true }); } catch {}
      }
      return {
        outFile: finalFile,
        rel: rel(finalFile),
        url: `/media/${encodeURI(rel(finalFile))}`,
        width: W,
        height: H,
        duration: win.duration,
        start: win.start,
        mode,
        workDir,
        encoder: attempt,
        fallbackFrom: attempt === 'x264' ? (fallbackReason ? encoder : preflightFallback ? requested : '') : '',
        fallbackReason: attempt === 'x264' ? (fallbackReason || preflightFallback) : '',
        staticBase: baseReady,
        staged: stageOutside,
      };
    } catch (err) {
      lastError = err;
      if (attempt === 'nvenc' || attempt === 'qsv') {
        // 硬件编码在个别分辨率/驱动/并发占用上会失败，自动退回 CPU，不中断批量任务。
        fallbackReason = String(err?.message || err).trim().split(/\r?\n/).slice(0, 3).join(' ').slice(0, 300);
        continue;
      }
      try {
        fs.writeFileSync(path.join(workDir, 'error.txt'), `${err.stack || err.message}\n\n${filterGraph}`, 'utf8');
      } catch {}
    }
  }
  throw lastError;
}
