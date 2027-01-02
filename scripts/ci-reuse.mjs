// Read-only policy for main CI. Run the version from the last publicly verified
// deployment, never a classifier supplied by the candidate PR. Return full CI
// on any missing, stale, ambiguous or malformed GitHub/Git evidence.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const REPOSITORY = "ikuosaito1989/neglegere-pos";
const REPOSITORY_ID = 1501902757;
const CI_PATH = ".github/workflows/ci.yml";
const DEPLOY_PATH = ".github/workflows/deploy-pos.yml";
const NATIVE_PATH = ".github/workflows/native.yml";
const CI_ID = 459131035;
const DEPLOY_ID = 468788320;
const NATIVE_ID = 475215118;
const FULL_STEPS = [
  "Set up Node", "Install dependencies", "Check deploy verifier", "Test CI policy",
  "Type check", "Lint", "Unit tests", "Build", "Install Chromium", "Browser tests", "Worker build"
];
const INITIAL_STEPS = ["Checkout source", "Confirm source identity", "Determine CI scope"];
const ATTEST_STEPS = ["Checkout source", "Record tested tree", "Upload CI evidence"];
const SHADOW = "Confirm shadow candidate";
const REUSED = "Confirm reused CI";
const LP_ONLY = "Confirm LP-only scope";
const DEPLOY_STEPS = ["Run actions/checkout@v4", "Run actions/setup-node@v4",
  "Run npm ci", "Run npm run build", "Run npm run worker", "Deploy neglegere-pos", "Verify public POS release"];
const SHA = /^[0-9a-f]{40}$/;
const POSITIVE = v => Number.isSafeInteger(v) && v > 0;
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const MAX_ARTIFACT = 32 * 1024;
const MAX_NATIVE_LOG = 1024 * 1024;
const time = value => typeof value === "string" ? Date.parse(value) : NaN;
const repo = value => value?.id === REPOSITORY_ID && value.full_name === REPOSITORY;
class PolicyError extends Error {}
const check = (condition, reason) => { if (!condition) throw new PolicyError(reason); };
const hash = value => typeof value === "string" && SHA.test(value);
const step = (job, name, conclusion = "success") =>
  job?.steps?.filter(s => s.name === name).length === 1 &&
  job.steps.find(s => s.name === name)?.status === "completed" &&
  job.steps.find(s => s.name === name)?.conclusion === conclusion;
const allSteps = (job, names, conclusion) => names.every(name => step(job, name, conclusion));
const completeJob = (job, run) =>
  job?.run_id === run.id && job.run_attempt === run.run_attempt &&
  job.head_sha === run.head_sha && job.status === "completed" &&
  job.conclusion === "success" && step(job, "Set up job") && step(job, "Complete job");
const onlyJob = (jobs, name) => jobs.filter(j => j.name === name).length === 1
  ? jobs.find(j => j.name === name) : undefined;
const regularStepSet = (job, optional) =>
  Array.isArray(job.steps) && job.steps.every(s => s.status === "completed" &&
    (s.conclusion === "success" || (s.conclusion === "skipped" && optional.includes(s.name))));
const list = (result, key) => {
  check(Array.isArray(result?.[key]) && result.total_count === result[key].length &&
    result[key].length <= 100, "incomplete paginated result");
  return result[key];
};
function workflowRun(run, path, id, event) {
  return repo(run?.repository) && repo(run?.head_repository) && run.path === path &&
    run.workflow_id === id && run.event === event && POSITIVE(run.id) &&
    POSITIVE(run.run_attempt) && hash(run.head_sha) && run.status === "completed" &&
    run.conclusion === "success" && run.head_commit?.id === run.head_sha;
}

