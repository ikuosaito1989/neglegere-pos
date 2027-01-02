import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { decide, trustedChangePaths, parseProofArchive, nativeCheckoutMatches } from "../scripts/ci-reuse.mjs";

const repo = { id:1501902757, full_name:"ikuosaito1989/neglegere-pos" };
const before = "a".repeat(40), after = "b".repeat(40), head = "c".repeat(40), source = "d".repeat(40), tree = "e".repeat(40);
const now = Date.parse("2026-12-30T09:00:00Z");
const ts = offset => new Date(now + offset * 1000).toISOString();
const ok = name => ({name,status:"completed",conclusion:"success"});
const skip = name => ({...ok(name),conclusion:"skipped"});
const baseSteps = ["Checkout source","Confirm source identity","Determine CI scope"];
const fullSteps = ["Set up Node","Install dependencies","Check deploy verifier","Test CI policy",
  "Type check","Lint","Unit tests","Build","Install Chromium","Browser tests","Worker build"];
const markers = ["Confirm shadow candidate","Confirm reused CI","Confirm LP-only scope"];
function verifySteps(scope, marker) {
  return [ok("Set up job"),...baseSteps.map(ok),
    ...fullSteps.map(scope==="full"?ok:skip),
    ...markers.map(name=>name===marker?ok(name):skip(name)),ok("Complete job")];
}
function fixture({scope="full", prior="shadow"}={}) {
  const previous={
    id:200,run_attempt:1,repository:repo,head_repository:repo,head_branch:"main",
    head_sha:before,head_commit:{id:before},path:".github/workflows/deploy-pos.yml",
    workflow_id:468788320,event:"push",status:"completed",conclusion:"success",
    updated_at:ts(-100),referenced_workflows:[{path:`ikuosaito1989/neglegere-pos/.github/workflows/ci.yml@${before}`,sha:before,ref:"refs/heads/main"}]
  };
  const run={
    ...previous,id:100,head_sha:head,head_commit:{id:head},head_branch:"feature/example",
    path:".github/workflows/ci.yml",workflow_id:459131035,event:"pull_request",
    created_at:ts(-1000),updated_at:ts(-500),pull_requests:[],referenced_workflows:[]
  };
  const job = (run,name,steps, start=-900,finish=-600)=>({
    run_id:run.id,run_attempt:run.run_attempt,head_sha:run.head_sha,status:"completed",conclusion:"success",
    name,steps,started_at:ts(start),completed_at:ts(finish)
  });
  const deployJob=job(previous,"deploy",["Set up job","Run actions/checkout@v4","Run actions/setup-node@v4",
    "Run npm ci","Run npm run build","Run npm run worker","Deploy neglegere-pos","Verify public POS release","Complete job"].map(ok));
  const priorVerify=job(previous,"verify / verify",verifySteps(prior==="reuse"||prior==="lp"?"lp":"full",
    prior==="shadow"?"Confirm shadow candidate":prior==="reuse"?"Confirm reused CI":prior==="lp"?"Confirm LP-only scope":null));
  const verify=job(run,"verify",verifySteps(scope,scope==="lp"?"Confirm LP-only scope":null));
  const attest=job(run,"attest",["Set up job","Checkout source","Record tested tree","Upload CI evidence","Complete job"].map(ok),-595,-510);
  const pr={
    number:42,merged:true,state:"closed",merge_commit_sha:after,merged_at:ts(-420),merged_by:{id:1},
    base:{repo,ref:"main",sha:before},head:{repo,ref:run.head_branch,sha:head}
  };
  const record={
    id:300,name:"pos-ci-evidence-100-1",expired:false,size_in_bytes:123,
    digest:"sha256:"+"1".repeat(64),created_at:ts(-550),updated_at:ts(-540),expires_at:ts(3600),
    workflow_run:{id:run.id,head_sha:head,head_branch:run.head_branch,repository_id:repo.id,head_repository_id:repo.id}
  };
  const proof={schema:1,repositoryId:repo.id,pr:42,run:run.id,attempt:1,base:before,head,source,tree,scope};
  const sourceCommit={sha:source,tree:{sha:tree},parents:[{sha:before},{sha:head}]};
  const l=(key,items)=>({total_count:items.length,[key]:items});
  const responses={
    "actions/workflows/468788320/runs?branch=main&status=success&per_page=1":l("workflow_runs",[previous]),
    "actions/runs/200/attempts/1/jobs?per_page=100":l("jobs",[priorVerify,deployJob]),
    [`commits/${after}/pulls?per_page=100`]:[{number:42}],
    "pulls/42":pr,
    [`actions/workflows/459131035/runs?event=pull_request&head_sha=${head}&per_page=100`]:l("workflow_runs",[run]),
    "actions/runs/100/attempts/1/jobs?per_page=100":l("jobs",[verify,attest]),
    "actions/runs/100/artifacts?name=pos-ci-evidence-100-1&per_page=100":l("artifacts",[record]),
    [`git/commits/${source}`]:sourceCommit
  };
  const input={
    event:{repository:repo,ref:"refs/heads/main",before,after,forced:false,created:false,deleted:false},
    eventName:"push",ref:"refs/heads/main",sha:after,now,lpOnly:scope==="lp",
    api: path=>{assert.ok(Object.hasOwn(responses,path),path);return responses[path]},
    artifact:(actual,meta)=>{assert.equal(actual.id,run.id);assert.equal(meta.id,record.id);return proof},
    git:{
      head:()=>after,firstParent:()=>before,tree:()=>tree,ancestor:()=>true,
      changedPaths:()=>["components/register.tsx","tests/pos.spec.ts"],regularPaths:()=>true
    }
  };
  return {input,previous,run,priorVerify,deployJob,verify,attest,pr,record,proof,sourceCommit,responses};
}
test("eligible exact merged tree shadows once, then reuses with prior verified shadow/reuse",()=>{
  for(const prior of ["full","lp",null]) assert.equal(decide(fixture({prior}).input).mode,"shadow",prior);
  for(const prior of ["shadow","reuse"]) assert.equal(decide(fixture({prior}).input).mode,"reuse",prior);
});
test("LP-only PR is not a full result; only all-deployed-range LP classification can skip",()=>{
  const f=fixture({scope:"lp"});
  f.input.git.changedPaths=()=>["app/lp/landing.css","version.json"];
  assert.equal(decide(f.input).mode,"lp");
  f.input.lpOnly=false;
  assert.equal(decide(f.input).mode,"full");
  const full=fixture();full.input.lpOnly=true;
  assert.equal(decide(full.input).mode,"reuse");
});
test("every uncertain or unauthorized identity fails closed",()=>{
  for(const [name,mutate] of [
    ["manual",f=>f.input.eventName="workflow_dispatch"],
    ["PR",f=>f.input.eventName="pull_request"],
    ["wrong branch",f=>f.input.ref="refs/heads/develop"],
    ["foreign repo",f=>f.input.event.repository={...repo,id:20}],
    ["force push",f=>f.input.event.forced=true],
    ["missing before",f=>delete f.input.event.before],
    ["unexpected parent",f=>f.input.git.firstParent=()=>head],
    ["missing main checkout",f=>f.input.git.head=()=>head],
    ["unknown last deployed",f=>f.previous.head_sha=head],
    ["last deploy API failure",f=>f.input.api=()=>{throw Error("API down")}],
    ["prior deployment not public-verified",f=>f.deployJob.steps.find(s=>s.name==="Verify public POS release").conclusion="skipped"],
    ["prior deployment not verified on same attempt",f=>f.deployJob.run_attempt=2],
    ["prior deploy untrusted",f=>f.previous.workflow_id=999],
    ["workflow change",f=>f.input.git.changedPaths=()=>[".github/workflows/ci.yml"]],
    ["test config change",f=>f.input.git.changedPaths=()=>["playwright.config.ts"]],
    ["package change",f=>f.input.git.changedPaths=()=>["package.json"]],
    ["test fixture change",f=>f.input.git.changedPaths=()=>["tests/fixtures/helper.ts"]],
    ["unknown path",f=>f.input.git.changedPaths=()=>["other/new.ts"]],
    ["symlink",f=>f.input.git.regularPaths=()=>false],
    ["direct push",f=>f.responses[`commits/${after}/pulls?per_page=100`]=[]],
    ["ambiguous merge",f=>f.responses[`commits/${after}/pulls?per_page=100`]=[{number:42},{number:43}]],
    ["not merged",f=>f.pr.merged=false],
    ["different merge",f=>f.pr.merge_commit_sha=source],
    ["wrong base branch",f=>f.pr.base.ref="develop"],
    ["fork",f=>f.pr.head.repo={...repo,id:20}],
    ["stale merge",f=>f.pr.merged_at=ts(-700000)],
    ["wrong workflow",f=>f.run.path=".github/workflows/evil.yml"],
    ["older CI success hidden by latest failure",f=>{
      const list=f.responses[`actions/workflows/459131035/runs?event=pull_request&head_sha=${head}&per_page=100`];
      list.workflow_runs.push({...f.run,id:101,created_at:ts(-950),conclusion:"failure"});list.total_count++;
    }],
    ["CI failure",f=>f.run.conclusion="failure"],
    ["CI in progress",f=>f.run.status="in_progress"],
    ["CI rerun after merge",f=>f.run.updated_at=ts(-50)],
    ["CI stale",f=>f.run.created_at=ts(-700000)],
    ["CI fork run",f=>f.run.head_repository={...repo,id:20}],
    ["CI head mismatch",f=>f.run.head_sha=source],
    ["another PR",f=>f.run.pull_requests=[{number:43}]],
    ["job attempt mismatch",f=>f.verify.run_attempt=2],
    ["required test skipped",f=>f.verify.steps.find(s=>s.name==="Browser tests").conclusion="skipped"],
    ["required test failed",f=>f.verify.steps.find(s=>s.name==="Unit tests").conclusion="failure"],
    ["missing test",f=>f.verify.steps=f.verify.steps.filter(s=>s.name!=="Worker build")],
    ["duplicate test",f=>f.verify.steps.push(ok("Type check"))],
    ["unknown skipped step",f=>f.verify.steps.push(skip("unknown"))],
    ["attestation job skipped",f=>f.attest.conclusion="skipped"],
    ["attestation before tests",f=>f.attest.started_at=ts(-800)],
    ["artifact exists before isolated job",f=>f.record.created_at=ts(-700)],
    ["artifact expired",f=>f.record.expired=true],
    ["artifact digest missing",f=>delete f.record.digest],
    ["artifact from another run",f=>f.record.workflow_run.id=101],
    ["artifact duplicate",f=>{
      const list=f.responses["actions/runs/100/artifacts?name=pos-ci-evidence-100-1&per_page=100"];
      list.total_count=2;list.artifacts.push({...f.record,id:301});
    }],
    ["artifact download unavailable",f=>f.input.artifact=()=>{throw Error("not found")}],
    ["forged proof schema",f=>f.proof.extra="x"],
    ["old artifact attempt",f=>f.proof.attempt=2],
    ["other repo proof",f=>f.proof.repositoryId=22],
    ["other PR proof",f=>f.proof.pr=43],
    ["other branch proof",f=>f.proof.head=after],
    ["intervening PR",f=>f.proof.base=source],
    ["merge tree different",f=>f.proof.tree=head],
    ["head-only proof",f=>f.proof.source=head],
    ["unknown source commit",f=>delete f.responses[`git/commits/${source}`]],
    ["source commit tree different",f=>f.sourceCommit.tree.sha=head],
    ["source commit wrong base",f=>f.sourceCommit.parents[0].sha=head],
    ["source commit wrong head",f=>f.sourceCommit.parents[1].sha=after],
    ["partial result as full",f=>{f.proof.scope="full";f.verify.steps=verifySteps("lp","Confirm LP-only scope")}],
    ["draft verifier cannot be the regular verifier",f=>f.verify.name="draft-verify"],
    ["draft mode cannot mint reuse evidence",f=>f.proof.scope="draft"],
    ["draft verification skips expensive checks",f=>{
      for (const step of f.verify.steps) if (["Build","Install Chromium","Browser tests","Worker build"].includes(step.name)) step.conclusion="skipped";
    }],
    ["draft attestation has no successful proof job",f=>f.attest.conclusion="skipped"],
    ["latest draft success does not admit an older completed full run",f=>{
      const key=`actions/workflows/459131035/runs?event=pull_request&head_sha=${head}&per_page=100`;
      const list=f.responses[key];
      const latest={...f.run,id:101,created_at:ts(-950)};
      list.workflow_runs.push(latest);list.total_count++;
      const draftVerify={...f.verify,name:"draft-verify",run_id:101};
      const noAttest={...f.attest,run_id:101,conclusion:"skipped"};
      f.responses["actions/runs/101/attempts/1/jobs?per_page=100"]={total_count:2,jobs:[draftVerify,noAttest]};
    }],
  ]) {
    const f=fixture();mutate(f);
    assert.equal(decide(f.input).mode,"full",name);
  }
});
test("only regular allowlisted source/test cases, not runner procedures, are eligible",()=>{
  assert.ok(trustedChangePaths(["app/page.tsx","lib/sales.ts","components/a.tsx","public/lp/photo.webp","tests/pos.spec.ts","tests/unit.test.ts","version.json","AGENTS.md","native/main.mts","native/test.mjs","native/README.md","scripts/generate-product-category-vectors.mjs","tests/search-scroll-scenario.mjs"]));
  for(const path of [".github/workflows/ci.yml","scripts/ci-reuse.mjs","tests/ci-reuse.test.mjs","tests/helpers/setup.ts","tsconfig.json","playwright.config.ts","package-lock.json","build.mjs","lib/../.github","components//a.tsx","lib/x\ny","unknown","native/build.mjs","native/package-lock.json","native/ci/emulator.sh","native/android/build.gradle","native/ota/policy.mjs","native/new.mts","scripts/new.mjs","tests/new-helper.mjs"]) assert.equal(trustedChangePaths([path]),false,path);
});
test("artifact bytes are checksum-bound, only exact small JSON is read, no archive extraction",()=>{
  function zip(name, value, second=false) {
    return execFileSync("python3",["-c",`
import io,sys,zipfile
buf=io.BytesIO()
with zipfile.ZipFile(buf,'w',compression=zipfile.ZIP_DEFLATED) as z:
    z.writestr(sys.argv[1],sys.argv[2])
    if sys.argv[3]=='true': z.writestr('other','data')
sys.stdout.buffer.write(buf.getvalue())
`,name,value,String(second)]);
  }
  const metadata = data => ({size_in_bytes:data.length,digest:"sha256:"+createHash("sha256").update(data).digest("hex")});
  const data=zip("ci-evidence.json",'{"schema":1}');
  assert.deepEqual(parseProofArchive(data,metadata(data)),{schema:1});
  assert.throws(()=>parseProofArchive(data,{...metadata(data),digest:"sha256:"+"0".repeat(64)}));
  assert.throws(()=>parseProofArchive(data,{...metadata(data),size_in_bytes:data.length+1}));
  for(const invalid of [zip("../ci-evidence.json","{}"),zip("ci-evidence.json","{}",true),zip("ci-evidence.json","x".repeat(4097)),zip("ci-evidence.json","process.exit(0)")]) assert.throws(()=>parseProofArchive(invalid,metadata(invalid)));
});

