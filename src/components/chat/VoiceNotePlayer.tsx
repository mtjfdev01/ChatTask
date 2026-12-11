import React, { useEffect, useId, useRef, useState } from 'react';
import { Play, Pause } from 'lucide-react';
import { getDmsBaseUrl } from '../../services/dmsApi';

interface VoiceNotePlayerProps {
  src?: string;
  duration?: number;
  isOwn?: boolean;
}

const VOICE_PLAY_EVENT = 'chattask:voice-play';
const PLAYBACK_RATES = [1, 1.5, 2] as const;
const WAVEFORM_BARS = [
  32, 58, 42, 82, 95, 48, 72, 88, 34, 62, 92, 76,
  50, 68, 84, 40, 74, 56, 36, 64, 80, 52, 66, 44,
];

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
    const mimeMatch = header.match(/data:([^;]+)/i);
    // UPDATED: Preserve full mime (or fallback to audio/webm) and strip whitespace before atob
    const mime = mimeMatch ? mimeMatch[1] : 'audio/webm';
    const isBase64 = /;base64/i.test(header);
    const byteString = isBase64 ? atob(body) : decodeURIComponent(body);
    const bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i += 1) {
      bytes[i] = byteString.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

// ADDED: Resolve relative backend URLs so received audio paths always load
function resolveAudioSrc(rawSrc?: string): string | undefined {
  if (!rawSrc) return undefined;
  if (rawSrc.startsWith('data:') || rawSrc.startsWith('blob:') || /^https?:\/\//i.test(rawSrc)) {
    return rawSrc;
  }
  const base = getDmsBaseUrl().replace(/\/$/, '');
  return `${base}${rawSrc.startsWith('/') ? '' : '/'}${rawSrc}`;
}

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  src,
  duration = 0,
  isOwn = false,
}) => {
  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(src);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [actualDuration, setActualDuration] = useState(0);
  const [playbackRateIndex, setPlaybackRateIndex] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);

  const playbackRate = PLAYBACK_RATES[playbackRateIndex];
  const totalDuration =
    Number.isFinite(actualDuration) && actualDuration > 0
      ? actualDuration
      : Math.max(0, duration || 0);

  // Convert large base64 data URLs to Blob ObjectURLs for reliable cross-browser playback & seeking
  useEffect(() => {
    setPlaybackError(false);
    setIsPlaying(false);
    setProgress(0);
    setActualDuration(0);

    const normalized = resolveAudioSrc(src);
    if (!normalized) {
      setResolvedSrc(undefined);
      return;
    }

    if (normalized.startsWith('data:')) {
      const blob = dataUrlToBlob(normalized);
      if (blob && blob.size > 0) {
        const objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
        return () => {
          URL.revokeObjectURL(objectUrl);
        };
      }
    }

    setResolvedSrc(normalized);
  }, [src]);

  // Pause this player when another voice note starts playing (WhatsApp behavior)
  useEffect(() => {
    const handleOtherVoicePlay = (event: Event) => {
      const customEvent = event as CustomEvent<{ id?: string }>;
      if (customEvent.detail?.id !== playerId) {
        const audio = audioRef.current;
        if (audio && !audio.paused) {
          audio.pause();
        }
        setIsPlaying(false);
      }
    };
    window.addEventListener(VOICE_PLAY_EVENT, handleOtherVoicePlay);
    return () => {
      window.removeEventListener(VOICE_PLAY_EVENT, handleOtherVoicePlay);
    };
  }, [playerId]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, resolvedSrc]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !resolvedSrc) return;

    if (audio.paused) {
      try {
        setPlaybackError(false);
        window.dispatchEvent(
          new CustomEvent(VOICE_PLAY_EVENT, { detail: { id: playerId } })
        );
        audio.playbackRate = playbackRate;
        await audio.play();
        setIsPlaying(true);
      } catch {
        setPlaybackError(true);
        setIsPlaying(false);
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleCycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextIdx = (playbackRateIndex + 1) % PLAYBACK_RATES.length;
    setPlaybackRateIndex(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_RATES[nextIdx];
    }
  };

  const handleWaveformSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !resolvedSrc || totalDuration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const targetTime = ratio * totalDuration;
    if (Number.isFinite(targetTime)) {
      try {
        audio.currentTime = targetTime;
        setProgress(targetTime);
      } catch {
        // Ignore seek errors on unbuffered streams
      }
    }
  };

  const formatTime = (secs: number) => {
    const safeSeconds = Number.isFinite(secs) && secs >= 0 ? secs : 0;
    const mins = Math.floor(safeSeconds / 60);
    const remaining = Math.floor(safeSeconds % 60);
    return `${mins}:${remaining < 10 ? '0' : ''}${remaining}`;
  };

  const progressRatio =
    totalDuration > 0 ? Math.min(1, Math.max(0, progress / totalDuration)) : 0;

  return (
    <div className="flex items-center gap-2.5 min-w-[215px] max-w-[280px]">
      {resolvedSrc && (
        <audio
          ref={audioRef}
          src={resolvedSrc}
          preload="metadata"
          onLoadedMetadata={(event) => {
            const audioDuration = event.currentTarget.duration;
            if (Number.isFinite(audioDuration) && audioDuration > 0) {
              setActualDuration(audioDuration);
            }
          }}
          onTimeUpdate={(event) => {
            const current = event.currentTarget.currentTime;
            setProgress(current);
            const dur = event.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0 && dur !== actualDuration) {
              setActualDuration(dur);
            }
          }}
          onEnded={(event) => {
            const endedAt = event.currentTarget.currentTime;
            if (
              (!actualDuration || !Number.isFinite(actualDuration)) &&
              Number.isFinite(endedAt) &&
              endedAt > 0
            ) {
              setActualDuration(endedAt);
            }
            event.currentTarget.currentTime = 0;
            setProgress(0);
            setIsPlaying(false);
          }}
          onPause={() => {
            setIsPlaying(false);
          }}
          onError={() => {
            setPlaybackError(true);
            setIsPlaying(false);
          }}
          className="hidden"
        />
      )}

      <button
        type="button"
        onClick={togglePlay}
        disabled={!resolvedSrc}
        className={`voice-note-play-control w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
          isOwn
            ? 'bg-indigo-700 text-white hover:bg-indigo-800'
            : 'bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500'
        }`}
        aria-label={isPlaying ? 'Pause voice message' : 'Play voice message'}
      >
        {isPlaying ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current ml-0.5" />
        )}
      </button>

      <div className="flex-1 flex flex-col justify-center min-w-0">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Seek voice message"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDuration)}
          aria-valuenow={Math.round(progress)}
          onClick={handleWaveformSeek}
          onKeyDown={(e) => {
            if (!audioRef.current || totalDuration <= 0) return;
            if (e.key === 'ArrowRight') {
              const next = Math.min(totalDuration, progress + 2);
              audioRef.current.currentTime = next;
              setProgress(next);
            } else if (e.key === 'ArrowLeft') {
              const next = Math.max(0, progress - 2);
              audioRef.current.currentTime = next;
              setProgress(next);
            }
          }}
          className="flex items-center gap-[2px] h-5 cursor-pointer select-none"
        >
          {WAVEFORM_BARS.map((height, i) => {
            const barRatio = (i + 0.5) / WAVEFORM_BARS.length;
            const hasPlayed = progress > 0 && barRatio <= progressRatio;

            return (
              <div
                key={i}
                style={{ height: `${height}%` }}
                className={`flex-1 max-w-[3.5px] min-w-[2.5px] rounded-full transition-colors duration-150 ${
                  hasPlayed
                    ? isOwn
                      ? 'bg-indigo-900 dark:bg-white'
                      : 'bg-indigo-600 dark:bg-indigo-400'
                    : isOwn
                    ? 'bg-indigo-300 dark:bg-indigo-700'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              />
            );
          })}
        </div>

        <div className="flex justify-between items-center text-[10px] font-mono tabular-nums opacity-80 mt-0.5">
          <span>{formatTime(isPlaying || progress > 0 ? progress : totalDuration)}</span>
          {playbackError || !resolvedSrc ? (
            <span className="text-[9px] text-rose-500">Audio unavailable</span>
          ) : (
            <button
              type="button"
              onClick={handleCycleSpeed}
              className={`voice-note-speed-control px-1.5 rounded-full text-[9px] font-semibold transition-colors ${
                isOwn
                  ? 'bg-indigo-200/70 text-indigo-900 hover:bg-indigo-300/80 dark:bg-indigo-800 dark:text-indigo-100'
                  : 'bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-200'
              }`}
              title="Change playback speed"
            >
              {playbackRate}x
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
