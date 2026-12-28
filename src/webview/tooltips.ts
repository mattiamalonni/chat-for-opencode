/**
 * Grows each tooltip towards the side with room for it; in a narrow view neither may have enough, so
 * it also slides back inside the edge. Every size is read before anything is written.
 */
export function placeTooltips(hosts: Iterable<HTMLElement>): void {
  const updates: { el: HTMLElement; dir: "left" | "right"; shift: number }[] = [];
  for (const el of hosts) {
    const tip = getComputedStyle(el, "::after");
    if (tip.content === "none" || tip.display === "none") continue;
    const width = parseFloat(tip.width) || 0;
    const rect = el.getBoundingClientRect();
    const dir = window.innerWidth - rect.right >= width + 8 ? "right" : "left";
    updates.push({ el, dir, shift: dir === "left" ? Math.max(0, 8 - (rect.right - width)) : 0 });
  }
  for (const { el, dir, shift } of updates) {
    el.dataset.tipDir = dir;
    if (shift > 0) el.style.setProperty("--tip-shift", `${Math.ceil(shift)}px`);
    else el.style.removeProperty("--tip-shift");
  }
}
