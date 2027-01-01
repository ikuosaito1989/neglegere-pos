import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { settings } from "./config.mjs";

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

if (import.meta.main) {
  const config = settings();
  if (!config) throw Error("OTA disabled");
  const action = process.env.MODE;
  if (!["publish", "builtin"].includes(action)) throw Error("Invalid mode");
  if (!config || !/^[a-f0-9]{64}$/.test(process.env.CHANNEL))
    throw Error("Bad channel");
  if (action === "builtin") config.compat = process.env.CHANNEL;
  if (config.compat !== process.env.CHANNEL) throw Error("Incompatible binary");
  const zip = action === "publish" ? readFileSync("update.zip") : null;
  const manifest = release(
    config,
    createPrivateKey(process.env.OTA_SIGNING_KEY),
    zip,
    Number(process.env.GITHUB_RUN_NUMBER),
    zip ? Number(process.env.PERCENT) : 100,
  );
  mkdirSync("out");
  if (zip)
    writeFileSync("out/" + JSON.parse(manifest.payload).digest + ".zip", zip);
  writeFileSync("out/latest.json", JSON.stringify(manifest));
  console.log(config.compat);
}
