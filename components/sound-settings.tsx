import { useEffect, useRef, useState } from "react";
import {
  playSound,
  prepareAudio,
  readSound,
  saveSound,
  type ScanSound,
} from "../lib/scan-sound";
import { fail, notify } from "../lib/store";
import { Button } from "./button";
import { BackHeading } from "./back-heading";

export function SoundSettings({ onBack, prepared }: {onBack?: () => void;prepared?:ScanSound} = {}) {
  const [sound, setSound] = useState<ScanSound|undefined>(prepared);
  const [pending, setPending] = useState(0);
  const audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    if(!prepared)void readSound().then(setSound).catch(fail);
    return () => {
      void audio.current?.close();
    };
  }, [prepared]);
  if (!sound) return onBack ? <section><BackHeading title="スキャン音" onBack={onBack} /><p role="status">読み込み中…</p></section> : null;
  function change(next: ScanSound) {
    setSound(next);
    setPending((count) => count + 1);
    void saveSound(next)
      .catch(fail)
      .finally(() => setPending((count) => count - 1));
  }
  return (
    <section aria-label="スキャン音" aria-busy={pending > 0}>
      {onBack ? <BackHeading title="スキャン音" onBack={onBack} /> : <h2>スキャン音</h2>}
      <label>
        <input
          type="checkbox"
          checked={sound.enabled}
          onChange={(e) => change({ ...sound, enabled: e.target.checked })}
        />{" "}
        読み取り時に音を鳴らす
      </label>
      <label>
        音の種類
        <select
          disabled={!sound.enabled}
          value={sound.tone}
          onChange={(e) =>
            change({ ...sound, tone: e.target.value as ScanSound["tone"] })
          }
        >
          {["ピッ", "ポン", "チャリン"].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label>
        音量 {sound.volume}%
        <input
          aria-label="スキャン音量"
          type="range"
          min="0"
          max="100"
          disabled={!sound.enabled}
          value={sound.volume}
          onChange={(e) => change({ ...sound, volume: Number(e.target.value) })}
        />
      </label>
      <Button
        variant="outline"
        disabled={!sound.enabled || !sound.volume}
        onClick={() => {
          audio.current = prepareAudio(audio.current);
          if (!audio.current) return notify("この端末では試聴できません");
          playSound(audio.current, sound);
        }}
      >
        試聴する
      </Button>
    </section>
  );
}
