import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Volume2, VolumeX } from 'lucide-react';

interface AlphaVideoPlayerProps {
  url: string;
  className?: string;
  alt?: string;
  loop?: boolean;
  muted?: boolean;
  maxWidth?: number;
  fullScreen?: boolean;
  onEnded?: () => void;
  onReady?: () => void;
  onLayoutDetected?: (isPackedAlpha: boolean) => void;
}

const WESSAL_STORAGE_PREFIX =
  'https://firebasestorage.googleapis.com/v0/b/wisallive-ee1d3.firebasestorage.app/o/';

export function resolveProxiedMediaUrl(rawUrl: string): string {
  if (rawUrl.startsWith(WESSAL_STORAGE_PREFIX)) {
    return `/api/storage-media?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

export interface AlphaLayout {
  rgbX: number;
  rgbY: number;
  rgbW: number;
  rgbH: number;
  alphaX: number;
  alphaY: number;
  alphaW: number;
  alphaH: number;
  /** True when the grayscale alpha matte is on the left or top instead of right/bottom. */
  alphaFirst: boolean;
}

export interface NormalizedAlphaLayout {
  rgbX: number;
  rgbY: number;
  rgbW: number;
  rgbH: number;
  alphaX: number;
  alphaY: number;
  alphaW: number;
  alphaH: number;
  alphaFirst: boolean;
}

const normalizedAlphaLayoutCache = new Map<string, NormalizedAlphaLayout>();

export function setCachedAlphaLayout(
  url: string,
  layout: AlphaLayout,
  frameW: number,
  frameH: number,
): void {
  if (!url || frameW <= 0 || frameH <= 0) return;
  normalizedAlphaLayoutCache.set(url, {
    rgbX: layout.rgbX / frameW,
    rgbY: layout.rgbY / frameH,
    rgbW: layout.rgbW / frameW,
    rgbH: layout.rgbH / frameH,
    alphaX: layout.alphaX / frameW,
    alphaY: layout.alphaY / frameH,
    alphaW: layout.alphaW / frameW,
    alphaH: layout.alphaH / frameH,
    alphaFirst: layout.alphaFirst,
  });
}

export function getCachedAlphaLayoutNormalized(url: string): NormalizedAlphaLayout | null {
  return normalizedAlphaLayoutCache.get(url) || null;
}

export function getCachedAlphaLayout(
  url: string,
  videoW: number,
  videoH: number,
): AlphaLayout | null {
  const n = normalizedAlphaLayoutCache.get(url);
  if (!n || videoW <= 0 || videoH <= 0) return null;
  return {
    rgbX: Math.round(n.rgbX * videoW),
    rgbY: Math.round(n.rgbY * videoH),
    rgbW: Math.max(1, Math.round(n.rgbW * videoW)),
    rgbH: Math.max(1, Math.round(n.rgbH * videoH)),
    alphaX: Math.round(n.alphaX * videoW),
    alphaY: Math.round(n.alphaY * videoH),
    alphaW: Math.max(1, Math.round(n.alphaW * videoW)),
    alphaH: Math.max(1, Math.round(n.alphaH * videoH)),
    alphaFirst: n.alphaFirst,
  };
}

function measureRegionStats(
  data: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  step = 2,
): { avgSat: number; maxSat: number; avgLuma: number; brightRatio: number } {
  let satSum = 0;
  let maxSat = 0;
  let lumaSum = 0;
  let brightCount = 0;
  let count = 0;

  const sx = Math.max(0, Math.floor(x0));
  const ex = Math.min(w, Math.floor(x1));
  const sy = Math.max(0, Math.floor(y0));
  const ey = Math.floor(y1);

  for (let y = sy; y < ey; y += step) {
    const rowOff = y * w * 4;
    for (let x = sx; x < ex; x += step) {
      const i = rowOff + x * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const sat = Math.abs(r - g) + Math.abs(g - b) + Math.abs(r - b);
      const luma = (r + g + b) / 3;
      satSum += sat;
      if (sat > maxSat) maxSat = sat;
      lumaSum += luma;
      if (luma > 18) brightCount++;
      count++;
    }
  }

  if (count === 0) return { avgSat: 0, maxSat: 0, avgLuma: 0, brightRatio: 0 };
  return {
    avgSat: satSum / count,
    maxSat,
    avgLuma: lumaSum / count,
    brightRatio: brightCount / count,
  };
}

function measureVerticalSeamContrast(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  seamX: number,
): number {
  if (seamX < 4 || seamX > w - 5) return 0;
  let diffSum = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(h / 48));
  for (let y = 4; y < h - 4; y += step) {
    const rowOff = y * w * 4;
    const li = rowOff + (seamX - 2) * 4;
    const ri = rowOff + (seamX + 2) * 4;
    const d =
      Math.abs(data[li] - data[ri]) +
      Math.abs(data[li + 1] - data[ri + 1]) +
      Math.abs(data[li + 2] - data[ri + 2]);
    diffSum += d;
    count++;
  }
  return count > 0 ? diffSum / count : 0;
}

/**
 * Detects ALL packed MP4 Alpha layouts:
 *   - Alpha on LEFT,  RGB on RIGHT (1:1 or 1:2 — billionaire_car, Algeria, Yemen, etc.)
 *   - RGB on LEFT,    Alpha on RIGHT (1:1 or 2:1)
 *   - Alpha on TOP,   RGB on BOTTOM (50/50 vertical stack)
 *   - RGB on TOP,     Alpha on BOTTOM (50/50 vertical stack)
 */
export function detectPackedAlphaLayout(
  data: Uint8ClampedArray,
  w: number,
  h: number,
): AlphaLayout | null {
  if (w < 64 || h < 64) return null;

  const colSat = new Float32Array(w);
  const colLuma = new Float32Array(w);
  const colBottomLuma = new Float32Array(w);
  const rowStart = Math.floor(h * 0.04);
  const rowEnd = Math.floor(h * 0.96);
  const rowStep = Math.max(1, Math.floor((rowEnd - rowStart) / 40));
  let sampleRows = 0;
  let bottomRows = 0;

  for (let y = rowStart; y < rowEnd; y += rowStep) {
    sampleRows++;
    const isBottom = y >= h * 0.56;
    if (isBottom) bottomRows++;
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const i = rowOff + x * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      colSat[x] += Math.abs(r - g) + Math.abs(g - b) + Math.abs(r - b);
      const luma = (r + g + b) / 3;
      colLuma[x] += luma;
      if (isBottom) colBottomLuma[x] += luma;
    }
  }

  if (sampleRows === 0) return null;
  for (let x = 0; x < w; x++) {
    colSat[x] /= sampleRows;
    colLuma[x] /= sampleRows;
    colBottomLuma[x] = bottomRows > 0 ? colBottomLuma[x] / bottomRows : 0;
  }

  const checkBottomBlackPadding = (xStart: number, xEnd: number): boolean => {
    let topSum = 0;
    let botSum = 0;
    let cnt = 0;
    for (let x = Math.max(0, xStart + 4); x < Math.min(w, xEnd - 4); x += 2) {
      topSum += colLuma[x];
      botSum += colBottomLuma[x];
      cnt++;
    }
    return cnt > 0 && botSum / cnt < 8 && topSum / cnt > 10;
  };

  const nearMid = Math.floor(w * 0.5);
  const nearOneThird = Math.floor(w / 3);
  const nearTwoThirds = Math.floor((w * 2) / 3);

  // Instant check: exact 50/50 split where one half is pure grayscale & the other carries color
  // (catches even foggy/golden intros like IMG_2112 immediately!)
  const midLeft = measureRegionStats(data, w, 4, rowStart, nearMid - 4, rowEnd, 3);
  const midRight = measureRegionStats(data, w, nearMid + 4, rowStart, w - 4, rowEnd, 3);
  const midSeam = measureVerticalSeamContrast(data, w, h, nearMid);

  if (midLeft.avgSat < 4.5 && midRight.avgSat > 3.5 && (midRight.avgSat >= midLeft.avgSat * 2.0 || midSeam > 18) && midLeft.brightRatio > 0.015) {
    const halfAlpha = checkBottomBlackPadding(0, nearMid);
    return {
      alphaX: 0,
      alphaY: 0,
      alphaW: nearMid,
      alphaH: halfAlpha ? Math.floor(h / 2) : h,
      rgbX: nearMid,
      rgbY: 0,
      rgbW: w - nearMid,
      rgbH: h,
      alphaFirst: true,
    };
  }
  if (midRight.avgSat < 4.5 && midLeft.avgSat > 3.5 && (midLeft.avgSat >= midRight.avgSat * 2.0 || midSeam > 18) && midRight.brightRatio > 0.015) {
    const halfAlpha = checkBottomBlackPadding(nearMid, w);
    return {
      rgbX: 0,
      rgbY: 0,
      rgbW: nearMid,
      rgbH: h,
      alphaX: nearMid,
      alphaY: 0,
      alphaW: w - nearMid,
      alphaH: halfAlpha ? Math.floor(h / 2) : h,
      alphaFirst: false,
    };
  }

  let bestRgbLeftSeam = -1;
  let bestRgbLeftScore = 0;
  let bestAlphaLeftSeam = -1;
  let bestAlphaLeftScore = 0;

  const spanStart = Math.floor(w * 0.25);
  const spanEnd = Math.floor(w * 0.75);
  const band = Math.max(8, Math.floor(w * 0.08));

  for (let x = spanStart; x <= spanEnd; x += 2) {
    let leftSatSum = 0;
    let leftSatMax = 0;
    let leftCnt = 0;
    for (let lx = Math.max(0, x - band); lx < x; lx += 2) {
      leftSatSum += colSat[lx];
      if (colSat[lx] > leftSatMax) leftSatMax = colSat[lx];
      leftCnt++;
    }
    let rightSatSum = 0;
    let rightSatMax = 0;
    let rightCnt = 0;
    for (let rx = x; rx < Math.min(w, x + band); rx += 2) {
      rightSatSum += colSat[rx];
      if (colSat[rx] > rightSatMax) rightSatMax = colSat[rx];
      rightCnt++;
    }
    if (leftCnt === 0 || rightCnt === 0) continue;

    const lAvg = leftSatSum / leftCnt;
    const rAvg = rightSatSum / rightCnt;
    const dist = Math.min(
      Math.abs(x - nearMid),
      Math.abs(x - nearOneThird),
      Math.abs(x - nearTwoThirds),
    );
    const snapBonus = dist < w * 0.04 ? 1.25 : 1.0;

    if (lAvg > 5 && rAvg < 11 && leftSatMax > 10 && rightSatMax < 24) {
      const score = (lAvg - rAvg) * snapBonus;
      if (score > bestRgbLeftScore) {
        bestRgbLeftScore = score;
        bestRgbLeftSeam = x;
      }
    }

    if (rAvg > 5 && lAvg < 11 && rightSatMax > 10 && leftSatMax < 24) {
      const score = (rAvg - lAvg) * snapBonus;
      if (score > bestAlphaLeftScore) {
        bestAlphaLeftScore = score;
        bestAlphaLeftSeam = x;
      }
    }
  }

  const validateSplit = (seam: number, alphaOnLeft: boolean): { layout: AlphaLayout; score: number } | null => {
    if (seam <= Math.floor(w * 0.2) || seam >= Math.floor(w * 0.8)) return null;
    const leftStats = measureRegionStats(data, w, 4, rowStart, seam - 4, rowEnd, 3);
    const rightStats = measureRegionStats(data, w, seam + 4, rowStart, w - 4, rowEnd, 3);
    const alphaStats = alphaOnLeft ? leftStats : rightStats;
    const rgbStats = alphaOnLeft ? rightStats : leftStats;

    if (alphaStats.avgSat > 12.5 || alphaStats.brightRatio < 0.015) return null;
    if (rgbStats.avgSat < 4.5 || rgbStats.maxSat < 18) return null;
    const seamJump = measureVerticalSeamContrast(data, w, h, seam);
    const strongContrast = rgbStats.avgSat >= Math.max(alphaStats.avgSat * 1.9, alphaStats.avgSat + 4.0);
    const seamAssisted = seamJump > 22 && alphaStats.avgSat < 7.0 && rgbStats.avgSat > alphaStats.avgSat * 1.4;
    if (!strongContrast && !seamAssisted) return null;

    const score = (rgbStats.avgSat - alphaStats.avgSat) + seamJump * 0.15;

    if (alphaOnLeft) {
      const halfAlpha = checkBottomBlackPadding(0, seam);
      return {
        score,
        layout: {
          alphaX: 0,
          alphaY: 0,
          alphaW: seam,
          alphaH: halfAlpha ? Math.floor(h / 2) : h,
          rgbX: seam,
          rgbY: 0,
          rgbW: w - seam,
          rgbH: h,
          alphaFirst: true,
        },
      };
    }

    const halfAlpha = checkBottomBlackPadding(seam, w);
    return {
      score,
      layout: {
        rgbX: 0,
        rgbY: 0,
        rgbW: seam,
        rgbH: h,
        alphaX: seam,
        alphaY: 0,
        alphaW: w - seam,
        alphaH: halfAlpha ? Math.floor(h / 2) : h,
        alphaFirst: false,
      },
    };
  };

  const candidates: Array<[number, boolean]> = [];
  if (bestAlphaLeftSeam > 0) candidates.push([bestAlphaLeftSeam, true]);
  if (bestRgbLeftSeam > 0) candidates.push([bestRgbLeftSeam, false]);
  candidates.push(
    [nearMid, true],
    [nearMid, false],
    [nearOneThird, true],
    [nearTwoThirds, false],
    [nearTwoThirds, true],
    [nearOneThird, false],
  );

  let best: { layout: AlphaLayout; score: number } | null = null;
  for (const [seam, alphaLeft] of candidates) {
    const res = validateSplit(seam, alphaLeft);
    if (res && (!best || res.score > best.score)) {
      best = res;
    }
  }
  if (best) return best.layout;

  // Vertical stacked split (top/bottom 50/50)
  const midY = Math.floor(h / 2);
  const topStats = measureRegionStats(data, w, 4, 4, w - 4, midY - 4, 4);
  const botStats = measureRegionStats(data, w, 4, midY + 4, w - 4, h - 4, 4);

  if (topStats.avgSat < 9.5 && botStats.avgSat > 8 && botStats.avgSat > topStats.avgSat * 2.0 && topStats.brightRatio > 0.015) {
    return {
      alphaX: 0,
      alphaY: 0,
      alphaW: w,
      alphaH: midY,
      rgbX: 0,
      rgbY: midY,
      rgbW: w,
      rgbH: h - midY,
      alphaFirst: true,
    };
  }
  if (botStats.avgSat < 9.5 && topStats.avgSat > 8 && topStats.avgSat > botStats.avgSat * 2.0 && botStats.brightRatio > 0.015) {
    return {
      rgbX: 0,
      rgbY: 0,
      rgbW: w,
      rgbH: midY,
      alphaX: 0,
      alphaY: midY,
      alphaW: w,
      alphaH: h - midY,
      alphaFirst: false,
    };
  }

  return null;
}

interface WebGLRendererState {
  gl: WebGLRenderingContext;
  texture: WebGLTexture;
  uRgbRect: WebGLUniformLocation | null;
  uAlphaRect: WebGLUniformLocation | null;
}

function initWebGLAlphaRenderer(canvas: HTMLCanvasElement): WebGLRendererState | null {
  try {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return null;

    const vsSource = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        gl_Position = vec4(aPos, 0.0, 1.0);
        vUv = vec2((aPos.x + 1.0) * 0.5, (1.0 - aPos.y) * 0.5);
      }
    `;

    const fsSource = `
      precision mediump float;
      varying vec2 vUv;
      uniform sampler2D uVideo;
      uniform vec4 uRgbRect;
      uniform vec4 uAlphaRect;
      void main() {
        vec2 rgbUv = uRgbRect.xy + vUv * uRgbRect.zw;
        vec2 alphaUv = uAlphaRect.xy + vUv * uAlphaRect.zw;
        vec3 rgb = texture2D(uVideo, rgbUv).rgb;
        vec3 matte = texture2D(uVideo, alphaUv).rgb;
        float luma = dot(matte, vec3(0.299, 0.587, 0.114));
        float a = smoothstep(0.055, 0.945, luma);
        gl_FragColor = vec4(rgb, a);
      }
    `;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, vsSource);
    const fs = compile(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    return {
      gl,
      texture,
      uRgbRect: gl.getUniformLocation(program, 'uRgbRect'),
      uAlphaRect: gl.getUniformLocation(program, 'uAlphaRect'),
    };
  } catch {
    return null;
  }
}

