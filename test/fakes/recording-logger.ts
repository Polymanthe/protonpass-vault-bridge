import type { Logger } from "../../src/ports/logger.ts";

export interface LogEntry {
  level: keyof Logger;
  event: string;
  details?: Record<string, unknown>;
}

export class RecordingLogger implements Logger {
  readonly entries: LogEntry[] = [];

  info(event: string, details?: Record<string, unknown>) {
    this.entries.push({ level: "info", event, details });
  }
  warn(event: string, details?: Record<string, unknown>) {
    this.entries.push({ level: "warn", event, details });
  }
  error(event: string, details?: Record<string, unknown>) {
    this.entries.push({ level: "error", event, details });
  }

  events(level: keyof Logger) {
    return this.entries.filter((entry) => entry.level === level).map((entry) => entry.event);
  }
}
