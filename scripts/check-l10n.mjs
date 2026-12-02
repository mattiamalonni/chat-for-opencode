/**
 * Keeps the translation bundles in step with the source. Collects every string the extension passes
 * to `vscode.l10n.t` — the `STRINGS` table (webview, Connect panel, host notices), literal `t("…")`
 * calls on the host and the curated prompts of the `/` picker — and checks each `l10n/bundle.l10n.*.json`:
 * no string missing, no stale entry, the same `{0}` / `$file` placeholders. It does the same for
 * `package.nls.*.json` against `package.nls.json`.
 *
 *   node scripts/check-l10n.mjs            check (exit 1 on a problem)
 *   node scripts/check-l10n.mjs --report   also list the strings to translate, as JSON, for a new language
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ts = createRequire(join(root, "package.json"))("typescript");

/** Strings that reach `vscode.l10n.t`, in source order of discovery. */
function sourceStrings() {
  const out = new Set();
  const parse = (file) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const literal = (node) => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));

  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        // The webview's `t` takes STRINGS keys, not English text: those come from the table below.
        if (entry !== "webview") walk(path);
      } else if (/\.tsx?$/.test(entry) && !entry.endsWith(".generated.ts")) {
        const src = parse(path);
        const visit = (node) => {
          if (ts.isCallExpression(node)) {
            const callee = node.expression.getText(src);
            if ((callee === "t" || callee.endsWith(".t")) && literal(node.arguments[0])) out.add(node.arguments[0].text);
          }
          ts.forEachChild(node, visit);
        };
        visit(src);
      }
    }
  };
  walk(join(root, "src"));

  const collectProps = (file, accept) => {
    const src = parse(join(root, file));
    const visit = (node) => {
      if (ts.isPropertyAssignment(node) && literal(node.initializer) && accept(node, src)) out.add(node.initializer.text);
      ts.forEachChild(node, visit);
    };
    visit(src);
  };
  collectProps("src/shared/strings.ts", () => true);
  collectProps("src/chat/promptLibrary.ts", (node, src) => ["title", "description", "text"].includes(node.name.getText(src)));
  return out;
}

const placeholders = (text) => (text.match(/\{\d+\}|\$[a-z]+/g) ?? []).sort().join(" ");

function compare(label, expected, bundle) {
  const problems = [];
  for (const key of expected) {
    if (!(key in bundle)) problems.push(`missing: ${JSON.stringify(key)}`);
    else if (typeof bundle[key] !== "string" || !bundle[key].trim()) problems.push(`empty: ${JSON.stringify(key)}`);
    else if (placeholders(key) !== placeholders(bundle[key]) && expected instanceof Set)
      problems.push(`placeholders differ: ${JSON.stringify(key)}`);
  }
  const known = expected instanceof Set ? expected : new Set(expected);
  for (const key of Object.keys(bundle)) if (!known.has(key)) problems.push(`stale: ${JSON.stringify(key)}`);
  return problems.map((p) => `${label}: ${p}`);
}

const strings = sourceStrings();
const problems = [];
const l10nDir = join(root, "l10n");
for (const file of readdirSync(l10nDir).filter((f) => /^bundle\.l10n\.[\w-]+\.json$/.test(f))) {
  problems.push(...compare(`l10n/${file}`, strings, JSON.parse(readFileSync(join(l10nDir, file), "utf8"))));
}
const nlsKeys = Object.keys(JSON.parse(readFileSync(join(root, "package.nls.json"), "utf8")));
for (const file of readdirSync(root).filter((f) => /^package\.nls\.[\w-]+\.json$/.test(f))) {
  problems.push(...compare(file, nlsKeys, JSON.parse(readFileSync(join(root, file), "utf8"))));
}

if (process.argv.includes("--report")) {
  console.log(JSON.stringify(Object.fromEntries([...strings].sort().map((s) => [s, s])), null, 2));
}
if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} translation problem(s). See CONTRIBUTING.md → Translations.`);
  process.exit(1);
}
if (!process.argv.includes("--report")) console.log(`l10n: ${strings.size} strings, every bundle complete.`);
