import React, { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';
import {
  detectPackedAlphaLayout,
  resolveProxiedMediaUrl,
  setCachedAlphaLayout,
} from './AlphaVideoPlayer';

interface GiftVideoThumbnailProps {
  videoUrl: string;
  alt: string;
  className?: string;
  /** Optional fallback preview image if the browser cannot decode the video frame. */
  fallbackImageUrl?: string;
}

const thumbCache = new Map<string, string>();
const failedUntilCache = new Map<string, number>();

type QueueJob = {
  url: string;
  resolve: (dataUrl: string | null) => void;
};

const queue: QueueJob[] = [];
let activeWorkers = 0;
const MAX_CONCURRENT = 3;

function getHiddenContainer(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById('lametna-video-thumb-stage');
  if (!el) {
    el = document.createElement('div');
    el.id = 'lametna-video-thumb-stage';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:fixed;left:-9999px;top:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1;';
    document.body.appendChild(el);
  }
  return el;
}

function runNext() {
  while (activeWorkers < MAX_CONCURRENT && queue.length > 0) {
    const job = queue.shift()!;
    activeWorkers++;
    extractSingleThumbnail(job.url)
      .then((res) => {
        if (res) {
          thumbCache.set(job.url, res);
          failedUntilCache.delete(job.url);
        } else {
          failedUntilCache.set(job.url, Date.now() + 25_000);
        }
        job.resolve(res);
      })
      .finally(() => {
        activeWorkers--;
        runNext();
      });
  }
}

function enqueueThumbnailExtraction(url: string): Promise<string | null> {
  if (thumbCache.has(url)) return Promise.resolve(thumbCache.get(url)!);
  const blockedUntil = failedUntilCache.get(url) || 0;
  if (blockedUntil > Date.now()) return Promise.resolve(null);
  return new Promise((resolve) => {
    queue.push({ url, resolve });
    runNext();
  });
}

function extractSingleThumbnail(rawUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const stage = getHiddenContainer();
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.preload = 'auto';
    video.style.cssText = 'width:2px;height:2px;display:block;';
    if (stage) stage.appendChild(video);

    let settled = false;
    const finish = (out: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
        if (video.parentNode) video.parentNode.removeChild(video);
      } catch {
        // ignore cleanup errors
      }
      resolve(out);
    };

    const timeoutId = window.setTimeout(() => finish(null), 18000);

    const captureCurrentFrame = (): string | null => {
      try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (vw < 8 || vh < 8) return null;

        const sampleW = Math.min(320, vw);
        const sampleH = Math.max(8, Math.round((vh * sampleW) / vw));
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = sampleW;
        sampleCanvas.height = sampleH;
        const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
        if (!sCtx) return null;
        sCtx.drawImage(video, 0, 0, sampleW, sampleH);
        const imgData = sCtx.getImageData(0, 0, sampleW, sampleH).data;

        const layout = detectPackedAlphaLayout(imgData, sampleW, sampleH);
        const outSide = 160;
        const outCanvas = document.createElement('canvas');
        outCanvas.width = outSide;
        outCanvas.height = outSide;
        const oCtx = outCanvas.getContext('2d');
        if (!oCtx) return null;

        if (layout) {
          setCachedAlphaLayout(rawUrl, layout, sampleW, sampleH);
          // Packed RGB + Alpha video: render ONLY colored RGB masked with alpha & auto-crop to artwork bounds
          const scaleX = vw / sampleW;
          const scaleY = vh / sampleH;
          const rgbX = Math.round(layout.rgbX * scaleX);
          const rgbY = Math.round(layout.rgbY * scaleY);
          const rgbW = Math.max(1, Math.round(layout.rgbW * scaleX));
          const rgbH = Math.max(1, Math.round(layout.rgbH * scaleY));
          const alphaX = Math.round(layout.alphaX * scaleX);
          const alphaY = Math.round(layout.alphaY * scaleY);
          const alphaW = Math.max(1, Math.round(layout.alphaW * scaleX));
          const alphaH = Math.max(1, Math.round(layout.alphaH * scaleY));

          const workMax = 200;
          const workScale = Math.min(workMax / rgbW, workMax / rgbH);
          const ww = Math.max(1, Math.round(rgbW * workScale));
          const wh = Math.max(1, Math.round(rgbH * workScale));

          const rgbC = document.createElement('canvas');
          rgbC.width = ww;
          rgbC.height = wh;
          const rCtx = rgbC.getContext('2d', { willReadFrequently: true });
          const alphaC = document.createElement('canvas');
          alphaC.width = ww;
          alphaC.height = wh;
          const aCtx = alphaC.getContext('2d', { willReadFrequently: true });
          if (!rCtx || !aCtx) return null;

          rCtx.drawImage(video, rgbX, rgbY, rgbW, rgbH, 0, 0, ww, wh);
          aCtx.drawImage(video, alphaX, alphaY, alphaW, alphaH, 0, 0, ww, wh);

          const rf = rCtx.getImageData(0, 0, ww, wh);
          const af = aCtx.getImageData(0, 0, ww, wh);

          let minX = ww;
          let minY = wh;
          let maxX = -1;
          let maxY = -1;
          let visiblePixels = 0;

          for (let y = 0; y < wh; y++) {
            for (let x = 0; x < ww; x++) {
              const i = (y * ww + x) * 4;
              const luma = 0.299 * af.data[i] + 0.587 * af.data[i + 1] + 0.114 * af.data[i + 2];
              const t = Math.max(0, Math.min(1, (luma - 14) / (241 - 14)));
              const finalA = Math.round(t * t * (3 - 2 * t) * 255);
              rf.data[i + 3] = finalA;
              if (finalA > 35) {
                visiblePixels++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }

          // Skip nearly-empty intro/outro frames so the icon always shows the real gift artwork
          if (visiblePixels < ww * wh * 0.03 || maxX <= minX || maxY <= minY) {
            return null;
          }

          rCtx.putImageData(rf, 0, 0);

          const padX = Math.round((maxX - minX + 1) * 0.08);
          const padY = Math.round((maxY - minY + 1) * 0.08);
          const cropX = Math.max(0, minX - padX);
          const cropY = Math.max(0, minY - padY);
          const cropW = Math.min(ww - cropX, maxX - minX + 1 + padX * 2);
          const cropH = Math.min(wh - cropY, maxY - minY + 1 + padY * 2);

          const fitScale = Math.min(outSide / cropW, outSide / cropH);
          const dw = Math.max(1, Math.round(cropW * fitScale));
          const dh = Math.max(1, Math.round(cropH * fitScale));
          const dx = Math.round((outSide - dw) / 2);
          const dy = Math.round((outSide - dh) / 2);

          oCtx.clearRect(0, 0, outSide, outSide);
          oCtx.drawImage(rgbC, cropX, cropY, cropW, cropH, dx, dy, dw, dh);
          return outCanvas.toDataURL('image/png');
        }

        // Reject completely black intro frames for standard full-screen videos
        let brightPixels = 0;
        const step = 4 * 8;
        let sampled = 0;
        for (let i = 0; i < imgData.length; i += step) {
          sampled++;
          const lum = imgData[i] + imgData[i + 1] + imgData[i + 2];
          if (lum > 45) brightPixels++;
        }
        if (sampled > 0 && brightPixels / sampled < 0.08) {
          return null;
        }

        // Standard full-screen video: clean centered square cover crop
        const srcSide = Math.min(vw, vh);
        const sx = Math.round((vw - srcSide) / 2);
        const sy = Math.round((vh - srcSide) / 2);
        oCtx.drawImage(video, sx, sy, srcSide, srcSide, 0, 0, outSide, outSide);
        return outCanvas.toDataURL('image/jpeg', 0.8);
      } catch {
        return null;
      }
    };

    const seekPositions = [0.38, 0.55, 0.25, 0.7, 0.14];
    let seekIdx = 0;

    const trySeek = (idx: number) => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
      const target = Math.min(Math.max(0.35, dur * seekPositions[idx]), Math.max(0.2, dur - 0.12));
      try {
        video.currentTime = target;
      } catch {
        finish(null);
      }
    };

    video.addEventListener('error', () => finish(null));
    video.addEventListener('loadedmetadata', () => {
      trySeek(0);
    });
    video.addEventListener('seeked', () => {
      const dataUrl = captureCurrentFrame();
      if (dataUrl) {
        finish(dataUrl);
        return;
      }
      seekIdx++;
      if (seekIdx < seekPositions.length) {
        trySeek(seekIdx);
      } else {
        finish(null);
      }
    });

    video.src = resolveProxiedMediaUrl(rawUrl);
    video.load();
  });
}

