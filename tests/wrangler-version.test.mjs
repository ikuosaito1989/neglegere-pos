import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const id = "095f00a7-23a7-43b7-a227-e4c97cab5f22";
const valid = { type: "version-upload", worker_name: "neglegere-pos", version_id: id };
function parse(lines) {
  const directory = mkdtempSync(join(tmpdir(), "pos-version-"));
  const file = join(directory, "out.ndjson");
  try {
    writeFileSync(file, lines.join("\n"));
    return spawnSync(process.execPath, ["read-wrangler-version.mjs", file], { encoding: "utf8" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
test("one exact successful upload record yields its UUID", () => {
  const result = parse([JSON.stringify({ type: "other" }), JSON.stringify(valid), ""]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), id);
});
test("never deploy a missing, failed, mismatched or ambiguous upload", () => {
  for (const lines of [
    [],
    ["bad JSON"],
    [JSON.stringify({ ...valid, worker_name: "other-worker" })],
    [JSON.stringify({ ...valid, version_id: "version; command" })],
    [JSON.stringify(valid), JSON.stringify(valid)],
    [JSON.stringify(valid), JSON.stringify({ type: "command-failed" })],
  ]) {
    const result = parse(lines);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
  }
});
