import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { stage } from "./policy.mts";
import { release } from "./release.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const config = {
  endpoint: "https://updates.invalid",
  compat: "test",
  key: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
};
const zip = Buffer.from("synthetic bundle");
const signed = (sequence = 2, percent = 100, bytes = zip) =>
  release(config, privateKey, bytes, sequence, percent);
const digest = JSON.parse(signed().payload).digest;
function fixture() {
  const store = new Map([["pos.ota.bucket", "20"]]);
  const next = [],
    downloads = [],
    blocked = [];
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  };
  const device = {
    getBlockedBundles: async () => ({ bundleIds: blocked }),
    getBundles: async () => ({ bundleIds: [] }),
    async downloadBundle({ bundleId, url, signature, checksum }) {
      downloads.push(bundleId);
      assert.equal(url, config.endpoint + "/test/" + digest + ".zip");
      assert.equal(checksum, digest);
      assert.ok(
        verify("sha256", zip, publicKey, Buffer.from(signature, "base64")),
      );
      assert.ok(
        !verify(
          "sha256",
          Buffer.from("corrupt"),
          publicKey,
          Buffer.from(signature, "base64"),
        ),
      );
    },
    setNextBundle: async ({ bundleId }) => next.push(bundleId),
  };
  const run = (
    data = signed(),
    platform = "ios",
    current = null,
    safe = () => true,
    cfg = config,
  ) =>
    stage(cfg, platform, current, device, safe, storage, async () =>
      Response.json(data),
    );
  return { run, device, next, downloads, blocked };
}

for (const os of ["ios", "android"])
  test(
    os + " stages only a verified bundle, then accepts signed builtin rollback",
    async () => {
      const f = fixture();
      await f.run(signed(), os);
      await f.run(signed(), os, digest);
      await f.run(signed(3, 100, null), os, digest);
      assert.deepEqual(f.next, [digest, null]);
      assert.deepEqual(f.downloads, [digest]);
    },
  );
test("tamper, incompatible contract, wrong platform, expired, outside cohort and replay", async (t) => {
  const f = fixture();
  const bad = signed();
  bad.payload += " ";
  await f.run(bad);
  await f.run(signed(), "ios", null, () => true, {
    ...config,
    compat: "different",
  });
  await f.run(signed(), "web");
  const stale = signed();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 8 * 86400000 });
  await f.run(stale);
  await f.run(signed(8, 20));
  await f.run(signed(7));
  assert.deepEqual(f.downloads, []);
  await f.run(signed(9, 21));
  assert.deepEqual(f.next, [digest]);
});
test("blocked version and busy checkout skip download", async () => {
  const f = fixture();
  await f.run(signed(), "ios", null, () => false);
  f.blocked.push(digest);
  await f.run();
  assert.deepEqual(f.downloads, []);
  assert.deepEqual(f.next, []);
});
test("no activation after interrupted or rejected download, or input begun during download", async () => {
  const f = fixture();
  await f.run(signed(), "android", null, () => !f.downloads.length);
  assert.deepEqual(f.downloads, [digest]);
  for (const error of ["offline", "storage full", "invalid signature"]) {
    f.device.downloadBundle = async () => {
      throw Error(error);
    };
    await assert.rejects(f.run(), { message: error });
  }
  assert.deepEqual(f.next, []);
});
test("refuse mismatched signing key or invalid rollout", () => {
  assert.throws(() =>
    release({ ...config, key: "other" }, privateKey, zip, 3, 100),
  );
  assert.throws(() => signed(1, 101));
});
