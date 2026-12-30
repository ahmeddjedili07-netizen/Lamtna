import React from 'react';
import { SvgaPlayer } from './SvgaPlayer';
import type { WessalAssetKind } from '../services/wessalStorage';

interface VoiceWaveRingProps {
  url: string;
  kind?: WessalAssetKind;
  alt?: string;
  className?: string;
}

/**
 * Renders animated voice wave rings (supports both .svga animations and animated .webp/.png halos).
 * Never presents voice waves as static images.
 */
export const VoiceWaveRing: React.FC<VoiceWaveRingProps> = ({
  url,
  kind,
  alt = 'موجة صوتية متحركة',
  className = 'w-full h-full',
}) => {
  const isSvga = kind === 'svga' || url.toLowerCase().includes('.svga');

  if (isSvga) {
    return (
      <div className={`relative flex items-center justify-center ${className}`}>
        <span className="pointer-events-none absolute inset-[14%] rounded-full border border-cyan-300/45 animate-voice-wave-ripple" />
        <SvgaPlayer url={url} alt={alt} className="w-full h-full" />
      </div>
    );
  }

  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      <span className="pointer-events-none absolute inset-[10%] rounded-full border-2 border-cyan-300/55 animate-voice-wave-ripple" />
      <span className="pointer-events-none absolute inset-[10%] rounded-full border border-amber-300/45 animate-voice-wave-ripple-delay" />
      <img
        src={url}
        alt={alt}
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain animate-voice-wave-spin drop-shadow-[0_0_12px_rgba(56,189,248,0.65)]"
      />
    </div>
  );
};
