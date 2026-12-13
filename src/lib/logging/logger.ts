/**
 * Minimal structured logger.
 *
 * Conventions:
 * - Log a short, constant message plus a context object; never interpolate
 *   user input into the message.
 * - Never log secrets or credentials. Keys that look sensitive are redacted.
 * - Include `organizationId` / `userId` in context when available so logs can
 *   be filtered per tenant without logging personal data.
 * - In production, logs are single-line JSON for log aggregation.
 *
 * Kept dependency-free on purpose; it can be swapped for pino or an
 * OpenTelemetry exporter later without changing call sites.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogContext = Record<string, unknown>;

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|database_url|hash/i;

function redact(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (depth > 4 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      SENSITIVE_KEY.test(key) ? "[REDACTED]" : redact(entry, depth + 1),
    ]),
  );
}

function resolveMinLevel(): LogLevel {
  const configured = process.env.LOG_LEVEL;
  if (configured === "debug" || configured === "info" || configured === "warn" || configured === "error") {
    return configured;
  }
  return process.env.NODE_ENV === "production" ? "info" : "debug";
}

function write(level: LogLevel, message: string, context?: LogContext): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[resolveMinLevel()]) {
    return;
  }
  const entry = {
    level,
    time: new Date().toISOString(),
    message,
    ...(context ? (redact(context) as LogContext) : {}),
  };
  const sink = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  if (process.env.NODE_ENV === "production") {
    sink(JSON.stringify(entry));
  } else {
    const { level: _level, time, message: msg, ...rest } = entry;
    sink(`[${time}] ${level.toUpperCase()} ${msg}`, Object.keys(rest).length ? rest : "");
  }
}

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
  child(bindings: LogContext): Logger;
}

function createLogger(bindings: LogContext = {}): Logger {
  const withBindings = (context?: LogContext) => ({ ...bindings, ...context });
  return {
    debug: (message, context) => write("debug", message, withBindings(context)),
    info: (message, context) => write("info", message, withBindings(context)),
    warn: (message, context) => write("warn", message, withBindings(context)),
    error: (message, context) => write("error", message, withBindings(context)),
    child: (childBindings) => createLogger({ ...bindings, ...childBindings }),
  };
}

export const logger = createLogger();
