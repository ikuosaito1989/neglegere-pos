import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
export const hex64 = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export const sha40 = (value) =>
  typeof value === "string" && /^[a-f0-9]{40}$/.test(value);

export function candidate({ sha, channel, mode, sequence, percent, zip }) {
  if (
    !sha40(sha) ||
    !hex64(channel) ||
    !["publish", "builtin", "stop"].includes(mode) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    !Number.isInteger(percent) ||
    percent < 1 ||
    percent > 100 ||
    (mode !== "publish" && percent !== 100) ||
    (mode === "publish"
      ? !Buffer.isBuffer(zip) || zip.length === 0
      : zip !== null)
  )
    throw Error("Invalid OTA candidate");
  return {
    sha,
    channel,
    mode,
    sequence,
    percent,
    digest: zip ? digest(zip) : null,
  };
}

if (import.meta.main) {
  const mode = process.env.MODE;
  const record = candidate({
    sha: process.env.GITHUB_SHA,
    channel: process.env.CHANNEL,
    mode,
    sequence: Number(process.env.GITHUB_RUN_NUMBER),
    percent: mode === "publish" ? Number(process.env.PERCENT) : 100,
    zip: mode === "publish" ? readFileSync("update.zip") : null,
  });
  writeFileSync("candidate.json", JSON.stringify(record));
}