// The complete selected production and test-case tree is still compared to the
// attested Git tree. Changes to how CI executes tests/builds (including any
// workflow, runner config, package scripts/lock, CI scripts, test fixtures,
// and unknown root paths) additionally require a full main run. Test cases
// themselves can change: they belong to the exact tree that passed all checks.
// These are known POS app artifacts or test cases, not Web CI execution
// machinery. A native path additionally requires successful exact native PR
// evidence. Keep this list finite: no blanket native/, scripts/ or tests/ glob.
const NATIVE_APP_PATHS = new Set([
  "native/README.md", "native/main.mts", "native/help.mts", "native/image.mjs",
  "native/link.mjs", "native/session.mts", "native/share.mts", "native/test.mjs",
  "native/android/app/src/main/java/com/neglegere/pos/MainActivity.java",
  "native/android/app/src/main/java/com/neglegere/pos/PosFeedbackPlugin.java",
  "native/ios/App/App/AppDelegate.swift", "native/ios/App/App/SceneDelegate.swift",
  "native/ios/App/App/Base.lproj/Main.storyboard"
]);
const SHARED_SEARCH_CASE = "tests/search-scroll-scenario.mjs";
const NON_CONTROL_PATHS = new Set([
  "AGENTS.md", "scripts/generate-product-category-vectors.mjs", SHARED_SEARCH_CASE
]);
function needsNativeProof(paths) {
  return paths.some(path => NATIVE_APP_PATHS.has(path) || path === SHARED_SEARCH_CASE);
}
export function trustedChangePaths(paths) {
  return Array.isArray(paths) && paths.every(path =>
    typeof path === "string" && path.length > 0 && !/[\0\r\n]/.test(path) &&
    !path.split("/").some(p => !p || p === "." || p === "..") &&
    (/^(?:app|components|lib|public|docs)\//.test(path) ||
      /^tests\/[^/]+\.(?:spec|test)\.ts$/.test(path) ||
      ["version.json", "README.md", "PLAN.md"].includes(path) ||
      NATIVE_APP_PATHS.has(path) || NON_CONTROL_PATHS.has(path)));
}
// Native CI runs independently on the PR. Main Web verification does not
// execute native jobs; allowing a native app path never skips those PR jobs.
// GitHub's latest run must be successful. "filter=latest" preserves a
// successful job after a different failed job is rerun; each actual checkout
// must still be the *same immutable merge commit* as the Web attestation.
function nativeJobIdentity(job, run) {
  return job?.run_id === run.id && POSITIVE(job.run_attempt) &&
    job.run_attempt <= run.run_attempt && job.head_sha === run.head_sha &&
    job.status === "completed";
}
const NATIVE_BUNDLE_STEPS = [
  "Run actions/checkout@v4", "Run actions/setup-node@v4",
  "Run npm ci && npm ci --prefix native", "Run npm --prefix native run check",
  "Run node --test native/ci-policy.test.mjs",
  "Run node --test native/ota/policy.test.mjs native/ota/solo-publish.test.mjs",
  "Run npm --prefix native run sync", "Run npx playwright install --with-deps chromium",
  "Run npm --prefix native test"
];
const NATIVE_ANDROID_STEPS = [
  "Run actions/checkout@v4", "Run actions/setup-node@v4", "Run actions/setup-java@v4",
  "Run npm ci && npm ci --prefix native", "Run npm --prefix native run sync",
  "Run ./gradlew assembleDebug testDebugUnitTest",
  'Run sudo chgrp "$(id -gn)" /dev/kvm', "Run actions/upload-artifact@v4"
];

