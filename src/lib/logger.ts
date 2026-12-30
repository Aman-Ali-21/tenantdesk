import { pino, type DestinationStream, type Logger as PinoLogger } from "pino";
import { getEnv, type Env } from "./env";

type Fields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: Fields): void;
  info(message: string, fields?: Fields): void;
  warn(message: string, fields?: Fields): void;
  error(message: string, fields?: Fields): void;
  child(fields: Fields): Logger;
}

const REDACTED = "[redacted]";
const MAX_DEPTH = 8;
const MAX_ERROR_MESSAGE_LENGTH = 300;

// Matches the end of a normalised name, so resetToken is hidden but the metric tokensIn is not.
const SECRET_NAME = /(password|passwordhash|secret|token|tokenhash|apikey|authorization|cookie)$/;
// Fields that hold what customers and agents wrote.
const MESSAGE_NAMES = new Set(["content", "question", "answer", "prompt"]);
// Greedy up to the last @, because passwords can contain unescaped symbols.
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/)[^\s"']*@/gi;

function isSensitiveName(name: string): boolean {
  const normalised = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SECRET_NAME.test(normalised) || MESSAGE_NAMES.has(normalised);
}

function maskText(text: string): string {
  return text.replace(URL_CREDENTIALS, `$1${REDACTED}@`);
}

function sanitiseError(error: Error, depth: number): Fields {
  // Database errors put query parameters, which can be customer data, on later lines.
  const firstLine = error.message.split("\n", 1)[0] ?? "";
  const frames = error.stack?.split("\n").filter((line) => /^\s+at /.test(line));
  return {
    type: error.name,
    message: maskText(firstLine).slice(0, MAX_ERROR_MESSAGE_LENGTH),
    ...("code" in error ? { code: sanitise(error.code, depth + 1) } : {}),
    ...(frames ? { stack: frames.join("\n") } : {}),
    ...(error.cause === undefined ? {} : { cause: sanitise(error.cause, depth + 1) }),
  };
}

function sanitiseFields(fields: object, depth: number): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      name,
      isSensitiveName(name) ? REDACTED : sanitise(value, depth + 1),
    ]),
  );
}

function sanitise(value: unknown, depth: number): unknown {
  if (typeof value === "string") return maskText(value);
  if (typeof value !== "object" || value === null) return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (value instanceof Error) return sanitiseError(value, depth);
  if (value instanceof Date) return value;
  if (value instanceof URL) return maskText(value.href);
  if (Array.isArray(value)) return value.map((item) => sanitise(item, depth + 1));
  return sanitiseFields(value, depth);
}

/** Every value passes through here before pino sees it, including child logger fields. */
function wrap(target: PinoLogger): Logger {
  const write = (level: "debug" | "info" | "warn" | "error") => (message: string, fields: Fields = {}) => {
    if (target.isLevelEnabled(level)) target[level](sanitiseFields(fields, 0), maskText(message));
  };
  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    child: (fields) => wrap(target.child(sanitiseFields(fields, 0))),
  };
}

export function createLogger(options: {
  level: Env["LOG_LEVEL"];
  destination?: DestinationStream;
}): Logger {
  const settings = {
    level: options.level,
    base: null,
    timestamp: pino.stdTimeFunctions.isoTime,
    // Errors are already sanitised. Pino would otherwise reformat them.
    serializers: { err: (value: unknown) => value },
    formatters: { level: (label: string) => ({ level: label }) },
  };
  return wrap(options.destination ? pino(settings, options.destination) : pino(settings));
}

let cached: Logger | undefined;

export function getLogger(): Logger {
  cached ??= createLogger({ level: getEnv().LOG_LEVEL });
  return cached;
}
