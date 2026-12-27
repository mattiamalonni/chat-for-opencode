interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[]; // each line keeps its leading ' ', '-', '+'
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Every hunk of a unified diff (git or plain `Index:` style), whichever file it belongs to. */
export function parseHunks(patch: string): Hunk[] {
  return parseFiles(patch).flat();
}

/**
 * The hunks of each file in a unified diff. The line counts of a hunk header are only a hint:
 * models often get them wrong, and strict parsers (jsdiff) refuse such patches outright.
 */
function parseFiles(patch: string): Hunk[][] {
  const files: Hunk[][] = [];
  let hunks: Hunk[] | undefined;
  let current: Hunk | undefined;
  const source = patch.split("\n");
  if (source.at(-1) === "") source.pop();
  for (const [i, line] of source.entries()) {
    // The header of the next file. A removed `-- x` line looks like one, so inside a hunk that
    // still misses lines it is content, unless a new hunk follows and those two lines would not
    // complete this one: then it is the count that is wrong.
    const header = line.startsWith("--- ") && !!source[i + 1]?.startsWith("+++ ");
    const next = header && (!current || isComplete(current) || (HUNK_RE.test(source[i + 2] ?? "") && !missesOnePair(current)));
    if (/^(?:diff --git |Index: )/.test(line) || next) {
      hunks = undefined;
      current = undefined;
      continue;
    }
    const m = HUNK_RE.exec(line);
    if (m) {
      current = {
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        lines: [],
      };
      if (!hunks) files.push((hunks = []));
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("\\")) {
      // "\ No newline at end of file" applies to the previous line.
      const prev = current.lines[current.lines.length - 1];
      if (prev !== undefined) current.lines[current.lines.length - 1] = prev + "\u0000";
      continue;
    }
    const c = line[0];
    if (c === " " || c === "-" || c === "+") current.lines.push(line);
    else if (line === "") current.lines.push(" ");
  }
  // Drop trailing blank context lines produced by the final newline of the patch.
  for (const h of files.flat()) {
    while (h.lines.length > 0 && countSide(h, "old") > h.oldLines && h.lines[h.lines.length - 1] === " ") {
      h.lines.pop();
    }
  }
  return files;
}

function isComplete(h: Hunk): boolean {
  return countSide(h, "old") >= h.oldLines && countSide(h, "new") >= h.newLines;
}

/** One removed and one added line short of its declared counts. */
function missesOnePair(h: Hunk): boolean {
  return h.oldLines - countSide(h, "old") === 1 && h.newLines - countSide(h, "new") === 1;
}

function countSide(h: Hunk, side: "old" | "new"): number {
  return h.lines.filter((l) => l[0] === " " || l[0] === (side === "old" ? "-" : "+")).length;
}

/** The text of a hunk line: without its sign, its "no newline" mark and its carriage return. */
function hunkText(raw: string): string {
  return (raw.endsWith("\u0000") ? raw.slice(0, -1) : raw).slice(1).replace(/\r$/, "");
}

/**
 * Applies a unified patch to `content`.
 * `reverse: true` turns the "new" side back into the "old" one (used to reconstruct the
 * original of an already applied change). Returns `undefined` when a hunk does not match, or when
 * the patch covers several files: `content` is only one of them.
 *
 * Line endings never decide a match. Lines the patch does not touch keep theirs; a new line takes the
 * ending the patch gives it, or that of the lines around it when the patch carries none.
 */
