// Run only in a disposable checkout. Never sign production files.
import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { settings, root } from "./config.mjs";
import { release } from "./release.mjs";

process.chdir(root);
if (process.env.OTA_DISPOSABLE_CHECKOUT !== "yes" || settings())
  throw Error("Use a disposable, OTA-disabled checkout");
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const path = "native/capacitor.config.json";
const config = JSON.parse(readFileSync(path));
config.includePlugins.push("@capawesome/capacitor-live-update");
config.plugins.LiveUpdate = {
  autoUpdateStrategy: "none",
  autoDeleteBundles: true,
  readyTimeout: 30000,
  autoBlockRolledBackBundles: true,
  publicKey: publicKey.export({ format: "pem", type: "spki" }),
};
writeFileSync(path, JSON.stringify(config, null, 2) + "\n");
execFileSync("npm", ["--prefix", "native", "run", "sync"], {
  stdio: "inherit",
});
const zip = execFileSync("zip", ["-q", "-X", "-r", "-", "."], {
  cwd: "native/www",
  maxBuffer: 32 * 1024 * 1024,
});
const manifest = release(settings(), privateKey, zip, 1, 100);
if (
  !verify(
    "sha256",
    zip,
    publicKey,
    Buffer.from(JSON.parse(manifest.payload).zipSignature, "base64"),
  )
)
  throw Error("ZIP signature");
console.log("Verified ZIP bytes", zip.length);
execFileSync(
  process.execPath,
  ["--test", "--test-name-pattern=OTA smoke", "native/test.mjs"],
  {
    stdio: "inherit",
    env: { ...process.env, OTA_MOCK: JSON.stringify(manifest) },
  },
);
