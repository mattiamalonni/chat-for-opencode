import { chosenVariant } from "../../shared/variants";

/** The part of a picker item a variant needs (structurally a `PickerItem`). */
type VariantItem = { value: string; label: string };

/**
 * Reasoning-effort choices for the selected model. The server's `"default"` is the _Default_ entry
 * (see `chosenVariant`). Any other selected variant the model does not list (a session started
 * elsewhere, or a list that changed) is kept as its own entry: with no matching item the picker would
 * show an empty box, and quietly showing _Default_ would misstate what is used.
 */
export function variantItems(variants: { id: string }[], selected: string | undefined, defaultLabel: string): VariantItem[] {
  const items: VariantItem[] = [{ value: "", label: defaultLabel }, ...variants.map((v) => ({ value: v.id, label: v.id }))];
  const chosen = chosenVariant(selected, variants);
  if (chosen && !items.some((item) => item.value === chosen)) items.push({ value: chosen, label: chosen });
  return items;
}

/** The picker value for the selected variant: `""` is the _Default_ entry. */
export function variantValue(variants: { id: string }[], selected: string | undefined): string {
  return chosenVariant(selected, variants) ?? "";
}
