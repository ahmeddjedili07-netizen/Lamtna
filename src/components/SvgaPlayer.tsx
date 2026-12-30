import React, { useEffect, useRef, useState } from 'react';
import { FileCode2, Loader2, RotateCw } from 'lucide-react';
import SVGA from 'svgaplayerweb';

interface SvgaPlayerProps {
  url: string;
  className?: string;
  loops?: number;
  contentMode?: 'Fill' | 'AspectFill' | 'AspectFit';
  alt?: string;
  onFinished?: () => void;
}

const WESSAL_STORAGE_PREFIX =
  'https://firebasestorage.googleapis.com/v0/b/wisallive-ee1d3.firebasestorage.app/o/';

function resolvePlayableSvgaUrl(rawUrl: string): string {
  if (rawUrl.startsWith(WESSAL_STORAGE_PREFIX)) {
    return `/api/storage-svga?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

function getSvgaRuntime(): typeof SVGA {
  const mod = SVGA as unknown as { default?: typeof SVGA; Player?: typeof SVGA.Player; Parser?: typeof SVGA.Parser };
  if (mod && typeof mod.Player === 'function' && typeof mod.Parser === 'function') {
    return SVGA;
  }
  if (mod?.default && typeof mod.default.Player === 'function') {
    return mod.default;
  }
  if (typeof window !== 'undefined' && (window as unknown as { SVGA?: typeof SVGA }).SVGA) {
    return (window as unknown as { SVGA: typeof SVGA }).SVGA;
  }
  return SVGA;
}

/**
 * Renders animated .svga assets inline on a canvas using svgaplayerweb.
 * Fixes aspect-ratio squishing and tall card stretching by preserving exact
 * native videoSize aspect ratio inside any parent container.
 */
export const SvgaPlayer: React.FC<SvgaPlayerProps> = ({
  url,
  className = 'w-full h-full',
  loops = 0,
  contentMode = 'AspectFit',
  alt = 'SVGA',
  onFinished,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retryKey, setRetryKey] = useState(0);
  const [aspectRatio, setAspectRatio] = useState<string>('1 / 1');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !url) return;

    let cancelled = false;
    setStatus('loading');

    const svga = getSvgaRuntime();
    const player = new svga.Player(canvas);
    const parser = new svga.Parser();
    player.loops = loops;
    player.clearsAfterStop = false;
    player.setContentMode(contentMode);
    player.setClipsToBounds(false);
    player.onFinished(() => {
      if (!cancelled) onFinishedRef.current?.();
    });

    const proxiedUrl = resolvePlayableSvgaUrl(url);
    const hasDistinctFallback = proxiedUrl !== url;

    const loadUrl = (targetUrl: string, canFallback: boolean) => {
      parser.load(
        targetUrl,
        (videoItem) => {
          if (cancelled) return;
          try {
            const rawW = Number(videoItem.videoSize?.width) || 300;
            const rawH = Number(videoItem.videoSize?.height) || 300;
            // Use a square backing buffer with AspectFit when ratio is extreme (> 2:1)
            // so frames never squash into a thin horizontal strip inside avatar/card slots.
            const ratio = rawW / Math.max(1, rawH);
            let bufW: number;
            let bufH: number;
            if (ratio > 1.8 || ratio < 0.55) {
              const side = 360;
              bufW = side;
              bufH = side;
              setAspectRatio('1 / 1');
            } else {
              const scale = Math.min(480 / Math.max(rawW, rawH), 1.5);
              bufW = Math.max(120, Math.round(rawW * scale));
              bufH = Math.max(120, Math.round(rawH * scale));
              setAspectRatio(`${bufW} / ${bufH}`);
            }
            canvas.width = bufW;
            canvas.height = bufH;
            player.setVideoItem(videoItem);
            player.setContentMode('AspectFit');
            player.startAnimation();
            setStatus('ready');
          } catch {
            if (canFallback) {
              loadUrl(url, false);
            } else {
              setStatus('error');
            }
          }
        },
        () => {
          if (cancelled) return;
          if (canFallback) {
            loadUrl(url, false);
          } else {
            setStatus('error');
          }
        },
      );
    };

    loadUrl(proxiedUrl, hasDistinctFallback);

    return () => {
      cancelled = true;
      try {
        player.stopAnimation(true);
        player.clear();
      } catch {
        // Ignore teardown errors on unmounted canvas
      }
    };
  }, [url, loops, contentMode, retryKey]);

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${className}`}
      aria-label={alt}
    >
      <canvas
        ref={canvasRef}
        width={300}
        height={300}
        style={{ aspectRatio }}
        className={`max-w-full max-h-full w-auto h-auto object-contain block ${
          status === 'ready' ? 'opacity-100' : 'opacity-0'
        } transition-opacity duration-200`}
      />
      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-amber-200/80">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-[10px] font-mono">SVGA</span>
        </div>
      )}
      {status === 'error' && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setRetryKey((k) => k + 1);
          }}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center text-amber-200/85 hover:text-amber-100 p-1 cursor-pointer"
        >
          <FileCode2 className="w-6 h-6 text-amber-300" />
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold">
            <RotateCw className="w-3 h-3" />
            إعادة
          </span>
        </button>
      )}
    </div>
  );
};
