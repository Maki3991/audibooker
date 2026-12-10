import { Volume2, VolumeX } from "lucide-react";
import { type CSSProperties, type RefObject, useEffect, useState } from "react";

const VOLUME_KEY = "audibooker-volume";

const supportsVolumeControl = () => {
  try {
    const audio = document.createElement("audio");
    audio.volume = 0.5;
    return audio.volume === 0.5;
  } catch {
    return false;
  }
};

const loadVolume = () => {
  try {
    const volume = Number(window.localStorage.getItem(VOLUME_KEY) ?? "1");
    if (Number.isFinite(volume) && volume >= 0 && volume <= 1) return volume;
  } catch {
    // Use the default volume if browser storage is unavailable.
  }
  return 1;
};

export default function VolumeControl({ audioRef }: { audioRef: RefObject<HTMLAudioElement | null> }) {
  const [adjustable] = useState(supportsVolumeControl);
  const [volume, setVolume] = useState(loadVolume);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !adjustable) return;
    audio.volume = loadVolume();

    const syncVolume = () => setVolume(audio.volume);
    syncVolume();
    audio.addEventListener("volumechange", syncVolume);
    return () => audio.removeEventListener("volumechange", syncVolume);
  }, [audioRef, adjustable]);

  useEffect(() => {
    if (!adjustable) return;
    const save = window.setTimeout(() => {
      try {
        window.localStorage.setItem(VOLUME_KEY, String(volume));
      } catch {
        // Volume still works for the current session.
      }
    }, 200);
    return () => window.clearTimeout(save);
  }, [adjustable, volume]);

  const percent = Math.round(volume * 100);
  const VolumeIcon = adjustable && percent === 0 ? VolumeX : Volume2;

  return (
    <div className="mobile-player-volume">
      <VolumeIcon size={24} aria-hidden="true" />
      {adjustable ? (
        <>
          <input
            aria-label="播放音量"
            aria-valuetext={`${percent}%`}
            className="volume-slider"
            type="range"
            min={0}
            max={100}
            value={percent}
            style={{ "--volume-percent": `${percent}%` } as CSSProperties}
            onChange={(event) => {
              const audio = audioRef.current;
              if (!audio) return;
              audio.volume = event.target.valueAsNumber / 100;
              setVolume(audio.volume);
            }}
          />
          <span aria-hidden="true">{percent}%</span>
        </>
      ) : (
        <span>请用设备音量键调节</span>
      )}
    </div>
  );
}
