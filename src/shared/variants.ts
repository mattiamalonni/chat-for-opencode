/**
 * OpenCode reports a session that uses a model's default reasoning effort with the literal variant
 * `"default"`, which is not in the model's variant list. The chat shows that as its own _Default_
 * entry (no variant). A model that really lists a `"default"` variant keeps it as a real choice.
 */
export const SERVER_DEFAULT_VARIANT = "default";

/** The variant actually chosen, or `undefined` for the model's default. */
export function chosenVariant(variant: string | undefined, variants: readonly { id: string }[]): string | undefined {
  if (!variant) return undefined;
  if (variant === SERVER_DEFAULT_VARIANT && !variants.some((v) => v.id === variant)) return undefined;
  return variant;
}
