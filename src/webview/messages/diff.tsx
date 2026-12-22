import { useMemo, useState } from "preact/hooks";

import { diffRows } from "../../shared/patch";

import { useT } from "../i18n";

const SIGN = { add: "+", del: "−", context: " ", gap: "" } as const;

/** Rows laid out at most: beyond this the native diff editor (the file row above) is the right tool. */
const MAX_ROWS = 400;

/**
 * The changed lines of one file, in place: what is about to be approved can be read without leaving
 * the chat. A long diff starts folded to its first `limit` rows.
 */
export function InlineDiff({ file, patch, limit = 14 }: { file: string; patch: string; limit?: number }) {
  const t = useT();
  const rows = useMemo(() => diffRows(patch), [patch]);
  const [full, setFull] = useState(false);
  if (rows.length === 0) return null;
  // Folding away two or three lines costs more than it saves.
  const foldable = rows.length > limit + 3;
  const shown = foldable && !full ? rows.slice(0, limit) : rows.slice(0, MAX_ROWS);
  return (
    <div class="inline-diff" role="group" aria-label={t("diffOf", file)}>
      <div class="diff-rows">
        {shown.map((row, i) => (
          <div key={i} class={`diff-row ${row.kind}`}>
            <span class="diff-line" aria-hidden="true">
              {row.kind === "gap" ? "⋯" : row.line}
            </span>
            <span class="diff-sign">{SIGN[row.kind]}</span>
            <span class="diff-text">{row.text}</span>
          </div>
        ))}
        {full && rows.length > MAX_ROWS && <div class="diff-cut">{t("diffTooLong", rows.length - MAX_ROWS)}</div>}
      </div>
      {foldable && (
        <button type="button" class="diff-more" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? t("diffShowLess") : t("diffShowAll", rows.length)}
        </button>
      )}
    </div>
  );
}