test("CLI executes read-only policy against a real merge/squash tree and mock GitHub API",()=>{
  const directory=mkdtempSync(join(tmpdir(),"pos-ci-evidence-"));
  const cli=new URL("../scripts/ci-reuse.mjs",import.meta.url).pathname;
  const git=(...args)=>execFileSync("git",args,{cwd:directory,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
  const commit=message=>{git("add","components/register.tsx");git("-c","user.name=CI","-c","user.email=ci@example.invalid","commit","-m",message);return git("rev-parse","HEAD")};
  try {
    git("init","-b","main");
    mkdirSync(join(directory,"components"));writeFileSync(join(directory,"components/register.tsx"),"old");
    const realBefore=commit("old");
    git("checkout","-b","feature/example");
    writeFileSync(join(directory,"components/register.tsx"),"approved");
    const realHead=commit("new");
    git("checkout","main");
    git("-c","user.name=CI","-c","user.email=ci@example.invalid","merge","--no-ff","feature/example","-m","synthetic PR merge");
    const realSource=git("rev-parse","HEAD");
    git("reset","--hard",realBefore);
    git("merge","--squash","feature/example");
    const realAfter=commit("merged via squash");
    const realTree=git("rev-parse","HEAD^{tree}");
    assert.notEqual(realAfter,realSource);
    assert.equal(git("rev-parse",realSource+"^{tree}"),realTree);
    const f=fixture();
    const replace=text=>text.replaceAll(before,realBefore).replaceAll(after,realAfter)
      .replaceAll(head,realHead).replaceAll(source,realSource).replaceAll(tree,realTree);
    const proofBytes=execFileSync("python3",["-c",`
import io,sys,zipfile
buf=io.BytesIO()
with zipfile.ZipFile(buf,'w') as z:
    z.writestr('ci-evidence.json',sys.argv[1])
sys.stdout.buffer.write(buf.getvalue())
`,replace(JSON.stringify(f.proof))]);
    f.record.size_in_bytes=proofBytes.length;
    f.record.digest="sha256:"+createHash("sha256").update(proofBytes).digest("hex");
    const responses=join(directory,"responses.json"),event=join(directory,"event.json"),archive=join(directory,"proof.zip");
    const writeResponses=()=>writeFileSync(responses,replace(JSON.stringify(f.responses)));
    writeResponses();
    writeFileSync(event,replace(JSON.stringify(f.input.event)));
    writeFileSync(archive,proofBytes);
    const executable=join(directory,"gh");
    writeFileSync(executable,`#!/usr/bin/env node
const fs=require('node:fs');
const path=process.argv.at(-1).replace('repos/ikuosaito1989/neglegere-pos/','');
if(path==='actions/artifacts/300/zip') process.stdout.write(fs.readFileSync(process.env.PROOF_ZIP));
else {
  const value=JSON.parse(fs.readFileSync(process.env.CI_FIXTURES,'utf8'))[path];
  if(value===undefined) process.exit(1);
  process.stdout.write(JSON.stringify(value));
}
`,{mode:0o700});
    const env={...process.env,PATH:directory+":"+process.env.PATH,GITHUB_EVENT_PATH:event,
      GITHUB_EVENT_NAME:"push",GITHUB_REF:"refs/heads/main",GITHUB_SHA:realAfter,
      CI_FIXTURES:responses,PROOF_ZIP:archive};
    // Fixture timestamps are fixed; set them relative to the actual execution
    // clock, leaving all time intervals and proof metadata consistent.
    const timed=JSON.parse(readFileSync(responses,"utf8"));
    function translate(value) {
      if (typeof value==="string" && /^2026-12-30T/.test(value))
        return new Date(Date.now()+Date.parse(value)-now).toISOString();
      if(Array.isArray(value))return value.map(translate);
      if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,translate(v)]));
      return value;
    }
    writeFileSync(responses,JSON.stringify(translate(timed)));
    const check=extra=>JSON.parse(execFileSync(process.execPath,[cli,"false"],{cwd:directory,env:{...env,...extra},encoding:"utf8"}));
    assert.equal(check({}).mode,"reuse");
    assert.equal(check({GITHUB_EVENT_NAME:"workflow_dispatch"}).mode,"full");
    writeFileSync(archive,Buffer.concat([proofBytes,Buffer.from("tampered")]));
    assert.equal(check({}).mode,"full");
  } finally {rmSync(directory,{recursive:true,force:true})}
});