/**
 * Hardware-accelerated GPU Alpha MP4 player (WebGL shader with 2D Canvas fallback):
 * - Renders RGB masked smoothly by its grayscale Alpha channel at 60 FPS on iPhone Safari.
 * - Eliminates white/gray matte sides and halo edges via smoothstep luminance clipping.
 * - Supports Alpha-Left/RGB-Right, RGB-Left/Alpha-Right, and Top/Bottom stacked videos.
 */
export const AlphaVideoPlayer: React.FC<AlphaVideoPlayerProps> = ({
  url,
  className = 'w-full h-full',
  alt = 'Alpha Animation',
  loop = true,
  muted = true,
  maxWidth = 720,
  fullScreen = false,
  onEnded,
  onReady,
  onLayoutDetected,
}) => {
  const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const onEndedRef = useRef(onEnded);
  const onReadyRef = useRef(onReady);
  const onLayoutDetectedRef = useRef(onLayoutDetected);
  onEndedRef.current = onEnded;
  onReadyRef.current = onReady;
  onLayoutDetectedRef.current = onLayoutDetected;

  const [status, setStatus] = useState<'loading' | 'canvas' | 'fallback' | 'error'>('loading');
  const [canvasAspect, setCanvasAspect] = useState<string>('9 / 16');
  const [isPortraitRgb, setIsPortraitRgb] = useState<boolean>(true);
  const [fallbackUrl, setFallbackUrl] = useState<string>(url);
  const [isMuted, setIsMuted] = useState<boolean>(muted);
  const [needsTapForSound, setNeedsTapForSound] = useState<boolean>(false);

  useEffect(() => {
    setFallbackUrl(url);
    setIsMuted(muted);
    setNeedsTapForSound(false);
  }, [url, muted]);

  const toggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    setNeedsTapForSound(false);
    const activeVid = status === 'fallback' ? fallbackVideoRef.current : sourceVideoRef.current;
    if (activeVid) {
      activeVid.muted = nextMuted;
      if (!nextMuted) {
        activeVid.volume = 1;
        void activeVid.play().catch(() => {});
      }
    }
  };

  useEffect(() => {
    const video = sourceVideoRef.current;
    const outCanvas = webglCanvasRef.current;
    if (!url || !video || !outCanvas) return;

    let cancelled = false;
    let rafId = 0;
    let layout: AlphaLayout | null | undefined = undefined;
    let lastCheckedTime = -1;
    let colorfulFrameChecks = 0;
    let activeChecks = 0;
    let retryCount = 0;
    let glState: WebGLRendererState | null = initWebGLAlphaRenderer(outCanvas);
    let ctx2d: CanvasRenderingContext2D | null = null;
    if (!glState) {
      ctx2d = outCanvas.getContext('2d');
    }

    setStatus('loading');

    const proxiedUrl = resolveProxiedMediaUrl(url);

    video.crossOrigin = 'anonymous';
    video.loop = loop;
    video.muted = muted;
    video.defaultMuted = muted;
    video.volume = 1;
    video.playsInline = true;
    video.preload = 'auto';

    const srcCanvas = document.createElement('canvas');
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    const rgbCanvas = document.createElement('canvas');
    const rgbCtx = rgbCanvas.getContext('2d', { willReadFrequently: true });
    const alphaCanvas = document.createElement('canvas');
    const alphaCtx = alphaCanvas.getContext('2d', { willReadFrequently: true });

    const applyAlphaLayout = (nextLayout: AlphaLayout) => {
      layout = nextLayout;
      const outW = Math.min(maxWidth, Math.max(1, nextLayout.rgbW));
      const outH = Math.max(1, Math.round((nextLayout.rgbH * outW) / Math.max(1, nextLayout.rgbW)));
      outCanvas.width = outW;
      outCanvas.height = outH;
      if (glState) {
        glState.gl.viewport(0, 0, outW, outH);
      } else {
        rgbCanvas.width = outW;
        rgbCanvas.height = outH;
        alphaCanvas.width = outW;
        alphaCanvas.height = outH;
      }
      setCanvasAspect(`${outW} / ${outH}`);
      setIsPortraitRgb(outW / outH < 0.72);
      setStatus('canvas');
      onLayoutDetectedRef.current?.(true);
      onReadyRef.current?.();
    };

    const drawAlphaFrame = () => {
      if (!layout || video.videoWidth <= 0 || video.videoHeight <= 0) return;

      if (glState) {
        const { gl, texture, uRgbRect, uAlphaRect } = glState;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        gl.uniform4f(uRgbRect, layout.rgbX / vw, layout.rgbY / vh, layout.rgbW / vw, layout.rgbH / vh);
        gl.uniform4f(uAlphaRect, layout.alphaX / vw, layout.alphaY / vh, layout.alphaW / vw, layout.alphaH / vh);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return;
      }

      if (ctx2d && rgbCtx && alphaCtx) {
        const outW = outCanvas.width;
        const outH = outCanvas.height;
        rgbCtx.drawImage(video, layout.rgbX, layout.rgbY, layout.rgbW, layout.rgbH, 0, 0, outW, outH);
        alphaCtx.drawImage(video, layout.alphaX, layout.alphaY, layout.alphaW, layout.alphaH, 0, 0, outW, outH);
        const rgbFrame = rgbCtx.getImageData(0, 0, outW, outH);
        const alphaFrame = alphaCtx.getImageData(0, 0, outW, outH);
        const rData = rgbFrame.data;
        const aData = alphaFrame.data;
        for (let i = 0; i < rData.length; i += 4) {
          const luma = 0.299 * aData[i] + 0.587 * aData[i + 1] + 0.114 * aData[i + 2];
          const t = Math.max(0, Math.min(1, (luma - 14) / (241 - 14)));
          rData[i + 3] = Math.round(t * t * (3 - 2 * t) * 255);
        }
        ctx2d.putImageData(rgbFrame, 0, 0);
      }
    };

    const attemptPlay = () => {
      video.play().catch(() => {
        if (!cancelled && !video.muted) {
          video.muted = true;
          setIsMuted(true);
          setNeedsTapForSound(true);
          void video.play().catch(() => {});
        }
      });
    };

    const renderLoop = () => {
      if (cancelled) return;

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && srcCtx) {
        if (layout === undefined) {
          const cached = getCachedAlphaLayout(url, video.videoWidth, video.videoHeight);
          if (cached) {
            applyAlphaLayout(cached);
          }
        }

        if (layout === undefined) {
          const sampleW = Math.min(360, video.videoWidth);
          const sampleH = Math.max(8, Math.round((video.videoHeight * sampleW) / video.videoWidth));
          srcCanvas.width = sampleW;
          srcCanvas.height = sampleH;
          srcCtx.drawImage(video, 0, 0, sampleW, sampleH);

          try {
            const sampleData = srcCtx.getImageData(0, 0, sampleW, sampleH).data;
            const detected = detectPackedAlphaLayout(sampleData, sampleW, sampleH);
            if (detected) {
              const scaleX = video.videoWidth / sampleW;
              const scaleY = video.videoHeight / sampleH;
              const fullLayout: AlphaLayout = {
                rgbX: Math.round(detected.rgbX * scaleX),
                rgbY: Math.round(detected.rgbY * scaleY),
                rgbW: Math.max(1, Math.round(detected.rgbW * scaleX)),
                rgbH: Math.max(1, Math.round(detected.rgbH * scaleY)),
                alphaX: Math.round(detected.alphaX * scaleX),
                alphaY: Math.round(detected.alphaY * scaleY),
                alphaW: Math.max(1, Math.round(detected.alphaW * scaleX)),
                alphaH: Math.max(1, Math.round(detected.alphaH * scaleY)),
                alphaFirst: detected.alphaFirst,
              };
              setCachedAlphaLayout(url, fullLayout, video.videoWidth, video.videoHeight);
              applyAlphaLayout(fullLayout);
            } else {
              const timeMoved = video.currentTime > lastCheckedTime + 0.04;
              if (timeMoved) {
                lastCheckedTime = video.currentTime;
                activeChecks++;
                const frameStats = measureRegionStats(sampleData, sampleW, 0, 0, sampleW, sampleH, 4);
                if (frameStats.avgLuma > 18 && frameStats.maxSat > 26) {
                  colorfulFrameChecks++;
                }
              }
              if (colorfulFrameChecks >= 40 || activeChecks >= 110) {
                layout = null;
                setFallbackUrl(url);
                setStatus('fallback');
                onLayoutDetectedRef.current?.(false);
                onReadyRef.current?.();
                return;
              }
            }
          } catch {
            // If direct canvas read is blocked, retry once via same-origin proxy before falling back
            if (video.src !== proxiedUrl && proxiedUrl !== url && retryCount < 1) {
              retryCount++;
              video.src = proxiedUrl;
              video.load();
            } else {
              layout = null;
              setFallbackUrl(url);
              setStatus('fallback');
              onLayoutDetectedRef.current?.(false);
              onReadyRef.current?.();
              return;
            }
          }
        }

        if (layout) {
          try {
            drawAlphaFrame();
          } catch {
            if (glState) {
              glState = null;
              ctx2d = outCanvas.getContext('2d');
              rgbCanvas.width = outCanvas.width;
              rgbCanvas.height = outCanvas.height;
              alphaCanvas.width = outCanvas.width;
              alphaCanvas.height = outCanvas.height;
            }
          }
        }
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    const handleLoaded = () => {
      if (cancelled) return;
      attemptPlay();
      if (!rafId) rafId = requestAnimationFrame(renderLoop);
    };

    const handleEnded = () => {
      if (cancelled) return;
      if (!loop) onEndedRef.current?.();
    };

    const handleError = () => {
      if (cancelled) return;
      if (retryCount < 1) {
        retryCount++;
        const retrySrc = proxiedUrl.includes('?') ? `${proxiedUrl}&r=1` : `${proxiedUrl}?r=1`;
        video.src = retrySrc;
        video.load();
        return;
      }
      setFallbackUrl(url);
      setStatus('fallback');
    };

    video.addEventListener('loadedmetadata', handleLoaded);
    video.addEventListener('loadeddata', handleLoaded);
    video.addEventListener('canplay', handleLoaded);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);
    video.src = proxiedUrl;
    video.load();
    rafId = requestAnimationFrame(renderLoop);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      rafId = 0;
      video.removeEventListener('loadedmetadata', handleLoaded);
      video.removeEventListener('loadeddata', handleLoaded);
      video.removeEventListener('canplay', handleLoaded);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (glState) {
        try {
          glState.gl.deleteTexture(glState.texture);
        } catch {
          // ignore
        }
        glState = null;
      }
    };
  }, [url, loop, muted, maxWidth]);

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${className}`}
      aria-label={alt}
    >
      {/* Hidden DOM-mounted source video so iOS Safari decodes every frame reliably for WebGL/canvas alpha compositing */}
      <video
        ref={sourceVideoRef}
        playsInline
        muted={isMuted}
        crossOrigin="anonymous"
        aria-hidden="true"
        className="absolute left-0 top-0 w-px h-px opacity-0 pointer-events-none"
      />

      <canvas
        ref={webglCanvasRef}
        style={{ aspectRatio: canvasAspect }}
        className={`${
          fullScreen
            ? isPortraitRgb
              ? 'w-full h-full object-cover'
              : 'max-w-full max-h-full w-full h-full object-contain'
            : 'max-w-full max-h-full w-auto h-auto object-contain'
        } block transition-opacity duration-150 ${
          status === 'canvas' ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {status === 'fallback' && (
        <video
          ref={fallbackVideoRef}
          key={fallbackUrl}
          src={fallbackUrl}
          autoPlay
          loop={loop}
          muted={isMuted}
          playsInline
          onEnded={() => {
            if (!loop) onEndedRef.current?.();
          }}
          onError={() => {
            const proxied = resolveProxiedMediaUrl(url);
            if (fallbackUrl !== proxied && proxied !== url) {
              setFallbackUrl(proxied);
            } else {
              setStatus('error');
            }
          }}
          onLoadedData={(e) => {
            const v = e.currentTarget;
            v.volume = 1;
            v.play().catch(() => {
              if (!v.muted) {
                v.muted = true;
                setIsMuted(true);
                setNeedsTapForSound(true);
                void v.play().catch(() => {});
              }
            });
            onReadyRef.current?.();
          }}
          className={
            fullScreen
              ? 'max-w-full max-h-full w-full h-full object-contain block'
              : 'max-w-full max-h-full w-auto h-auto object-contain block'
          }
        />
      )}

      {fullScreen && (status === 'canvas' || status === 'fallback') && (
        <button
          type="button"
          onClick={toggleSound}
          aria-label={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
          className={`pointer-events-auto absolute top-5 left-5 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold backdrop-blur-md border cursor-pointer transition-all ${
            needsTapForSound
              ? 'bg-amber-500/90 border-[#FEF08A] text-white shadow-[0_0_20px_rgba(245,158,11,0.7)] animate-pulse'
              : 'bg-black/55 border-white/25 text-white/95 hover:bg-black/75'
          }`}
        >
          {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-[#FFE066]" />}
          {needsTapForSound ? <span>اضغط للصوت</span> : null}
        </button>
      )}

      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-amber-200/80">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="text-xs font-semibold">جاري تجهيز العرض...</span>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center text-xs text-amber-200/85 p-3">
          تعذّر تشغيل الفيديو داخل الغرفة
        </div>
      )}
    </div>
  );
};
