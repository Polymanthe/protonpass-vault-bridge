import type { Logger } from "../ports/logger.ts";

/** One JSON object per line on stdout. */
export const createJsonLogger = (write: (line: string) => void = console.log): Logger => {
  const log = (level: keyof Logger) => (event: string, details?: Record<string, unknown>) =>
    write(JSON.stringify({ time: new Date().toISOString(), level, event, ...details }));
  return { info: log("info"), warn: log("warn"), error: log("error") };
};
