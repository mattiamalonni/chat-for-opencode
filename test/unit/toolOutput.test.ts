import { describe, expect, it } from "vitest";
import { toolImage, toolImageFile, toolOutputLabel } from "../../src/shared/toolOutput";

const file = (uri: string, mime = "image/png", name?: string) => ({ type: "file" as const, uri, mime, name });

describe("tool output", () => {
  it("never puts inlined data into the text", () => {
    expect(toolOutputLabel(file("data:image/png;base64,AAAA"))).toBe("[image/png]");
    expect(toolOutputLabel(file("data:image/png;base64,AAAA", "image/png", "a.png"))).toBe("[image/png] a.png");
    expect(toolOutputLabel(file("file:///a.pdf", "application/pdf"))).toBe("[application/pdf] file:///a.pdf");
    expect(toolOutputLabel({ type: "text", text: "ok" })).toBe("ok");
  });

  it("finds the file a screenshot was saved to", () => {
    const text = (value: string) => ({ type: "text" as const, text: value });
    const saved = "/Users/me/Library/Application Support/Code (2)/runs/1/output/page-1.png";
    expect(toolImageFile([text(`### Result\n- [Screenshot of full page](${saved})\n### Page`), file("data:image/jpeg;base64,AAAA")])).toBe(
      saved,
    );
    expect(toolImageFile([text("see [the logo](/a/logo.png)")])).toBeUndefined();
  });

  it("shows inlined pictures only", () => {
    expect(toolImage(file("data:image/png;base64,AAAA"))).toBe("data:image/png;base64,AAAA");
    for (const uri of ["https://example.com/a.png", "file:///a.png", "data:text/html;base64,AAAA", "data:image/svg+xml;base64,AAAA"]) {
      expect(toolImage(file(uri))).toBeUndefined();
    }
  });
});
