import React, { useRef, useState } from 'react';
import { Play, Pause } from 'lucide-react';

interface VoiceNotePlayerProps {
  src?: string;
  duration?: number;
  isOwn?: boolean;
}

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  src,
  duration = 0,
  isOwn = false,
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [actualDuration, setActualDuration] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);

  const totalDuration = actualDuration || duration;

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !src) return;

    if (audio.paused) {
      try {
        setPlaybackError(false);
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

  const formatTime = (secs: number) => {
    const safeSeconds = Number.isFinite(secs) ? secs : 0;
    const mins = Math.floor(safeSeconds / 60);
    const remaining = Math.floor(safeSeconds % 60);
    return `${mins}:${remaining < 10 ? '0' : ''}${remaining}`;
  };

  const bars = [35, 60, 40, 80, 95, 45, 70, 85, 30, 60, 90, 75, 50, 65, 80, 40, 70, 55, 30, 45];

  return (
    <div className="flex items-center gap-3 py-1 min-w-[200px] max-w-[260px]">
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(event) => {
            const audioDuration = event.currentTarget.duration;
            if (Number.isFinite(audioDuration)) setActualDuration(audioDuration);
          }}
          onTimeUpdate={(event) => setProgress(event.currentTarget.currentTime)}
          onEnded={(event) => {
            event.currentTarget.currentTime = 0;
            setProgress(0);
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
        disabled={!src}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
          isOwn
            ? 'bg-indigo-700 text-white hover:bg-indigo-800'
            : 'bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500'
        }`}
        aria-label={isPlaying ? 'Pause voice message' : 'Play voice message'}
      >
        {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
      </button>

      <div className="flex-1 flex flex-col justify-center">
        <div className="flex items-center gap-[2px] h-6" aria-hidden="true">
          {bars.map((height, i) => {
            const barProgress = (i / bars.length) * totalDuration;
            const hasPlayed = barProgress <= progress;

            return (
              <div
                key={i}
                style={{ height: `${height}%` }}
                className={`w-[3px] rounded-full transition-colors duration-200 ${
                  hasPlayed
                    ? isOwn
                      ? 'bg-indigo-800 dark:bg-white'
                      : 'bg-indigo-600 dark:bg-indigo-400'
                    : isOwn
                    ? 'bg-indigo-300 dark:bg-indigo-700'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              />
            );
          })}
        </div>

        <div className="flex justify-between items-center text-[10px] font-mono tabular-nums opacity-75 mt-0.5">
          <span>{formatTime(isPlaying ? progress : totalDuration)}</span>
          <span className="text-[9px]">{src ? (playbackError ? 'Audio unavailable' : 'Voice note') : 'Audio unavailable'}</span>
        </div>
      </div>
    </div>
  );
};
