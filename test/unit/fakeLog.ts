import type { Log, LogLevel } from "../../src/log/log";

/** Records `level line` pairs into `lines`; pass a level to drop what is below it. */
export function fakeLog(lines: string[] = [], minimum: LogLevel = "trace"): Log {
  const order: LogLevel[] = ["trace", "debug", "info", "warn", "error"];
  const enabled = (level: LogLevel) => order.indexOf(level) >= order.indexOf(minimum);
  const write = (level: LogLevel) => (line: string) => {
    if (enabled(level)) lines.push(`${level} ${line}`);
  };
  return { trace: write("trace"), debug: write("debug"), info: write("info"), warn: write("warn"), error: write("error"), enabled };
}