export function applyPatch(content: string, patch: string, opts: { reverse?: boolean } = {}): string | undefined {
  // A patch that is itself saved with CRLF says nothing about the file's endings.
  const files = parseFiles(/^@@.*\r$/m.test(patch) ? patch.replace(/\r\n/g, "\n") : patch);
  if (files.length === 0) return content;
  if (files.length > 1) return undefined;
  const hunks = files[0];
  const patchHasEndings = hunks.some((h) => h.lines.some((raw) => /\r\0?$/.test(raw)));
  const hadTrailingNewline = content.endsWith("\n");
  const lines = content.length === 0 ? [] : content.split("\n");
  if (hadTrailingNewline) lines.pop();
  // The last line may get a successor: give it the ending of the one before it for now.
  else if (lines.at(-2)?.endsWith("\r")) lines[lines.length - 1] += "\r";
  const bare = lines.map((line) => line.replace(/\r$/, ""));

  const from = opts.reverse ? "+" : "-";
  const to = opts.reverse ? "-" : "+";
  const out: string[] = [];
  let cursor = 0;
  let endsWithoutNewline = !hadTrailingNewline && content.length > 0;

  for (const h of hunks) {
    const expected = h.lines.filter((raw) => raw[0] === " " || raw[0] === from).map(hunkText);
    const start = (opts.reverse ? h.newStart : h.oldStart) - (expected.length === 0 ? 0 : 1);
    const at = findMatch(bare, expected, Math.max(start, cursor), cursor);
    if (at === undefined) return undefined;
    out.push(...lines.slice(cursor, at));
    cursor = at;
    const ending = (lines[at] ?? lines[at - 1])?.endsWith("\r") ? "\r" : "";
    let noNewline = false;
    for (const raw of h.lines) {
      if (raw[0] === " ") out.push(lines[cursor]);
      else if (raw[0] === to) out.push(hunkText(raw) + (patchHasEndings ? (/\r\0?$/.test(raw) ? "\r" : "") : ending));
      if (raw[0] !== to) cursor++;
      if (raw[0] !== from) noNewline = raw.endsWith("\u0000");
    }
    if (cursor >= lines.length) endsWithoutNewline = noNewline;
  }
  out.push(...lines.slice(cursor));
  if (out.length === 0) return "";
  const text = out.join("\n");
  return endsWithoutNewline ? text.replace(/\r$/, "") : `${text}\n`;
}

function findMatch(lines: string[], expected: string[], preferred: number, min: number): number | undefined {
  const matches = (at: number) => {
    if (at < min || at + expected.length > lines.length) return false;
    for (let i = 0; i < expected.length; i++) if (lines[at + i] !== expected[i]) return false;
    return true;
  };
  if (matches(preferred)) return preferred;
  for (let delta = 1; delta <= Math.max(preferred, lines.length); delta++) {
    if (matches(preferred - delta)) return preferred - delta;
    if (matches(preferred + delta)) return preferred + delta;
  }
  return undefined;
}

function appendHunkLines(hunks: ReturnType<typeof parseHunks>, before: string[], after: string[]): void {
  for (const h of hunks) {
    for (const raw of h.lines) {
      const text = hunkText(raw);
      if (raw[0] !== "+") before.push(text);
      if (raw[0] !== "-") after.push(text);
    }
  }
}

/**
 * Builds the two sides of a diff from the changed hunks only (plus their context), with a header
 * per file. Feeding these to a native diff editor shows just the modifications, never whole files.
 */
export function hunksSides(files: Array<{ file: string; patch: string }>): { before: string; after: string } {
  const before: string[] = [];
  const after: string[] = [];
  for (const { file, patch } of files) {
    const hunks = parseHunks(patch);
    if (hunks.length === 0) continue;
    const header = `===== ${file} =====`;
    before.push(header);
    after.push(header);
    appendHunkLines(hunks, before, after);
  }
  return { before: before.join("\n"), after: after.join("\n") };
}

/** Best-effort "old" and "new" text when no file content is available (e.g. deleted files). */
export function sidesFromPatch(patch: string): { before: string; after: string } {
  const before: string[] = [];
  const after: string[] = [];
  appendHunkLines(parseHunks(patch), before, after);
  return { before: before.join("\n"), after: after.join("\n") };
}

/** One line of an inline diff. `line` is its number on the side it belongs to (the new one for context). */
export interface DiffRow {
  kind: "add" | "del" | "context" | "gap";
  line?: number;
  text: string;
}

/** The changed lines of a patch with their context, ready to render; hunks are separated by a gap. */
export function diffRows(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const hunk of parseHunks(patch)) {
    if (rows.length > 0) rows.push({ kind: "gap", text: "" });
    let before = hunk.oldStart;
    let after = hunk.newStart;
    for (const raw of hunk.lines) {
      const text = hunkText(raw);
      if (raw[0] === "+") rows.push({ kind: "add", line: after++, text });
      else if (raw[0] === "-") rows.push({ kind: "del", line: before++, text });
      else {
        rows.push({ kind: "context", line: after++, text });
        before++;
      }
    }
  }
  return rows;
}
