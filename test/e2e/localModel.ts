import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

interface ChatRequest {
  messages?: { role: string; content?: unknown }[];
  tools?: { function: { name: string; parameters: { properties: Record<string, unknown> } } }[];
}

/**
 * An OpenAI-compatible model on localhost, scripted for the prompts of `real.test.ts`. OpenCode itself
 * is the real one, so sessions, events, permissions and timestamps are too; only the text is not.
 */
export async function startLocalModel(): Promise<{ config: string; close(): Promise<void> }> {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
    req.on("end", () => void reply(raw));
    const send = (delta: object, finish: string | null = null) =>
      res.write(
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
      );
    const reply = async (body: string) => {
      if (req.method !== "POST") {
        res.end("{}");
        return;
      }
      const { messages = [], tools = [] } = JSON.parse(body) as ChatRequest;
      const prompt = JSON.stringify(messages.filter((m) => m.role === "user").at(-1)?.content ?? "");
      const edit = tools.find((tool) => tool.function.name === "edit");
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (prompt.includes("Edit the file") && edit && messages.at(-1)?.role !== "tool") {
        const args: Record<string, string> = {};
        for (const key of Object.keys(edit.function.parameters.properties)) {
          if (/path/i.test(key)) args[key] = "a.txt";
          else if (/^old/i.test(key)) args[key] = prompt.includes("c instead of b") ? "b" : "a";
          else if (/^new/i.test(key)) args[key] = prompt.includes("c instead of b") ? "c" : "b";
        }
        const call = { index: 0, id: "call_1", type: "function", function: { name: "edit", arguments: JSON.stringify(args) } };
        send({ role: "assistant", tool_calls: [call] });
        send({}, "tool_calls");
      } else {
        const words = prompt.includes("essay") ? Array<string>(30).fill("word ") : [prompt.includes("excerpt") ? "bravo" : "pong"];
        for (const word of words) {
          if (res.destroyed) return;
          send({ role: "assistant", content: word });
          if (words.length > 1) await new Promise((r) => setTimeout(r, 100));
        }
        send({}, "stop");
      }
      res.end("data: [DONE]\n\n");
    };
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const config = {
    providers: {
      local: {
        name: "Local",
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: "none" },
        models: {
          scripted: {
            name: "Scripted",
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            limit: { context: 100_000, output: 8000 },
          },
        },
      },
    },
  };
  return {
    config: JSON.stringify(config),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
