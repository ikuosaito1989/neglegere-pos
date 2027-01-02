import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { candidate, digest } from "./candidate.mjs";
import {
  approvalText,
  distributeCandidate,
  verifyArtifact,
  verifyCandidate,
  verifyPrevious,
  verifyRun,
  verifyZipEntries,
} from "./solo-publish.mjs";
import { release } from "./release.mjs";

const sha = "a".repeat(40);
const channel = "b".repeat(64);
const zip = Buffer.from("synthetic update");
const archive = Buffer.from("synthetic outer zip");
const run = {
  id: 222,
  head_sha: sha,
  head_branch: "main",
  head_repository: { full_name: "ikuosaito1989/neglegere-pos" },
  path: ".github/workflows/ota.yml",
  event: "workflow_dispatch",
  status: "completed",
  conclusion: "success",
  run_attempt: 1,
  run_number: 3,
};
const art = {
  name: "native-ota-candidate",
  expired: false,
  workflow_run: { id: 222, head_sha: sha },
  digest: "sha256:" + digest(archive),
};
const record = candidate({
  sha,
  channel,
  mode: "publish",
  sequence: 3,
  percent: 1,
  zip,
});
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const config = {
  compat: channel,
  key: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
};

test("only exact successful candidate main run and artifact are accepted", () => {
  verifyRun(run, sha, "222");
  verifyArtifact(art, archive, "222", sha);
  for (const change of [
    { head_sha: "c".repeat(40) },
    { head_branch: "other" },
    { path: "other" },
    { run_attempt: 2 },
    { conclusion: "failure" },
    { event: "push" },
    { head_repository: { full_name: "fork/pos" } },
  ])
    assert.throws(() => verifyRun({ ...run, ...change }, sha, 222));
  for (const change of [
    { expired: true },
    { name: "other" },
    { digest: null },
    { workflow_run: { id: 999, head_sha: sha } },
  ])
    assert.throws(() =>
      verifyArtifact({ ...art, ...change }, archive, 222, sha),
    );
  assert.throws(() => verifyArtifact(art, Buffer.from("tampered"), 222, sha));
});
test("candidate binds zip bytes, compatible channel and sequence; explicit owner approval binds each release", () => {
  assert.deepEqual(verifyCandidate(record, zip, sha, 3, config), record);
  assert.throws(() =>
    verifyCandidate(record, Buffer.from("tampered"), sha, 3, config),
  );
  assert.throws(() => verifyCandidate(record, zip, sha, 4, config));
  assert.throws(() => verifyCandidate(record, zip, sha, 3, null));
  assert.throws(() =>
    verifyCandidate(record, zip, sha, 3, { ...config, compat: "c".repeat(64) }),
  );
  assert.throws(() => candidate({ ...record, percent: 0, zip }));
  assert.throws(() => candidate({ ...record, mode: "stop", zip }));
  const builtin = candidate({
    ...record,
    mode: "builtin",
    percent: 100,
    zip: null,
  });
  assert.deepEqual(verifyCandidate(builtin, null, sha, 3, config), builtin);
  assert.notEqual(approvalText(builtin), approvalText(record));
  assert.notEqual(
    approvalText({ ...record, percent: 10 }),
    approvalText(record),
  );
});
test("fail closed for tampered/current pointer and archive structure", () => {
  const old = release(config, privateKey, zip, 2, 1);
  verifyPrevious(old, config, channel, 3);
  assert.throws(() =>
    verifyPrevious({ ...old, payload: old.payload + " " }, config, channel, 3),
  );
  assert.throws(() => verifyPrevious(old, config, channel, 2));
  assert.throws(() => verifyPrevious(old, config, "c".repeat(64), 3));
  assert.equal(verifyZipEntries("candidate.json\nupdate.zip"), true);
  assert.equal(verifyZipEntries("candidate.json"), false);
  for (const input of [
    "../candidate.json\nupdate.zip",
    "candidate.json\ncandidate.json",
    "candidate.json\nprivate-key.pem",
  ])
    assert.throws(() => verifyZipEntries(input));
});
test("CI produces candidates only; no signing, distribution, cloud credentials or secrets", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/ota.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /policy.test.mjs/);
  assert.match(workflow, /npm --prefix native test/);
  assert.match(workflow, /native\/ota\/candidate.mjs/);
  assert.match(workflow, /native-ota-candidate/);
  assert.doesNotMatch(
    workflow,
    /secrets\.|AWS_|aws s3|release.mjs|environment: pos-native-ota|distribute:/,
  );
});

test("distribution writes signed pointer last and refuses corrupt uploaded bytes or advanced main", async () => {
  for (const failure of ["none", "corrupt", "advanced", "stale", "wrong-key"]) {
    const trace = [];
    let currentChecks = 0;
    await (async () => {
      const attempt = distributeCandidate({
        record,
        zip,
        config,
        key:
          failure === "wrong-key"
            ? generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
            : privateKey,
        currentPointer: () =>
          failure === "stale" ? release(config, privateKey, zip, 3, 1) : null,
        stillCurrent: () => ++currentChecks < 2 || failure !== "advanced",
        uploadBundle: () => trace.push("bundle"),
        readBundle: () => {
          trace.push("verify bytes");
          return failure === "corrupt" ? Buffer.from("bad") : zip;
        },
        writePointer: (manifest) => {
          assert.equal(JSON.parse(manifest.payload).digest, record.digest);
          trace.push("pointer");
        },
        verifyPublic: () => trace.push("public"),
      });
      if (failure === "none") {
        await attempt;
        assert.deepEqual(trace, [
          "bundle",
          "verify bytes",
          "pointer",
          "public",
        ]);
      } else {
        await assert.rejects(attempt);
        assert.ok(!trace.includes("pointer"));
      }
    })();
  }
});
