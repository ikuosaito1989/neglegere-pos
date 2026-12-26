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

export { prepareAudio, playSound } from "./scan-audio";
