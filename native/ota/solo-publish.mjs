// Owner-operated publication. No signing or R2 credentials ever enter Actions.
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, verify } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { candidate, digest, hex64, sha40 } from "./candidate.mjs";
import { settings, root, endpoint } from "./config.mjs";
import { release } from "./release.mjs";

const repo = "ikuosaito1989/neglegere-pos";
const workflow = ".github/workflows/ota.yml";

const bucket = "neglegere-pos-updates";
const profile = "pos-native-ota";

function run(command, args, { binary = false, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    maxBuffer: 128 * 1024 ** 2,
  });
  if (result.status !== 0)
    throw Error(command + " failed: " + String(result.stderr ?? "").trim());
  return binary ? result.stdout : result.stdout.toString().trim();
}
const api = (path) =>
  JSON.parse(
    run("gh", ["api", "--method", "GET", "repos/" + repo + "/" + path]),
  );
const git = (...args) => run("git", args);
const currentMain = () => api("commits/main").sha;

export function verifyRun(run, sha, runId) {
  if (
    !sha40(sha) ||
    String(run.id) !== String(runId) ||
    run.head_sha !== sha ||
    run.head_branch !== "main" ||
    run.head_repository?.full_name !== repo ||
    run.path !== workflow ||
    run.event !== "workflow_dispatch" ||
    run.status !== "completed" ||
    run.conclusion !== "success" ||
    run.run_attempt !== 1 ||
    !Number.isSafeInteger(run.run_number) ||
    run.run_number < 1
  )
    throw Error(
      "Run is not a successful first-attempt candidate for current main",
    );
}
export function verifyArtifact(artifact, bytes, runId, sha) {
  if (
    artifact.name !== "native-ota-candidate" ||
    artifact.expired !== false ||
    String(artifact.workflow_run?.id) !== String(runId) ||
    artifact.workflow_run?.head_sha !== sha ||
    artifact.digest !== "sha256:" + digest(bytes)
  )
    throw Error("Artifact provenance or digest is invalid");
}
export function verifyCandidate(record, zip, sha, runNumber, config) {
  if (!record || record.sha !== sha || record.sequence !== runNumber)
    throw Error("Candidate does not match reviewed main or run number");
  const expected = candidate({ ...record, zip });
  if (
    record.digest !== expected.digest ||
    (record.mode === "publish" && (!config || config.compat !== record.channel))
  )
    throw Error("Candidate bytes or binary compatibility do not match");
  return expected;
}
export function approvalText(record) {
  return [
    record.mode.toUpperCase(),
    record.sha.slice(0, 12),
    record.channel.slice(0, 12),
    record.digest?.slice(0, 12) ?? "builtin",
    record.sequence,
    record.percent,
  ].join(" ");
}
export function verifyPrevious(previous, config, channel, sequence) {
  if (!previous) return;
  const pub = createPublicKey({
    key: Buffer.from(config.key, "base64"),
    format: "der",
    type: "spki",
  });
  if (
    typeof previous.payload !== "string" ||
    typeof previous.signature !== "string" ||
    !verify(
      "sha256",
      Buffer.from(previous.payload),
      pub,
      Buffer.from(previous.signature, "base64"),
    )
  )
    throw Error(
      "Existing pointer has an invalid signature; use emergency stop if necessary",
    );
  const payload = JSON.parse(previous.payload);
  if (
    payload.compat !== channel ||
    !Number.isSafeInteger(payload.sequence) ||
    payload.sequence >= sequence
  )
    throw Error("Existing pointer is not older; create a new candidate run");
}
// The pointer is the only activation operation. Do not write it before the
// signed candidate, exact uploaded bytes, latest main and monotonicity pass.
export async function distributeCandidate({
  record,
  zip,
  config,
  key,
  stillCurrent,
  currentPointer,
  uploadBundle,
  readBundle,
  writePointer,
  verifyPublic,
}) {
  verifyPrevious(
    await currentPointer(),
    config,
    record.channel,
    record.sequence,
  );
  if (!(await stillCurrent())) throw Error("main advanced before distribution");
  const manifest = release(config, key, zip, record.sequence, record.percent);
  if (zip) {
    await uploadBundle(zip, record.digest);
    if (digest(await readBundle(record.digest)) !== record.digest)
      throw Error("Uploaded bundle hash mismatch");
  }
  if (!(await stillCurrent()))
    throw Error("main advanced, pointer remains unchanged");
  verifyPrevious(
    await currentPointer(),
    config,
    record.channel,
    record.sequence,
  );
  await writePointer(manifest);
  await verifyPublic(manifest);
}
export function verifyZipEntries(entries) {
  const names = entries.split(/\r?\n/).filter(Boolean);
  if (
    names.length < 1 ||
    names.length !== new Set(names).size ||
    !names.includes("candidate.json") ||
    names.some((n) => !["candidate.json", "update.zip"].includes(n))
  )
    throw Error("Unexpected files in candidate artifact");
  return names.includes("update.zip");
}

