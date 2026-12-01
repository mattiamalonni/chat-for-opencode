import { describe, expect, it } from "vitest";
import { chosenVariant } from "../../src/shared/variants";
import { variantItems, variantValue } from "../../src/webview/composer/variants";

describe("variantItems", () => {
  it("lists Default and the model's variants", () => {
    expect(variantItems([{ id: "low" }, { id: "high" }], "high", "Default")).toEqual([
      { value: "", label: "Default" },
      { value: "low", label: "low" },
      { value: "high", label: "high" },
    ]);
  });

  it("keeps a selected variant the model does not list, so the picker never shows an empty box", () => {
    expect(variantItems([{ id: "low" }], "max", "Default").at(-1)).toEqual({ value: "max", label: "max" });
    expect(variantItems([{ id: "low" }], undefined, "Default")).toHaveLength(2);
  });

  it('shows the server\'s "default" as the Default entry, not as a second one', () => {
    const variants = [{ id: "none" }, { id: "high" }];
    expect(variantItems(variants, "default", "Default").map((i) => i.label)).toEqual(["Default", "none", "high"]);
    expect(variantValue(variants, "default")).toBe("");
    expect(variantValue(variants, "high")).toBe("high");
  });
});

describe("chosenVariant", () => {
  it('reads the server\'s "default" as no variant unless the model really lists one', () => {
    expect(chosenVariant("default", [{ id: "high" }])).toBeUndefined();
    expect(chosenVariant("default", [{ id: "default" }, { id: "high" }])).toBe("default");
    expect(chosenVariant("high", [{ id: "high" }])).toBe("high");
    expect(chosenVariant(undefined, [{ id: "high" }])).toBeUndefined();
  });
});