/**
 * Automatically extracts and caches a crisp real icon thumbnail directly from a gift video.
 * For packed RGB+Alpha MP4s, it strips the grayscale matte completely, tight-crops the artwork,
 * and renders ONLY the colored gift icon on a transparent background.
 */
export const GiftVideoThumbnail: React.FC<GiftVideoThumbnailProps> = ({
  videoUrl,
  alt,
  className = 'w-12 h-12 object-contain rounded-lg',
  fallbackImageUrl,
}) => {
  const [src, setSrc] = useState<string | null>(() => thumbCache.get(videoUrl) || null);
  const [done, setDone] = useState<boolean>(() => thumbCache.has(videoUrl));

  useEffect(() => {
    if (!videoUrl) return;
    const cached = thumbCache.get(videoUrl);
    if (cached) {
      setSrc(cached);
      setDone(true);
      return;
    }
    setDone(false);
    let cancelled = false;
    void enqueueThumbnailExtraction(videoUrl).then((dataUrl) => {
      if (!cancelled) {
        if (dataUrl) setSrc(dataUrl);
        setDone(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [videoUrl]);

  if (src) {
    return <img src={src} alt={alt} className={className} />;
  }

  if (done && fallbackImageUrl) {
    return <img src={fallbackImageUrl} alt={alt} referrerPolicy="no-referrer" className={className} />;
  }

  return (
    <div
      className={`${className} bg-white/[0.06] ${done ? '' : 'animate-pulse'} flex items-center justify-center`}
    >
      <Gift className="w-5 h-5 text-amber-300/45" />
    </div>
  );
};
