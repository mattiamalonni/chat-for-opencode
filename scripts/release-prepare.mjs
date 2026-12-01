// Prepares a release in the working tree, before the "Release X.Y.Z" commit (see docs/RELEASING.md):
//   npm run release:prepare -- X.Y.Z
// - bumps package.json / package-lock.json (npm version, no git tag),
// - turns `## Unreleased` into `## X.Y.Z — today` in CHANGELOG.md,
// - retires the released sections beyond RELEASES_KEPT and updates the "Older releases" pointer.
// Nothing is committed or pushed. A section is only retired when its tag exists, because its notes
// must already be on GitHub Releases.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareChangelog, RELEASES_KEPT } from "./changelog.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = process.argv[2]?.replace(/^v/, "");
if (!version) {
  console.error("Usage: npm run release:prepare -- X.Y.Z");
  process.exit(1);
}

const current = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
if (!newer(version, current)) {
  console.error(`${version} is not newer than the current version ${current}.`);
  process.exit(1);
}

const changelogPath = join(root, "CHANGELOG.md");
// Local calendar date (YYYY-MM-DD): a UTC date would be a day off around midnight.
const today = new Date().toLocaleDateString("sv-SE");
let result;
try {
  result = prepareChangelog(readFileSync(changelogPath, "utf8"), version, today, RELEASES_KEPT);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const tags = new Set(execFileSync("git", ["tag", "--list", "v*"], { cwd: root, encoding: "utf8" }).split("\n"));
const untagged = result.retired.filter((v) => !tags.has(`v${v}`));
if (untagged.length > 0) {
  console.error(`Refusing to retire sections without a release tag (their notes are not on GitHub): ${untagged.join(", ")}`);
  process.exit(1);
}

execFileSync("npm", ["version", version, "--no-git-tag-version"], { cwd: root, stdio: "ignore", shell: process.platform === "win32" });
writeFileSync(changelogPath, result.text);

console.log(`Prepared ${version} (was ${current}).`);
console.log(`CHANGELOG.md keeps ${result.kept.join(", ")}${result.retired.length ? `; retired ${result.retired.join(", ")}` : ""}.`);
console.log(`Next: review the diff, then
  git commit -am "Release ${version}"
  git push
  git tag v${version}
  git push origin v${version}`);
