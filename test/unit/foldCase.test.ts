import { expect, it } from "vitest";
import { foldCase } from "../../src/shared/foldCase";

it("keeps every character in its place", () => {
  expect(foldCase("Hello WORLD")).toBe("hello world");
  const text = "İstanbul 😀 FILE";
  expect(foldCase(text)).toHaveLength(text.length);
  expect(foldCase(text).indexOf("file")).toBe(text.indexOf("FILE"));
});
