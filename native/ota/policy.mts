import type { LiveUpdatePlugin } from "@capawesome/capacitor-live-update";

export type Config = { endpoint: string; compat: string; key: string };
type Device = Pick<
  LiveUpdatePlugin,
  | "getBlockedBundles"
  | "getBundles"
  | "downloadBundle"
  | "setNextBundle"
  | "deleteBundle"
>;
const algorithm = "RSASSA-PKCS1-v1_5";
const decode = (value: string) =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

export async function stage(
  config: Config,
  platform: string,
  current: string | null,
  device: Device,
  safe: () => Promise<boolean>,
  storage: Storage,
  request = fetch,
) {
  if (!["ios", "android"].includes(platform) || !(await safe())) return;
  const base = config.endpoint + "/" + config.compat;
  const response = await request(base + "/latest.json", {
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return;
  const { payload, signature } = await response.json();
  if (typeof payload !== "string" || payload.length > 4096) return;
  const key = await crypto.subtle.importKey(
    "spki",
    decode(config.key),
    { name: algorithm, hash: "SHA-256" },
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      algorithm,
      key,
      decode(signature),
      new TextEncoder().encode(payload),
    ))
  )
    return;
  const {
    compat,
    platforms,
    expires,
    sequence,
    percent,
    digest,
    zipSignature,
  } = JSON.parse(payload);
  const prefix = "pos.ota." + config.compat;
  const seen = Number(storage.getItem(prefix));
  if (
    compat !== config.compat ||
    !Array.isArray(platforms) ||
    !platforms.includes(platform) ||
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    !(sequence >= seen) ||
    !Number.isInteger(percent) ||
    percent < 0 ||
    percent > 100
  )
    return;
  storage.setItem(prefix, String(sequence));
  const bucketKey = "pos.ota.bucket";
  const bucket = Number(
    storage.getItem(bucketKey) ?? Math.floor(Math.random() * 100),
  );
  if (!Number.isInteger(bucket) || bucket < 0 || bucket >= 100) return;
  storage.setItem(bucketKey, String(bucket));
  if (bucket >= percent || current === digest) return;
  if (digest !== null) {
    if (
      typeof digest !== "string" ||
      !/^[a-f0-9]{64}$/.test(digest) ||
      typeof zipSignature !== "string" ||
      decode(zipSignature).length !== 256 ||
      (await device.getBlockedBundles()).bundleIds.includes(digest)
    )
      return;
    // Never activate a leftover extraction after an interrupted download.
    if ((await device.getBundles()).bundleIds.includes(digest)) {
      await device.deleteBundle({ bundleId: digest });
    }
    if (!(await safe())) return;
    await device.downloadBundle({
      bundleId: digest,
      url: base + "/" + digest + ".zip",
      checksum: digest,
      signature: zipSignature,
    });
  }
  // No reload. Keep even a signed rollback out of active transactions.
  if (
    (await safe()) &&
    Date.now() < expires &&
    Number(storage.getItem(prefix)) === sequence
  )
    await device.setNextBundle({ bundleId: digest });
}
