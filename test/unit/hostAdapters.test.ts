import { expect, it, vi } from "vitest";

const findFiles = vi.fn(async (_include: unknown, _exclude?: unknown, _max?: number) => []);
const showQuickPick = vi.fn(async () => undefined);
class RelativePattern {
  constructor(
    readonly base: unknown,
    readonly pattern: string,
  ) {}
}
vi.mock("vscode", () => ({
  RelativePattern,
  l10n: { t: (text: string) => text },
  window: {
    showQuickPick,
    activeTextEditor: undefined,
    visibleTextEditors: [],
    tabGroups: { all: [], activeTabGroup: {} },
  },
  workspace: { findFiles, asRelativePath: String },
  Disposable: class {},
}));

it("offers only files of the chat's folder: a pick is resolved inside it", async () => {
  const { createApplyCodeService } = await import("../../src/chat/services/hostAdapters");
  const folder = { name: "app", index: 0, uri: { fsPath: "/work/app" } };
  const service = createApplyCodeService({
    getFolder: () => folder as never,
    resolve: async () => undefined,
    diffs: {} as never,
    warn: () => {},
  });
  await service.apply("const a = 1;");
  expect(findFiles.mock.calls[0][0]).toMatchObject({ base: folder });
});
