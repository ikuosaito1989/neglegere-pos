// Fail closed: only cosmetic LP files and an optional version bump are eligible.
// App logic (including the LP camera/player), dependencies, and workflows are not.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LP_FILE = /^(?:app\/lp\/(?:landing\.css|page\.tsx)|public\/lp\/(?:[^/]+\/)*[^/]+\.(?:webp|png|jpe?g|avif|svg|gif|mp4|webm))$/i;
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

function releaseMetadata(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" &&
      Object.keys(value).length === 2 &&
      typeof value.version === "string" && /^\d+\.\d+\.\d+$/.test(value.version) &&
      typeof value.releaseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.releaseDate);
  } catch {
    return false;
  }
}

export function lpOnly(paths, oldVersion, newVersion) {
  if (paths.some(path => path.split("/").some(part => part === "." || part === ".."))) return false;
  if (!paths.some(path => LP_FILE.test(path))) return false;
  if (!paths.every(path => path === "version.json" || LP_FILE.test(path))) return false;
  return !paths.includes("version.json") ||
    (releaseMetadata(oldVersion) && releaseMetadata(newVersion));
}

export function classify(base, head) {
  try {
    // Require exact full hashes and a verified ancestor, not arbitrary Git refs.
    if (!/^[0-9a-f]{40}$/.test(base) || !/^[0-9a-f]{40}$/.test(head)) return false;
    git("merge-base", "--is-ancestor", base, head);
    const paths = git("diff", "--name-only", "--no-renames", "-z", base, head, "--")
      .split("\0").filter(Boolean);
    // A symlink or submodule is not a presentation asset even if its name
    // has an allowed extension. Check both sides, including deletions.
    for (const path of paths) {
      for (const revision of [base, head]) {
        const entry = git("--literal-pathspecs", "ls-tree", "-z", revision, "--", path);
        if (entry && !/^100644 blob [0-9a-f]{40}\t/.test(entry)) return false;
      }
    }
    const version = paths.includes("version.json");
    return lpOnly(paths, version ? git("show", base + ":version.json") : "",
      version ? git("show", head + ":version.json") : "");
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(classify(process.argv[2] ?? "", process.argv[3] ?? "") ? "true" : "false");
}