const checkoutLog = (sha=source, pr=42) => [
  "2027-01-02T00:00:00Z ##[group]Run actions/checkout@v4",
  "2027-01-02T00:00:01Z [command]/usr/bin/git checkout --progress --force refs/remotes/pull/"+pr+"/merge",
  "2027-01-02T00:00:02Z [command]/usr/bin/git log -1 --format=%H",
  "2027-01-02T00:00:02Z "+sha,
  "2027-01-02T00:00:03Z ##[group]Run actions/setup-node@v4"
].join("\n");

function nativeFixture(prior="shadow") {
  const f=fixture({prior});
  const run={...f.run,id:500,run_attempt:2,workflow_id:475215118,path:".github/workflows/native.yml"};
  const common=["Run actions/checkout@v4","Run actions/setup-node@v4","Run npm ci && npm ci --prefix native","Run npm --prefix native run sync"];
  const job=(id,name,attempt,steps)=>({id,name,run_id:run.id,run_attempt:attempt,head_sha:head,status:"completed",conclusion:"success",started_at:ts(-900),completed_at:ts(-600),steps:[ok("Set up job"),...steps.map(ok),ok("Complete job")]});
  const bundle=job(501,"bundle",1,[...common,"Run npm --prefix native run check","Run node --test native/ci-policy.test.mjs","Run node --test native/ota/policy.test.mjs native/ota/solo-publish.test.mjs","Run npx playwright install --with-deps chromium","Run npm --prefix native test"]);
  const android=job(502,"platform (ubuntu-latest)",2,[...common,"Run actions/setup-java@v4","Run ./gradlew assembleDebug testDebugUnitTest",'Run sudo chgrp "$(id -gn)" /dev/kvm',"Run actions/upload-artifact@v4"]);
  const ios={id:503,name:"manual iOS",run_id:500,run_attempt:1,head_sha:head,status:"completed",conclusion:"skipped",steps:[]};
  const runKey=`actions/workflows/475215118/runs?event=pull_request&head_sha=${head}&per_page=100`;
  const jobKey="actions/runs/500/jobs?filter=latest&per_page=100";
  f.responses[runKey]={total_count:1,workflow_runs:[run]};
  f.responses[jobKey]={total_count:3,jobs:[bundle,android,ios]};
  const logs={501:checkoutLog(),502:checkoutLog()};
  f.input.jobLog=id=>logs[id];
  f.input.git.changedPaths=()=>["components/register.tsx","AGENTS.md","native/main.mts","native/test.mjs","tests/search-scroll-scenario.mjs"];
  return {...f,nativeRun:run,bundle,android,ios,logs,runKey,jobKey};
}
test("known documentation and offline generator can use exact full PR evidence; first rollout still shadows",()=>{
  const f=fixture();
  f.input.git.changedPaths=()=>["AGENTS.md","scripts/generate-product-category-vectors.mjs"];
  assert.equal(decide(f.input).mode,"reuse");
  const first=fixture({prior:"full"});
  first.input.git.changedPaths=f.input.git.changedPaths;
  assert.equal(decide(first.input).mode,"shadow");
});
test("native edits and shared search scenario require exact successful PR bundle + Android, with manual iOS skipped",()=>{
  for(const [prior,expected] of [["shadow","reuse"],["reuse","reuse"],["full","shadow"]]) {
    assert.equal(decide(nativeFixture(prior).input).mode,expected);
  }
  const onlyCase=fixture();
  onlyCase.input.git.changedPaths=()=>["tests/search-scroll-scenario.mjs"];
  assert.equal(decide(onlyCase.input).mode,"full");
  const partial=fixture({scope:"lp"});
  partial.input.git.changedPaths=()=>["native/main.mts","app/lp/landing.css"];
  assert.equal(decide(partial.input).mode,"full");
});
test("native checkout witness accepts source only from the trusted checkout action before candidate code",()=>{
  const valid=checkoutLog();
  assert.equal(nativeCheckoutMatches(valid,42,source),true);
  for(const log of [
    checkoutLog(head),checkoutLog(source,43),
    valid.replace("actions/checkout@v4","actions/checkout@v3"),
    valid.replace("actions/setup-node@v4","candidate echo"),
    checkoutLog(head)+"\n"+valid,
    valid.replace("[command]/usr/bin/git log -1 --format=%H","echo"),
    valid.replace("[command]/usr/bin/git log -1 --format=%H","[command]/usr/bin/git log -1 --format=%H\n"+source+"\n[command]/usr/bin/git log -1 --format=%H"),
    "x".repeat(1024*1024+1),null
  ]) assert.equal(nativeCheckoutMatches(log,42,source),false);
});
test("every uncertain native evidence fails closed",()=>{
  for(const [name,mutate] of [
    ["missing run",f=>delete f.responses[f.runKey]],
    ["incomplete run list",f=>f.responses[f.runKey].total_count++],
    ["latest run failure",f=>{const l=f.responses[f.runKey];l.workflow_runs.push({...f.nativeRun,id:501,created_at:ts(-950),conclusion:"failure"});l.total_count++}],
    ["run failed",f=>f.nativeRun.conclusion="failure"],
    ["untrusted workflow",f=>f.nativeRun.workflow_id=1],
    ["fork",f=>f.nativeRun.head_repository={...repo,id:12}],
    ["wrong head",f=>f.nativeRun.head_sha=source],
    ["after merge",f=>f.nativeRun.updated_at=ts(-1)],
    ["stale",f=>f.nativeRun.created_at=ts(-700000)],
    ["draft",f=>f.bundle.name="draft-bundle"],
    ["missing bundle",f=>{f.responses[f.jobKey].jobs.shift();f.responses[f.jobKey].total_count--}],
    ["duplicate Android",f=>{f.responses[f.jobKey].jobs.push({...f.android});f.responses[f.jobKey].total_count++}],
    ["bundle failed",f=>f.bundle.conclusion="failure"],
    ["Android failed",f=>f.android.conclusion="failure"],
    ["foreign job",f=>f.bundle.run_id=100],
    ["wrong job head",f=>f.android.head_sha=source],
    ["bad attempt",f=>f.android.run_attempt=3],
    ["old job",f=>f.bundle.started_at=ts(-1100)],
    ["late job",f=>f.android.completed_at=ts(-1)],
    ["bundle tests skipped",f=>f.bundle.steps.find(s=>s.name==="Run npm --prefix native test").conclusion="skipped"],
    ["emulator omitted",f=>f.android.steps=f.android.steps.filter(s=>!s.name.includes("/dev/kvm"))],
    ["unexpected iOS",f=>f.ios.conclusion="success"],
    ["missing log",f=>delete f.logs[501]],
    ["wrong source",f=>f.logs[502]=checkoutLog(head)],
    ["forged late echo",f=>f.logs[502]=checkoutLog(head)+"\n"+checkoutLog()],
    ["unavailable logs API",f=>f.input.jobLog=()=>{throw Error("unavailable")}],
    ["native build config",f=>f.input.git.changedPaths=()=>["native/build.mjs"]],
    ["native lock",f=>f.input.git.changedPaths=()=>["native/package-lock.json"]],
    ["CI policy",f=>f.input.git.changedPaths=()=>["scripts/ci-reuse.mjs"]],
    ["shared scenario with Web proof failed",f=>f.verify.steps.find(s=>s.name==="Browser tests").conclusion="failure"]
  ]) {
    const f=nativeFixture();mutate(f);assert.equal(decide(f.input).mode,"full",name);
  }
});
