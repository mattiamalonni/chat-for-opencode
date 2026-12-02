/** Computed styles a hidden mirror needs to lay text out exactly like the textarea does. */
const MIRRORED = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "fontStretch",
  "fontFeatureSettings",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textTransform",
  "textIndent",
  "tabSize",
  "whiteSpace",
  "wordBreak",
  "overflowWrap",
  "direction",
] as const;

/**
 * Whether the caret sits on the first and/or last *visual* line of a textarea: hard line breaks and
 * soft wraps both count. A text selection is on neither, so Up/Down keep their native behaviour.
 *
 * Lays the text out in an off-screen mirror of the textarea's content box and compares the vertical
 * position of markers placed at the start, at the caret and at the end of the text.
 */
export function caretEdgeLines(el: HTMLTextAreaElement): { first: boolean; last: boolean } {
  const caret = el.selectionStart;
  if (caret !== el.selectionEnd) return { first: false, last: false };
  const value = el.value;
  const before = value.slice(0, caret);
  const after = value.slice(caret);
  // Fast path: a hard line break settles it without measuring.
  const hardFirst = !before.includes("\n");
  const hardLast = !after.includes("\n");
  if (!hardFirst && !hardLast) return { first: false, last: false };

  const style = getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const prop of MIRRORED) mirror.style[prop] = style[prop];
  const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    top: "0",
    left: "-9999px",
    boxSizing: "content-box",
    padding: "0",
    border: "0",
    // clientWidth excludes a vertical scrollbar, which the wrapping width excludes too.
    width: `${el.clientWidth - padding}px`,
    height: "auto",
    overflow: "hidden",
  });
  const marker = () => mirror.appendChild(document.createElement("span"));
  const start = marker();
  mirror.appendChild(document.createTextNode(before));
  const at = marker();
  mirror.appendChild(document.createTextNode(after));
  const end = marker();
  document.body.appendChild(mirror);
  try {
    return {
      first: hardFirst && at.offsetTop === start.offsetTop,
      last: hardLast && at.offsetTop === end.offsetTop,
    };
  } finally {
    mirror.remove();
  }
}