// Only the first trusted checkout action, before setup-node and any candidate
// code, may witness source identity. No grep of the whole log, no accepting a
// PR's later echo, and no executing/downloading artifacts from native CI.
// An unexpected log format or missing source remains fail-closed.
export function nativeCheckoutMatches(log, pr, source) {
  if (typeof log !== "string" || Buffer.byteLength(log) > MAX_NATIVE_LOG ||
      !POSITIVE(pr) || !hash(source)) return false;
  const lines = log.split("\n").map(line => line
    .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z /, "")
    .replace(/\r$/, "").trimEnd());
  const first = lines.findIndex(line => line.startsWith("##[group]Run "));
  if (first < 0 || lines[first] !== "##[group]Run actions/checkout@v4") return false;
  const second = lines.findIndex((line, index) => index > first && line.startsWith("##[group]Run "));
  if (second <= first || lines[second] !== "##[group]Run actions/setup-node@v4") return false;
  const checkout = lines.slice(first + 1, second);
  const cmd = `[command]/usr/bin/git checkout --progress --force refs/remotes/pull/${pr}/merge`;
  const refIndex = checkout.findIndex(line => line === cmd);
  const witness = "[command]/usr/bin/git log -1 --format=%H";
  const hashIndex = checkout.findIndex(line => line === witness);
  return refIndex >= 0 && hashIndex > refIndex &&
    checkout.filter(line => line === cmd).length === 1 &&
    checkout.filter(line => line === witness).length === 1 &&
    checkout[hashIndex + 1] === source;
}

