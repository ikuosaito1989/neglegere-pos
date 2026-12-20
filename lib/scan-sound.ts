import { z } from "zod";
import { db, stamp } from "./db";

const schema = z.object({
  enabled: z.boolean(),
  volume: z.number().int().min(0).max(100),
  tone: z.enum(["ピッ", "ポン", "チャリン"]),
});
export type ScanSound = z.infer<typeof schema>;
const id = "scan-sound";
export async function readSound(): Promise<ScanSound> {
  const row = await db.settings.get(id);
  if (row) {
    try {
      return schema.parse(JSON.parse(row.name));
    } catch {
      // Older backups may contain an unrecognized setting.
    }
  }
  return { enabled: true, volume: 50, tone: "ピッ" };
}
export function saveSound(sound: ScanSound) {
  return db.transaction("rw", db.settings, async () => {
    const row = await db.settings.get(id);
    await db.settings.put({
      ...(row ?? stamp(id)),
      updatedAt: Date.now(),
      name: JSON.stringify(sound),
    });
  });
}

export function prepareAudio(current: AudioContext | null) {
  try {
    const audio =
      current && current.state !== "closed" ? current : new AudioContext();
    void audio.resume().catch(console.warn);
    return audio;
  } catch {
    return null;
  }
}

export function playSound(audio: AudioContext | null, sound?: ScanSound, insufficient = false) {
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