function aws(...args) {
  // Prevent an unrelated inherited AWS credential or endpoint overriding this dedicated profile.
  const endpoint = process.env.POS_OTA_R2_ENDPOINT;
  if (
    !/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint ?? "")
  )
    throw Error(
      "Set POS_OTA_R2_ENDPOINT to your dedicated Cloudflare R2 S3 API endpoint",
    );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("AWS_")),
  );
  return run(
    "aws",
    [
      "--profile",
      profile,
      "--endpoint-url",
      endpoint,
      "--region",
      "auto",
      ...args,
    ],
    { env },
  );
}
function previousPointer(key, dir) {
  const summary = JSON.parse(
    aws(
      "s3api",
      "list-objects-v2",
      "--bucket",
      bucket,
      "--prefix",
      key,
      "--max-keys",
      "2",
      "--output",
      "json",
    ),
  );
  if (!summary.Contents?.some((entry) => entry.Key === key)) return null;
  const file = resolve(dir, "previous.json");
  aws("s3api", "get-object", "--bucket", bucket, "--key", key, file);
  return JSON.parse(readFileSync(file, "utf8"));
}
function keyFile(path) {
  const absolute = realpathSync(path);
  const rel = relative(realpathSync(root), absolute);
  const stat = lstatSync(absolute);
  if (
    !stat.isFile() ||
    (rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel)) ||
    (stat.mode & 0o077) !== 0
  )
    throw Error(
      "Signing key must be a private file (0600) outside the repository",
    );
  return createPrivateKey(readFileSync(absolute));
}

