import { createHash, createPublicKey, sign } from "node:crypto";

export function release(config, privateKey, zip, sequence, percent) {
  if (
    !config ||
    createPublicKey(privateKey)
      .export({ type: "spki", format: "der" })
      .toString("base64") !== config.key
  )
    throw Error("Signing key does not match binary");
  if (
    !Number.isSafeInteger(sequence) ||
    sequence <= 0 ||
    !Number.isInteger(percent) ||
    percent < 1 ||
    percent > 100
  )
    throw Error("Invalid rollout");
  const signature = (bytes) =>
    sign("sha256", bytes, privateKey).toString("base64");
  const payload = JSON.stringify({
    compat: config.compat,
    platforms: ["ios", "android"],
    sequence,
    percent,
    expires: Date.now() + 7 * 86400000,
    digest: zip ? createHash("sha256").update(zip).digest("hex") : null,
    zipSignature: zip ? signature(zip) : null,
  });
  return { payload, signature: signature(Buffer.from(payload)) };
}
