/**
 * Lower case for finding text, one character for one: `"İ".toLowerCase()` is longer than what it came
 * from, so a position found in the lowered text would point at the wrong place in the original.
 */
export function foldCase(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return Array.from(text, (char) => (char.toLowerCase().length === char.length ? char.toLowerCase() : char)).join("");
}
