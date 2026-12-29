import type { TextPart, ToolPart, TurnStats, UiAssistantMessage, UiMessage } from "../shared/chatReducer";

/** What the conversation draws, one after the other. Apart from the model, which needs the components. */
export type ConversationItem =
  | { kind: "message"; message: UiMessage }
  | { kind: "assistant"; key: string; message: UiAssistantMessage; parts: TextPart[]; grouped: boolean }
  | { kind: "question"; key: string; part: ToolPart }
  /** `earlier`: the same call made just before, merged in one row when it is drawn. */
  | { kind: "tool"; key: string; part: ToolPart; earlier?: ToolPart[] }
  | { kind: "status"; key: string; message: UiAssistantMessage; typing: boolean }
  | { kind: "step"; key: string; index: number; lastIndex: number; details: ConversationItem[]; live: boolean }
  /** Everything a turn did before its last comment, or its answer. `errors` leaves out what a later call put right. */
  | { kind: "work"; key: string; steps: number; errors: number; items: ConversationItem[] }
  | { kind: "turnStats"; key: string; stats: TurnStats };
