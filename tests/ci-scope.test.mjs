import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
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
