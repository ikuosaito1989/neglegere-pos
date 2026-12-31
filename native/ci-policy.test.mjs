import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../.github/workflows/native.yml", import.meta.url), "utf8");
const job = name => workflow.split("\n  " + name + ":\n")[1].split(/\n  [a-z]+:\n/)[0];

test("macOS is only scheduled for explicit manual ios/all dispatch", () => {
  assert.equal((workflow.match(/runs-on: macos-latest/g) || []).length, 1);
  assert.match(job("ios"), /if: github\.event_name == 'workflow_dispatch' && \(inputs\.platform == 'ios' \|\| inputs\.platform == 'all'\)/);
  assert.match(job("ios"), /xcodebuild .*CODE_SIGNING_ALLOWED=NO build/);
  assert.match(job("ios"), /bash native\/ci\/simulator\.sh/);
  assert.match(workflow, /options: \[ios, android, all\]/);
});

test("drafts avoid the full bundle and Android runner; ready starts full checks", () => {
  assert.match(workflow, /types: \[opened, synchronize, reopened, ready_for_review, converted_to_draft\]/);
  assert.match(workflow, /cancel-in-progress: .*event_name == 'pull_request'/);
  assert.match(job("bundle"), /draft == true && 'draft-bundle' \|\| 'bundle'/);
  assert.match(job("android"), /draft == true && 'draft-android'/);
  assert.match(job("android"), /event_name == 'pull_request' && github\.event\.pull_request\.draft == false/);
  for (const command of ["npm --prefix native run sync","npx playwright install --with-deps chromium","npm --prefix native test"]) {
    const next = job("bundle").split("run: " + command + "\n")[1].split("\n")[0];
    assert.match(next, /if: github\.event_name != 'pull_request' \|\| github\.event\.pull_request\.draft != true/);
  }
  assert.match(job("android"), /gradlew assembleDebug testDebugUnitTest/);
  assert.match(job("android"), /bash native\/ci\/emulator\.sh/);
});
