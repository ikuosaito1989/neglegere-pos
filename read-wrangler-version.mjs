import { readFileSync } from "node:fs";

const records = readFileSync(process.argv[2], "utf8")
  .split(/\r?\n/)
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line));
const uploads = records.filter((entry) => entry?.type === "version-upload");
const version = uploads[0];
if (
  uploads.length !== 1 ||
  version.worker_name !== "neglegere-pos" ||
  typeof version.version_id !== "string" ||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(version.version_id) ||
  records.some((entry) => entry?.type === "command-failed")
) {
  throw new Error("Expected exactly one successful upload of neglegere-pos.");
}
console.log(version.version_id);