function latestMergedPrRun(api, workflowId, workflowPath, pr, now, mergedAt) {
  const runs = list(api(`actions/workflows/${workflowId}/runs?event=pull_request&head_sha=${pr.head.sha}&per_page=100`), "workflow_runs");
  check(runs.length > 0 && runs.every(r => POSITIVE(r.id) && Number.isFinite(time(r.created_at))),
    "no complete PR CI run list");
  const run = [...runs].sort((a, b) => time(b.created_at) - time(a.created_at) || b.id - a.id)[0];
  check(workflowRun(run, workflowPath, workflowId, "pull_request") &&
    run.head_sha === pr.head.sha && run.head_branch === pr.head.ref &&
    Array.isArray(run.referenced_workflows) && run.referenced_workflows.length === 0 &&
    Array.isArray(run.pull_requests) &&
    (run.pull_requests.length === 0 || (run.pull_requests.length === 1 &&
      run.pull_requests[0].number === pr.number &&
      run.pull_requests[0].head?.repo?.id === REPOSITORY_ID &&
      run.pull_requests[0].head?.sha === pr.head.sha &&
      run.pull_requests[0].base?.repo?.id === REPOSITORY_ID &&
      run.pull_requests[0].base?.ref === "main")) &&
    time(run.created_at) >= now - MAX_AGE && time(run.updated_at) <= mergedAt,
    "latest PR CI is unsuccessful, old, ambiguous or completed after merge");
  return run;
}
function verifyNativeProof({api, jobLog, pr, proof, now, mergedAt}) {
  const run = latestMergedPrRun(api, NATIVE_ID, NATIVE_PATH, pr, now, mergedAt);
  const jobs = list(api(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`), "jobs");
  const bundle = onlyJob(jobs, "bundle"), android = onlyJob(jobs, "platform (ubuntu-latest)");
  const ios = onlyJob(jobs, "manual iOS");
  const completed = (job, steps) => nativeJobIdentity(job, run) && job.conclusion === "success" &&
    POSITIVE(job.id) && step(job, "Set up job") && step(job, "Complete job") &&
    allSteps(job, steps) && regularStepSet(job, []) &&
    time(job.started_at) >= time(run.created_at) && time(job.completed_at) <= mergedAt;
  check(jobs.length === 3 && completed(bundle, NATIVE_BUNDLE_STEPS) &&
    completed(android, NATIVE_ANDROID_STEPS) && nativeJobIdentity(ios, run) &&
    ios.conclusion === "skipped" && (ios.steps === null || (Array.isArray(ios.steps) && ios.steps.length === 0)),
    "latest native PR CI did not complete bundle and Android with manual iOS skipped");
  check(typeof jobLog === "function" &&
    nativeCheckoutMatches(jobLog(bundle.id), pr.number, proof.source) &&
    nativeCheckoutMatches(jobLog(android.id), pr.number, proof.source),
    "native PR checkout evidence unavailable or different from the Web tested merge");
}

const artifactName = run => `pos-ci-evidence-${run.id}-${run.run_attempt}`;
export function proofScope(proof, run, pr, before, currentTree) {
  check(proof && typeof proof === "object" && !Array.isArray(proof) &&
    Object.keys(proof).sort().join(",") ===
      "attempt,base,head,pr,repositoryId,run,schema,scope,source,tree",
    "unknown or malformed CI evidence");
  check(proof.schema === 1 && proof.repositoryId === REPOSITORY_ID &&
    proof.run === run.id && proof.attempt === run.run_attempt && proof.pr === pr.number &&
    proof.head === run.head_sha && proof.head === pr.head.sha && proof.base === before &&
    hash(proof.source) && proof.source !== proof.head && proof.source !== before &&
    proof.tree === currentTree && ["full", "lp"].includes(proof.scope),
    "evidence identity, scope or tree mismatch");
  return proof.scope;
}

// api(path), artifact(run, metadata) and git helpers are read-only; inject
// synthetic results in tests. No action artifact is extracted onto disk.
export function decide({ event, eventName, ref, sha, now, lpOnly, api, artifact, git, jobLog }) {
  const result = (mode, reason) => ({ mode, reason });
  try {
    check(eventName === "push" && ref === "refs/heads/main" &&
      event?.ref === ref && repo(event.repository) && event.after === sha &&
      event.forced === false && event.created === false && event.deleted === false &&
      hash(sha) && hash(event.before) && event.before !== sha &&
      git.head() === sha && git.firstParent(sha) === event.before,
      "not a single normal main push");
    const before = event.before;
    const tree = git.tree(sha);
    check(hash(tree), "main tree unavailable");

    // A skipped/failed deployment or overlapping push cannot bless later code.
    const deploys = api(`actions/workflows/${DEPLOY_ID}/runs?branch=main&status=success&per_page=1`);
    const previous = deploys?.workflow_runs?.[0];
    check((previous?.event === "push" || previous?.event === "workflow_dispatch") &&
      workflowRun(previous, DEPLOY_PATH, DEPLOY_ID, previous.event) &&
      previous.head_branch === "main" && previous.head_sha === before &&
      previous.referenced_workflows?.length === 1 &&
      previous.referenced_workflows[0].path === `${REPOSITORY}/${CI_PATH}@${before}` &&
      previous.referenced_workflows[0].sha === before &&
      previous.referenced_workflows[0].ref === "refs/heads/main" &&
      time(previous.updated_at) < now && git.ancestor(before, sha),
      "last verified deployment is not the push parent");
    const priorJobs = list(api(`actions/runs/${previous.id}/attempts/${previous.run_attempt}/jobs?per_page=100`), "jobs");
    const deployed = onlyJob(priorJobs, "deploy");
    check(completeJob(deployed, previous) && allSteps(deployed, DEPLOY_STEPS) &&
      regularStepSet(deployed, []), "prior public release verification unavailable");
    const paths = git.changedPaths(before, sha);
    check(paths.length > 0 && trustedChangePaths(paths) && git.regularPaths(before, sha, paths),
      "workflow, test procedure, build configuration or unknown path changed");

    const prs = api(`commits/${sha}/pulls?per_page=100`);
    check(Array.isArray(prs) && prs.length === 1 && POSITIVE(prs[0]?.number),
      "main commit is not attributable to exactly one PR");
    const pr = api(`pulls/${prs[0].number}`);
    const mergedAt = time(pr?.merged_at);
    check(pr?.number === prs[0].number && pr.merged === true && pr.state === "closed" &&
      pr.merge_commit_sha === sha && repo(pr.base?.repo) && repo(pr.head?.repo) &&
      pr.base.ref === "main" && typeof pr.head.ref === "string" && pr.head.ref !== "main" &&
      hash(pr.head.sha) && pr.head.sha !== sha && pr.head.sha !== before &&
      POSITIVE(pr.merged_by?.id) && Number.isFinite(mergedAt) && mergedAt <= now &&
      mergedAt >= now - MAX_AGE,
      "not an eligible same-repository merged main PR");

    // Do not cherry-pick an old success when a newer attempt/run failed.
    const run = latestMergedPrRun(api, CI_ID, CI_PATH, pr, now, mergedAt);

    const jobs = list(api(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`), "jobs");
    const verify = onlyJob(jobs, "verify"), attest = onlyJob(jobs, "attest");
    check(jobs.length === 2 && completeJob(verify, run) && completeJob(attest, run) &&
      allSteps(verify, INITIAL_STEPS) && allSteps(attest, ATTEST_STEPS) &&
      regularStepSet(attest, []) && time(verify.completed_at) <= time(attest.started_at) &&
      time(attest.completed_at) <= mergedAt,
      "CI jobs or proof job did not all complete on the same attempt");

    const artifacts = list(api(`actions/runs/${run.id}/artifacts?name=${artifactName(run)}&per_page=100`), "artifacts");
    const metadata = artifacts[0];
    check(artifacts.length === 1 && metadata?.name === artifactName(run) &&
      POSITIVE(metadata.id) && metadata.expired === false && POSITIVE(metadata.size_in_bytes) &&
      metadata.size_in_bytes <= MAX_ARTIFACT && /^sha256:[a-f0-9]{64}$/.test(metadata.digest || "") &&
      metadata.workflow_run?.id === run.id &&
      metadata.workflow_run.repository_id === REPOSITORY_ID &&
      metadata.workflow_run.head_repository_id === REPOSITORY_ID &&
      metadata.workflow_run.head_sha === run.head_sha &&
      metadata.workflow_run.head_branch === pr.head.ref &&
      time(metadata.created_at) >= time(attest.started_at) &&
      time(metadata.updated_at) <= time(attest.completed_at) &&
      time(metadata.expires_at) > now,
      "missing, expired, mismatched or ambiguous CI evidence artifact");
    const proof = artifact(run, metadata);
    const scope = proofScope(proof, run, pr, before, tree);

    // The artifact is metadata, not sole authority: ask GitHub for the actual
    // immutable merge commit object. Never synthesize or accept head-only
    // proof, a different base, or a rewritten/combined main merge.
    const source = api(`git/commits/${proof.source}`);
    check(source?.sha === proof.source && source.tree?.sha === tree &&
      source.parents?.length === 2 && source.parents[0].sha === before &&
      source.parents[1].sha === pr.head.sha,
      "GitHub tested merge commit and current main tree/parents do not match");

    if (scope === "lp") {
      check(lpOnly === true && !needsNativeProof(paths) && allSteps(verify, FULL_STEPS, "skipped") &&
        step(verify, LP_ONLY) && step(verify, SHADOW, "skipped") && step(verify, REUSED, "skipped") && regularStepSet(verify, [...FULL_STEPS, SHADOW, REUSED,
          "Post Set up Node"]),
        "partial LP verification cannot authorize a feature release");
      return result("lp", "LP-only PR and entire publicly verified range are presentation-only");
    }
    check(allSteps(verify, FULL_STEPS) && step(verify, LP_ONLY, "skipped") &&
      step(verify, SHADOW, "skipped") && step(verify, REUSED, "skipped") && regularStepSet(verify, [LP_ONLY, SHADOW, REUSED]),
      "PR did not run every required full CI step");

    if (needsNativeProof(paths)) verifyNativeProof({api, jobLog, pr, proof, now, mergedAt});

    const priorVerify = onlyJob(priorJobs, "verify / verify");
    // First workflow introduction is forced full by the control-file check.
    // First eligible subsequent merge is also shadow/full. Reuse activates
    // only after that exact trusted policy reached a publicly verified deployment
    // with all checks successful. Any non-confirmed prior deployment re-shadows.
    const previousShadow = completeJob(priorVerify, previous) &&
      allSteps(priorVerify, INITIAL_STEPS) &&
      allSteps(priorVerify, FULL_STEPS) && step(priorVerify, SHADOW) &&
      step(priorVerify, LP_ONLY, "skipped") && step(priorVerify, REUSED, "skipped") && regularStepSet(priorVerify, [LP_ONLY, REUSED]);
    const previousReuse = completeJob(priorVerify, previous) &&
      allSteps(priorVerify, INITIAL_STEPS) &&
      allSteps(priorVerify, FULL_STEPS, "skipped") && step(priorVerify, REUSED) &&
      step(priorVerify, LP_ONLY, "skipped") && step(priorVerify, SHADOW, "skipped") && regularStepSet(priorVerify, [LP_ONLY, SHADOW, ...FULL_STEPS, "Post Set up Node"]);
    if (!previousShadow && !previousReuse)
      return result("shadow", "exact full PR evidence eligible; main full CI required for shadow validation");
    return result("reuse", "exact full PR CI evidence and prior publicly verified shadow/reuse agree");
  } catch (error) {
    // Only policy-owned reasons may enter logs; an API or child-process
    // error can include URLs or data and is deliberately omitted.
    return result("full", error instanceof PolicyError ? error.message : "GitHub API, git or evidence verification failed");
  }
}

