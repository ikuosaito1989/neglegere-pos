import { readFileSync } from "node:fs";
import { createHash, createPublicKey } from "node:crypto";
import { fileURLToPath } from "node:url";
export const root = fileURLToPath(new URL("../../", import.meta.url));
export const endpoint = "https://pos-updates.neglegere.com";
export function settings() {
  const read = (path) => readFileSync(root + path);
  const cfg = JSON.parse(read("native/capacitor.config.json"));
  const plugin = cfg.plugins.LiveUpdate;
  const installed = cfg.includePlugins?.includes(
    "@capawesome/capacitor-live-update",
  );
  if (!plugin && !installed) return null;
  if (
    !installed ||
    !plugin?.publicKey ||
    plugin.readyTimeout !== 30000 ||
    plugin.autoDeleteBundles !== true ||
    plugin.autoBlockRolledBackBundles !== true ||
    plugin.autoUpdateStrategy !== "none" ||
    plugin.appId
  )
    throw Error("Invalid OTA settings");
  const key = createPublicKey(plugin.publicKey);
  if (
    key.asymmetricKeyType !== "rsa" ||
    key.asymmetricKeyDetails.modulusLength !== 2048 ||
    key.export({ type: "spki", format: "pem" }).trim() !==
      plugin.publicKey.trim()
  )
    throw Error("Expected RSA-2048 SPKI PEM");
  // A change to these contracts requires a fresh store binary. Bump the
  // epoch for server contract changes not visible in these files.
  const hash = createHash("sha256").update("pos-ota-epoch-1");
  for (const path of [
    "native/capacitor.config.json",
    "native/package-lock.json",
    "native/main.mts",
    "native/session.mts",
    "native/ota/config.mjs",
    "native/ios/App/App/AppDelegate.swift",
    "native/ios/App/App/SceneDelegate.swift",
    "native/ios/App/App/Info.plist",
    "native/android/app/src/main/AndroidManifest.xml",
    "native/android/app/src/main/java/com/neglegere/pos/MainActivity.java",
    "native/android/app/build.gradle",
    "lib/store.ts",
    "lib/platform.ts",
    "native/ota/client.mts",
    "native/ota/policy.mts",
    "native/build.mjs",
    "lib/db.ts",
    "lib/shared.ts",
    "lib/shared-offline.ts",
    "lib/shops.ts",
    "lib/shared-logout.ts",
    "lib/sales.ts",
  ])
    hash.update(read(path));
  return {
    endpoint,
    compat: hash.digest("hex"),
    key: key.export({ type: "spki", format: "der" }).toString("base64"),
  };
}
