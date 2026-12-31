import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lpOnly } from "../scripts/ci-scope.mjs";

const oldVersion = '{"version":"1.25.8","releaseDate":"2026-12-27"}';
const newVersion = '{"version":"1.25.9","releaseDate":"2026-12-27"}';

test("LP copy, styles, photos and video only are fast-path eligible", () => {
  assert.equal(lpOnly(["app/lp/landing.css"]), true);
  assert.equal(lpOnly(["app/lp/page.tsx", "public/lp/video/cm-16x9.mp4", "version.json"], oldVersion, newVersion), true);
  assert.equal(lpOnly(["public/lp/hero-shopkeeper-v1.webp"]), true);
});

test("mixed changes, feature logic, workflow, unknown paths and version-only require full CI", () => {
  for (const path of ["app/page.tsx", "app/lp/scan-demo.tsx", "app/lp/promo-video.tsx",
    "components/help-chat.tsx", "lib/sales.ts", ".github/workflows/ci.yml",
    "scripts/ci-scope.mjs", "package.json", "public/lp/embedded.js", "public/lp/../config.webp",
    "public/lp/asset.webp\nlib/db.ts"]) {
    assert.equal(lpOnly(["app/lp/landing.css", path]), false, path);
  }
  assert.equal(lpOnly(["version.json"], oldVersion, newVersion), false);
  assert.equal(lpOnly([]), false);
  assert.equal(lpOnly(["app/lp/page.tsx", "version.json"], oldVersion, '{"version":"1.25.9","releaseDate":"2026-12-27","extra":true}'), false);
  assert.equal(lpOnly(["app/lp/page.tsx", "version.json"], oldVersion, "not json"), false);
});

test("the actual git classifier examines the entire range and fails closed for missing/nonancestor commits", () => {
  const dir = mkdtempSync(join(tmpdir(), "pos-ci-scope-"));
  const git = (...args) => execFileSync("git", args, { cwd:dir, encoding:"utf8", stdio:["ignore","pipe","ignore"] }).trim();
  const file = (name, value) => { const path=join(dir,name); mkdirSync(join(path,".."),{recursive:true}); writeFileSync(path,value); };
  const commit = message => {git("add","-A");git("-c","user.name=CI","-c","user.email=ci@example.invalid","commit","-m",message);return git("rev-parse","HEAD");};
  const detector = new URL("../scripts/ci-scope.mjs", import.meta.url).pathname;
  const check = (base,head) => execFileSync(process.execPath,[detector,base,head], {cwd:dir,encoding:"utf8"}).trim();
  try {
    git("init","-b","main"); file("version.json",oldVersion); file("app/lp/landing.css","a{}"); file("lib/sales.ts","old"); const base=commit("base");
    file("app/lp/landing.css","b{}"); file("version.json",newVersion); const lp=commit("LP only");
    assert.equal(check(base,lp),"true");
    file("lib/sales.ts","new"); const core=commit("core change");
    file("app/lp/landing.css","c{}"); const later=commit("LP only after undeployed core");
    assert.equal(check(base,later),"false");
    assert.equal(check(core,later),"true");
    assert.equal(check("0".repeat(40),later),"false");
    assert.equal(check(later,base),"false");
    assert.equal(check("main",later),"false");
    git("checkout","--detach",base); file("public/lp/photo.webp","new");const divergent=commit("divergent");assert.equal(check(lp,divergent),"false");
    git("checkout","--detach",base); mkdirSync(join(dir,"public/lp"),{recursive:true});
    symlinkSync("../../lib/sales.ts",join(dir,"public/lp/linked.png"));
    const link=commit("symlink masquerading as photo"); assert.equal(check(base,link),"false");
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("workflow draft gate uses a separate check, omits proof, and full validation restarts on ready", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(workflow, /types: \[opened, synchronize, reopened, ready_for_review, converted_to_draft\]/);
  assert.match(workflow, /name: .*pull_request\.draft == true.*'draft-verify'.*'verify'/);
  assert.match(workflow, /cancel-in-progress: .*event_name == 'pull_request'/);
  assert.match(workflow, /github\.event\.pull_request\.draft == false/);
  assert.match(workflow, /needs\.verify\.outputs\.mode == 'full'.*needs\.verify\.outputs\.mode == 'lp'/);
  const scope = workflow.split("      - name: Determine CI scope\n")[1].split("      - name: Set up Node\n")[0].split("        run: |\n")[1].replace(/^          /gm, "");
  // Run the actual YAML scope shell against controlled events. Invalid base
  // always falls back to full except a genuine draft PR.
  const dir = mkdtempSync(join(tmpdir(), "pos-ci-draft-"));
  try {
    const output = join(dir, "output"), summary = join(dir, "summary");
    const mode = (event, draft) => {
      writeFileSync(output, "");
      execFileSync("bash", ["-c", scope], {
        env: {...process.env, GITHUB_EVENT_NAME:event, GITHUB_REF:"refs/heads/feature", PR_DRAFT:draft, PR_BASE:"invalid", GITHUB_OUTPUT:output, GITHUB_STEP_SUMMARY:summary},
        stdio:"ignore"
      });
      return Object.fromEntries(readFileSync(output,"utf8").trim().split("\n").map(row => row.split("=")));
    };
    assert.deepEqual(mode("pull_request","true"), {mode:"draft",skip_full:"false",skip_expensive:"true"});
    assert.deepEqual(mode("pull_request","false"), {mode:"full",skip_full:"false",skip_expensive:"false"});
    for (const event of ["push","workflow_dispatch"]) {
      assert.deepEqual(mode(event,"true"), {mode:"full",skip_full:"false",skip_expensive:"false"});
    }
    assert.deepEqual(mode("pull_request",""), {mode:"full",skip_full:"false",skip_expensive:"false"});
  } finally {rmSync(dir,{recursive:true,force:true})}
  for (const name of ["Type check","Lint","Unit tests","Test CI policy"]) {
    const block = workflow.split("      - name: " + name + "\n")[1].split("      - name: ")[0];
    assert.match(block, /if: steps\.scope\.outputs\.skip_full != 'true'/);
  }
  for (const name of ["Build","Install Chromium","Browser tests","Worker build"]) {
    const block = workflow.split("      - name: " + name + "\n")[1].split("      - name: ")[0];
    assert.match(block, /if: steps\.scope\.outputs\.skip_expensive != 'true'/);
  }
});