const gitCommand = (...args) => execFileSync("git", args, {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024
});
function gitReader() {
  return {
    head: () => gitCommand("rev-parse", "HEAD").trim(),
    tree: sha => gitCommand("rev-parse", `${sha}^{tree}`).trim(),
    firstParent: sha => gitCommand("rev-parse", `${sha}^1`).trim(),
    ancestor: (base, head) => { gitCommand("merge-base", "--is-ancestor", base, head); return true; },
    changedPaths: (base, head) => gitCommand("diff", "--name-only", "--no-renames", "-z", base, head, "--").split("\0").filter(Boolean),
    regularPaths: (base, head, paths) => paths.every(path => [base, head].every(commit => {
      const entry = gitCommand("--literal-pathspecs", "ls-tree", "-z", commit, "--", path);
      return !entry || /^100644 blob [0-9a-f]{40}\t/.test(entry);
    }))
  };
}
function githubApi(path, raw = false, maxBuffer = 16 * 1024 * 1024) {
  return execFileSync("gh", ["api", "--method", "GET",
    `repos/${REPOSITORY}/${path}`], {
    stdio: ["ignore", "pipe", "ignore"], encoding: raw ? undefined : "utf8",
    maxBuffer, timeout: 30_000
  });
}
export function parseProofArchive(zip, metadata) {
  check(Buffer.isBuffer(zip) && zip.length <= MAX_ARTIFACT && zip.length === metadata.size_in_bytes &&
    `sha256:${createHash("sha256").update(zip).digest("hex")}` === metadata.digest,
    "CI evidence archive digest or size mismatch");
  // Only one regular exact filename and small JSON. No extracting files,
  // evaluating code, following symlinks, or trusting ZIP paths.
  const content = execFileSync("python3", ["-c", `
import io, sys, zipfile, stat
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    entries = z.infolist()
    assert len(entries) == 1
    e = entries[0]
    assert e.filename == 'ci-evidence.json' and not e.is_dir()
    assert stat.S_IFMT(e.external_attr >> 16) in (0, stat.S_IFREG)
    assert 0 < e.file_size <= 4096 and not (e.flag_bits & 1)
    sys.stdout.buffer.write(z.read(e))
`], {input: zip, encoding: "utf8", maxBuffer: 4096, timeout: 5000, stdio: ["pipe", "pipe", "ignore"]});
  return JSON.parse(content);
}
function readArtifact(run, metadata) {
  return parseProofArchive(githubApi(`actions/artifacts/${metadata.id}/zip`, true, MAX_ARTIFACT), metadata);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let decision = { mode: "full", reason: "policy invocation failed" };
  try {
    decision = decide({
      event: JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")),
      eventName: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF,
      sha: process.env.GITHUB_SHA, now: Date.now(), lpOnly: process.argv[2] === "true",
      api: path => JSON.parse(githubApi(path)), artifact: readArtifact, git: gitReader(),
      jobLog: id => githubApi(`actions/jobs/${id}/logs`, false, MAX_NATIVE_LOG)
    });
  } catch {}
  console.log(JSON.stringify(decision));
}
