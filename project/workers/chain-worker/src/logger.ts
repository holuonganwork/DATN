export type LogLevel = "info" | "warn" | "error";

export interface LogRecord {
  timestamp: string;
  level: LogLevel;
  service: "chain-worker";
  correlationId: string;
  event: string;
  data?: Record<string, unknown>;
}

export class WorkerLogger {
  log(
    level: LogLevel,
    event: string,
    correlationId: string,
    data?: Record<string, unknown>,
  ): void {
    const record: LogRecord = {
      timestamp: new Date().toISOString(),
      level,
      service: "chain-worker",
      correlationId,
      event,
      ...(data ? { data } : {}),
    };
    const line = `${JSON.stringify(record)}\n`;
    if (level === "error") {
      process.stderr.write(line);
    } else {
      process.stdout.write(line);
    }
  }

  info(event: string, correlationId: string, data?: Record<string, unknown>): void {
    this.log("info", event, correlationId, data);
  }

  warn(event: string, correlationId: string, data?: Record<string, unknown>): void {
    this.log("warn", event, correlationId, data);
  }

  error(event: string, correlationId: string, data?: Record<string, unknown>): void {
    this.log("error", event, correlationId, data);
  }
}
