export interface Header {
  name: string;
  value: string;
}

export type Command =
  | { help: true }
  | {
      help: false;
      spec: string;
      baseUrl: string;
      headers: Header[];
      timeoutMs: number;
      maxCasesPerOp: number;
      seed?: number;
      outPath?: string;
      jsonPath?: string;
      htmlPath?: string;
      dryRun: boolean;
      only: string[];
      skip: string[];
    };

export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandError";
  }
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_CASES = 40;
const VALUE_FLAGS = new Set([
  "--base-url",
  "--header",
  "--timeout",
  "--max-cases-per-op",
  "--seed",
  "--out",
  "--json",
  "--html",
  "--only",
  "--skip",
]);
const NUMERIC_FLAGS = new Set(["--timeout", "--max-cases-per-op", "--seed"]);

export function parseCommand(argv: string[]): Command {
  const headers: Header[] = [];
  const positional: string[] = [];
  let baseUrl: string | undefined;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let maxCasesPerOp = DEFAULT_MAX_CASES;
  let seed: number | undefined;
  let outPath: string | undefined;
  let jsonPath: string | undefined;
  let htmlPath: string | undefined;
  let dryRun = false;
  let help = false;
  const only: string[] = [];
  const skip: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";

    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (!arg.startsWith("-")) {
      positional.push(arg);
      continue;
    }

    let flag = arg;
    let inline: string | undefined;
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq > 2) {
      flag = arg.slice(0, eq);
      inline = arg.slice(eq + 1);
    }
    if (!VALUE_FLAGS.has(flag)) throw new CommandError(`unknown flag: ${flag}`);

    let value: string;
    if (inline !== undefined) {
      value = inline;
    } else {
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("-") && !isNumericValue(flag, next))) {
        throw new CommandError(`${flag} needs a value`);
      }
      value = next;
      i += 1;
    }

    if (flag === "--base-url") {
      baseUrl = value.trim();
    } else if (flag === "--header") {
      headers.push(splitHeader(value));
    } else if (flag === "--timeout") {
      timeoutMs = positiveInt(value, flag);
    } else if (flag === "--max-cases-per-op") {
      maxCasesPerOp = positiveInt(value, flag);
    } else if (flag === "--seed") {
      seed = anyInt(value, flag);
    } else if (flag === "--out") {
      const out = value.trim();
      if (!out) throw new CommandError("--out needs a file path");
      outPath = out;
    } else if (flag === "--json") {
      const json = value.trim();
      if (!json) throw new CommandError("--json needs a file path");
      jsonPath = json;
    } else if (flag === "--html") {
      const html = value.trim();
      if (!html) throw new CommandError("--html needs a file path");
      htmlPath = html;
    } else if (flag === "--only") {
      only.push(...splitOps(value, flag));
    } else if (flag === "--skip") {
      skip.push(...splitOps(value, flag));
    } else {
      throw new CommandError(`unknown flag: ${flag}`);
    }
  }

  if (help) return { help: true };

  if (positional.length > 1) {
    throw new CommandError(`unexpected argument: ${positional[1]}`);
  }
  const spec = positional[0];
  if (!spec) throw new CommandError("spec path is required");
  if (!baseUrl) throw new CommandError("--base-url is required");
  assertHttpUrl(baseUrl);

  return {
    help: false,
    spec,
    baseUrl,
    headers,
    timeoutMs,
    maxCasesPerOp,
    dryRun,
    only,
    skip,
    ...(seed !== undefined ? { seed } : {}),
    ...(outPath !== undefined ? { outPath } : {}),
    ...(jsonPath !== undefined ? { jsonPath } : {}),
    ...(htmlPath !== undefined ? { htmlPath } : {}),
  };
}

function splitOps(value: string, flag: string): string[] {
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) throw new CommandError(`${flag} needs an operation`);
  return parts;
}

function isNumericValue(flag: string, token: string): boolean {
  return NUMERIC_FLAGS.has(flag) && /^-?\d+$/.test(token);
}

function splitHeader(raw: string): Header {
  const idx = raw.indexOf(":");
  if (idx <= 0) throw new CommandError("header must look like name:value");
  const name = raw.slice(0, idx).trim();
  const value = raw.slice(idx + 1).trim();
  if (!name || !value) throw new CommandError("header must look like name:value");
  return { name, value };
}

function positiveInt(value: string, flag: string): number {
  if (!/^[0-9]+$/.test(value)) {
    throw new CommandError(`${flag} must be a positive integer`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new CommandError(`${flag} must be a positive integer`);
  }
  return n;
}

function anyInt(value: string, flag: string): number {
  if (!/^-?[0-9]+$/.test(value)) {
    throw new CommandError(`${flag} must be an integer`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new CommandError(`${flag} must be an integer`);
  }
  return n;
}

function assertHttpUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CommandError("--base-url must be an http(s) url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new CommandError("--base-url must be an http(s) url");
  }
}