async function main() {
  const [runId, installedSha, path, ...rest] = process.argv.slice(2);
  if (
    !/^\d+$/.test(runId ?? "") ||
    !sha40(installedSha) ||
    rest.length ||
    !path
  )
    throw Error(
      "Usage: node native/ota/solo-publish.mjs RUN_ID INSTALLED_BINARY_SHA PRIVATE_KEY_PATH",
    );
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Human approval in an interactive terminal is required");
  if (git("status", "--porcelain") !== "")
    throw Error("Use a clean dedicated main checkout");
  const sha = git("rev-parse", "HEAD");
  if (git("branch", "--show-current") !== "main" || currentMain() !== sha)
    throw Error("Checkout latest main first");
  git("merge-base", "--is-ancestor", installedSha, sha);
  const runInfo = api("actions/runs/" + runId);
  verifyRun(runInfo, sha, runId);
  const artifacts = api(
    "actions/runs/" + runId + "/artifacts",
  ).artifacts.filter((a) => a.name === "native-ota-candidate");
  if (artifacts.length !== 1 || !Number.isSafeInteger(artifacts[0].id))
    throw Error("Expected exactly one candidate artifact");
  const art = artifacts[0];
  const bytes = run(
    "gh",
    [
      "api",
      "--method",
      "GET",
      "repos/" + repo + "/actions/artifacts/" + art.id + "/zip",
    ],
    { binary: true },
  );
  verifyArtifact(art, bytes, runId, sha);
  const lock = resolve(tmpdir(), "neglegere-pos-ota-publish.lock");
  mkdirSync(lock, { mode: 0o700 }); // fail closed if another local publisher is active
  let dir;
  try {
    dir = mkdtempSync(resolve(tmpdir(), "pos-ota-"));
    const archive = resolve(dir, "candidate.zip");
    writeFileSync(archive, bytes, { mode: 0o600 });
    const hasZip = verifyZipEntries(run("unzip", ["-Z1", archive]));
    const zip = hasZip
      ? run("unzip", ["-p", archive, "update.zip"], { binary: true })
      : null;
    const record = verifyCandidate(
      JSON.parse(run("unzip", ["-p", archive, "candidate.json"])),
      zip,
      sha,
      runInfo.run_number,
      settings(),
    );
    if (!hex64(record.channel)) throw Error("Invalid channel");
    if (record.mode === "publish") {
      const deploy = api(
        "actions/workflows/deploy-pos.yml/runs?branch=main&head_sha=" +
          sha +
          "&event=push&per_page=1",
      ).workflow_runs?.[0];
      if (
        deploy?.head_sha !== sha ||
        deploy.status !== "completed" ||
        deploy.conclusion !== "success"
      )
        throw Error("Current main has not passed production deploy");
    }
    const baseConfig = settings();
    if (record.mode !== "stop" && !baseConfig)
      throw Error("OTA disabled in binary config");
    // Print the summary and exact full-diff command. The owner must review
    // the complete diff and device test evidence before agreeing.
    console.log(git("diff", "--stat", installedSha, sha));
    console.log(
      "Review full installed-binary diff separately: git diff " +
        installedSha +
        " " +
        sha,
    );
    console.log(JSON.stringify(record, null, 2));
    console.log(
      "Confirm actual iPhone/Android test evidence, permitted scope and exact candidate. Do not continue if uncertain.",
    );
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    let confirmation;
    try {
      confirmation = await rl.question(
        "Type exactly: " + approvalText(record) + "\n> ",
      );
    } finally {
      rl.close();
    }
    if (confirmation !== approvalText(record))
      throw Error("Approval did not match; no publication");
    if (currentMain() !== sha || git("status", "--porcelain") !== "")
      throw Error("main or checkout changed during approval");
    const target = "s3://" + bucket + "/" + record.channel + "/";
    const pointerKey = record.channel + "/latest.json";
    const responseUrl = endpoint + "/" + pointerKey;
    if (record.mode === "stop") {
      aws("s3", "rm", target + "latest.json");
      if (previousPointer(pointerKey, dir))
        throw Error("Stop not verified in R2");
      const stopped = await fetch(responseUrl, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (stopped.status !== 404)
        throw Error(
          "Pointer removed but public response not yet 404; inspect cache",
        );
      console.log(
        "Stopped future fetches; already staged or applied updates are unaffected.",
      );
      return;
    }
    const config = { ...baseConfig, compat: record.channel };
    const key = keyFile(path); // Not sent to external commands or GitHub.
    await distributeCandidate({
      record,
      zip,
      config,
      key,
      stillCurrent: () =>
        currentMain() === sha && git("status", "--porcelain") === "",
      currentPointer: () => previousPointer(pointerKey, dir),
      uploadBundle: (bytes, hash) => {
        const bundle = resolve(dir, hash + ".zip");
        writeFileSync(bundle, bytes, { mode: 0o600 });
        aws(
          "s3",
          "cp",
          bundle,
          target + hash + ".zip",
          "--content-type",
          "application/zip",
        );
      },
      readBundle: (hash) => {
        const check = resolve(dir, "verified.zip");
        aws(
          "s3api",
          "get-object",
          "--bucket",
          bucket,
          "--key",
          record.channel + "/" + hash + ".zip",
          check,
        );
        return readFileSync(check);
      },
      writePointer: (manifest) => {
        const file = resolve(dir, "latest.json");
        writeFileSync(file, JSON.stringify(manifest), { mode: 0o600 });
        aws(
          "s3",
          "cp",
          file,
          target + "latest.json",
          "--content-type",
          "application/json",
          "--cache-control",
          "no-store",
        );
      },
      verifyPublic: async (manifest) => {
        const response = await fetch(responseUrl, {
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        if (
          !response.ok ||
          !response.headers.get("cache-control")?.includes("no-store") ||
          (await response.text()) !== JSON.stringify(manifest)
        )
          throw Error(
            "Pointer was written but public verification failed; inspect R2 immediately",
          );
      },
    });
    console.log("Verified published signed pointer: " + responseUrl);
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
    rmdirSync(lock);
  }
}
if (import.meta.main) await main();
