import type { ScanSound } from "./scan-sound";

export function prepareAudio(current: AudioContext | null) {
  try {
    const audio =
      current && current.state !== "closed" ? current : new AudioContext();
    void audio.resume().catch(()=>console.warn("POS audio resume failed",{code:"A03"}));
    return audio;
  } catch {
    return null;
  }
}

export function playSound(
  audio: AudioContext | null,
  sound?: ScanSound,
  insufficient = false,
) {
  if (!audio || audio.state === "closed" || !sound?.enabled || !sound.volume)
    return;
  const note = (frequency: number, delay: number, duration: number) => {
    const start = audio.currentTime + delay;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime((0.16 * sound.volume) / 100, start);
    if (sound.tone === "ピッ") {
      // Keep the beep steady, then soften the last 5 ms to avoid a click.
      gain.gain.setValueAtTime(
        (0.16 * sound.volume) / 100,
        start + duration - 0.005,
      );
      gain.gain.linearRampToValueAtTime(0, start + duration);
    } else {
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    }
    tone.connect(gain).connect(audio.destination);
    tone.start(start);
    tone.stop(start + duration);
  };
  if (insufficient) {
    note(330, 0, 0.15);
    note(165, 0.16, 0.24);
    return;
  }
  switch (sound.tone) {
    case "ピッ":
      note(2800, 0, 0.1);
      break;
    case "ポン":
      note(520, 0, 0.26);
      break;
    case "チャリン":
      note(1320, 0, 0.16);
      note(1760, 0.085, 0.29);
      break;
  }
}
