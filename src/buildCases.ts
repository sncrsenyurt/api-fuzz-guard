import type { Operation, Schema } from "./operations.js";

export interface InputSlot {
  target: string;
  kind: string;
  schema?: Schema;
}

export interface FuzzCase {
  target: string;
  kind: string;
  omit?: boolean;
  value?: unknown;
}

const KIND_ORDER = [
  "empty string",
  "very long text",
  "negative number",
  "overflow number",
  "wrong type",
  "missing required",
  "extra property",
  "invalid enum",
  "bad format",
];

const MAX_DEPTH = 8;
const LONG_TEXT = 4096;

const BAD_FORMAT: Record<string, readonly string[]> = {
  email: ["not-an-email", "a@", "a @b.com"],
  "idn-email": ["not-an-email", "a@"],
  date: ["2020-13-40", "99-99-99", "tomorrow"],
  "date-time": ["2020-13-40T25:61:61Z", "yesterday", "2020-01-01"],
  time: ["25:99:99", "noon"],
  duration: ["nope", "P"],
  uri: ["http://", "not a uri", "://missing"],
  "uri-reference": ["http://", "not a uri"],
  url: ["http://", "not a url"],
  uuid: ["not-a-uuid", "123", "zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz"],
  ipv4: ["999.999.999.999", "1.2.3", "01.2.3.4"],
  ipv6: ["gggg::1", "::gg", "1"],
  hostname: ["-bad.example", "bad_host", "a..b"],
  byte: ["!!!!", "abc$"],
  password: ["bad\npassword", "has\ttab"],
};

// mulberry32 so a seed replays
function makeRng(seed: number): { next: () => number; int: (n: number) => number } {
  let state = seed >>> 0;
  const next = () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(n: number) {
      if (n <= 1) return 0;
      return Math.floor(next() * n);
    },
  };
}

type Rng = ReturnType<typeof makeRng>;

export function collectSlots(operation: Operation): InputSlot[] {
  const grouped = new Map<string, InputSlot[]>();
  const add = (target: string, kind: string, schema?: Schema) => {
    const slot: InputSlot = schema ? { target, kind, schema } : { target, kind };
    const list = grouped.get(target);
    if (!list) {
      grouped.set(target, [slot]);
      return;
    }
    if (list.some((item) => item.kind === kind)) return;
    list.push(slot);
  };

  for (const param of operation.parameters) {
    const required = param.in === "path" || param.required === true;
    walkSchema(param.schema, `${param.in} ${param.name}`, required, add, 0);
  }
  if (operation.body) {
    walkSchema(operation.body.schema, "body", operation.body.required, add, 0);
  }

  const slots: InputSlot[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => rank(a.kind) - rank(b.kind));
    slots.push(...list);
  }
  return slots;
}

export function buildCases(
  operation: Operation,
  options: { seed?: number; maxCases: number },
): { cases: FuzzCase[]; total: number } {
  const slots = collectSlots(operation);
  const rng = makeRng(mixSeed(options.seed ?? 0, operation));
  const all = slots.map((slot) => materialize(slot, rng));
  const total = all.length;
  if (options.maxCases >= total) return { cases: all, total };
  if (options.maxCases <= 0) return { cases: [], total };
  return { cases: pick(all, options.maxCases, rng), total };
}

export function formatCase(fuzz: FuzzCase): string {
  if (fuzz.omit) return `${fuzz.target}: omitted (${fuzz.kind})`;
  return `${fuzz.target}: ${preview(fuzz.value)} (${fuzz.kind})`;
}

function materialize(slot: InputSlot, rng: Rng): FuzzCase {
  if (slot.kind === "missing required") {
    return { target: slot.target, kind: slot.kind, omit: true };
  }
  return { target: slot.target, kind: slot.kind, value: valueFor(slot, rng) };
}

function valueFor(slot: InputSlot, rng: Rng): unknown {
  const schema = slot.schema;
  switch (slot.kind) {
    case "empty string":
      return "";
    case "very long text":
      return longText(schema, rng);
    case "negative number":
      return negativeNumber(schema, rng);
    case "overflow number":
      return overflowNumber(schema, rng);
    case "wrong type":
      return wrongType(schema, rng);
    case "extra property":
      return extraProperty(schema, rng);
    case "invalid enum":
      return invalidEnum(schema?.enum ?? [], rng);
    case "bad format":
      return badFormat(schema, rng);
    default:
      return null;
  }
}

function longText(schema: Schema | undefined, rng: Rng): string {
  let len = LONG_TEXT;
  if (schema && typeof schema.maxLength === "number" && schema.maxLength >= 0 && schema.maxLength < 65536) {
    len = schema.maxLength + 1;
  }
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  const ch = alphabet[rng.int(alphabet.length)] ?? "a";
  return ch.repeat(len);
}

function negativeNumber(schema: Schema | undefined, rng: Rng): number {
  const integer = !schema || isIntegerSchema(schema);
  const step = integer ? 1 : 0.5;
  if (schema) {
    const bound = lowerBound(schema);
    if (bound !== undefined) {
      const below = bound - step;
      if (below < 0) return below;
    }
  }
  const choices = integer ? [-1, -128, -2147483649] : [-0.5, -1, -1e6];
  return choices[rng.int(choices.length)] ?? -1;
}

function overflowNumber(schema: Schema | undefined, rng: Rng): number {
  const integer = !schema || isIntegerSchema(schema);
  const step = integer ? 1 : 0.5;
  if (schema) {
    const bound = upperBound(schema);
    if (bound !== undefined) return bound + step;
    if (schema.format === "int32") return 2147483648;
    if (schema.format === "int64") return 1e19;
  }
  const choices = integer ? [2147483648, 9007199254740991] : [1e20, 1e308];
  return choices[rng.int(choices.length)] ?? 2147483648;
}

function wrongType(schema: Schema | undefined, rng: Rng): unknown {
  const banned = bannedTypes(schema);
  const options: unknown[] = [];
  if (!banned.has("string")) options.push("nope");
  if (!banned.has("number") && !banned.has("integer")) options.push(7);
  if (banned.has("integer") && !banned.has("number")) options.push(1.5);
  if (!banned.has("boolean")) options.push(false);
  if (!banned.has("array")) options.push(["nope"]);
  if (!banned.has("object")) options.push({ bad: true });
  if (!banned.has("null")) options.push(null);
  if (options.length === 0) options.push("nope");
  return options[rng.int(options.length)];
}

function extraProperty(schema: Schema | undefined, rng: Rng): Record<string, unknown> {
  const taken = new Set(Object.keys(schema?.properties ?? {}));
  const names = ["extra", "unknown", "other"];
  let name = names[rng.int(names.length)] ?? "extra";
  while (taken.has(name)) name = `${name}_`;
  const values: unknown[] = ["x", 1, false];
  return { [name]: values[rng.int(values.length)] };
}

function invalidEnum(values: unknown[], rng: Rng): unknown {
  const strings = values.length > 0 && values.every((value) => typeof value === "string");
  const numbers = values.length > 0 && values.every((value) => typeof value === "number");
  if (strings) {
    const options = ["nope", "invalid", "none", "other", "__nope__"];
    const start = rng.int(options.length);
    for (let i = 0; i < options.length; i++) {
      const pick = options[(start + i) % options.length];
      if (pick !== undefined && !values.includes(pick)) return pick;
    }
    return `nope-${rng.int(10000)}`;
  }
  if (numbers) {
    for (let n = 0; n < 8; n++) {
      const pick = -1000 - rng.int(10000);
      if (!values.includes(pick)) return pick;
    }
    return -1e9;
  }
  const odd: unknown[] = [null, false, "nope", 0];
  for (const pick of odd) {
    if (!values.includes(pick)) return pick;
  }
  return { not: "enum" };
}

function badFormat(schema: Schema | undefined, rng: Rng): string {
  const format = schema?.format ?? "";
  const options = BAD_FORMAT[format] ?? [`not-a-${format || "value"}`, "@@@"];
  return options[rng.int(options.length)] ?? options[0] ?? "@@@";
}

function bannedTypes(schema: Schema | undefined, into = new Set<string>()): Set<string> {
  if (!schema) return into;
  for (const type of typeNames(schema.type)) into.add(type);
  if (schema.nullable === true) into.add("null");
  if (schema.properties) into.add("object");
  if (schema.items) into.add("array");
  const values = schema.enum ?? [];
  if (values.some((value) => typeof value === "string")) into.add("string");
  if (values.some((value) => typeof value === "number" && Number.isInteger(value))) into.add("integer");
  if (values.some((value) => typeof value === "number" && !Number.isInteger(value))) into.add("number");
  for (const part of [...(schema.allOf ?? []), ...(schema.oneOf ?? []), ...(schema.anyOf ?? [])]) {
    bannedTypes(part, into);
  }
  return into;
}

function lowerBound(schema: Schema): number | undefined {
  if (typeof schema.exclusiveMinimum === "number") return schema.exclusiveMinimum;
  if (typeof schema.minimum === "number") return schema.minimum;
  return undefined;
}

function upperBound(schema: Schema): number | undefined {
  if (typeof schema.exclusiveMaximum === "number") return schema.exclusiveMaximum;
  if (typeof schema.maximum === "number") return schema.maximum;
  return undefined;
}

function isIntegerSchema(schema: Schema): boolean {
  const types = typeNames(schema.type);
  if (types.includes("number") && !types.includes("integer")) return false;
  if (types.includes("integer")) return true;
  if (schema.format === "int32" || schema.format === "int64") return true;
  const values = schema.enum ?? [];
  return values.length > 0 && values.every((value) => typeof value === "number" && Number.isInteger(value));
}

function walkSchema(
  schema: Schema | undefined,
  target: string,
  required: boolean,
  add: (target: string, kind: string, schema?: Schema) => void,
  depth: number,
): void {
  if (required) add(target, "missing required", schema);
  if (!schema || depth > MAX_DEPTH) {
    add(target, "wrong type", schema);
    return;
  }
  if (schema.$ref) {
    add(target, "wrong type", schema);
    return;
  }

  const flat = mergeAllOf(schema);
  const variants = [...(flat.oneOf ?? []), ...(flat.anyOf ?? [])];
  const types = typeNames(flat.type);
  const fromEnum = enumKinds(flat.enum);
  const hasProperties = !!flat.properties && Object.keys(flat.properties).length > 0;
  const bare =
    types.length === 0 && !hasProperties && flat.items === undefined && !flat.enum && !flat.format;

  if (variants.length > 0 && bare) {
    add(target, "wrong type", flat);
    for (const variant of variants) walkSchema(variant, target, false, add, depth + 1);
    return;
  }

  const stringLike =
    types.includes("string") ||
    (types.length === 0 && !hasProperties && flat.items === undefined && (fromEnum.strings || !!flat.format));
  const numberLike =
    types.includes("number") || types.includes("integer") || (types.length === 0 && fromEnum.numbers);
  const boolLike = types.includes("boolean");
  const arrayLike = types.includes("array") || flat.items !== undefined;
  const objectLike = types.includes("object") || hasProperties;

  if (stringLike) {
    add(target, "empty string", flat);
    add(target, "very long text", flat);
    add(target, "wrong type", flat);
    if (flat.format) add(target, "bad format", flat);
  }
  if (numberLike) {
    add(target, "negative number", flat);
    add(target, "overflow number", flat);
    add(target, "wrong type", flat);
  }
  if (boolLike) add(target, "wrong type", flat);
  if (arrayLike) {
    add(target, "wrong type", flat);
    if (flat.items && !Array.isArray(flat.items)) {
      walkSchema(flat.items, `${target}[]`, false, add, depth + 1);
    }
  }
  if (objectLike) {
    add(target, "wrong type", flat);
    add(target, "extra property", flat);
    const requiredNames = new Set(flat.required ?? []);
    for (const [name, prop] of Object.entries(flat.properties ?? {})) {
      walkSchema(prop, `${target}.${name}`, requiredNames.has(name), add, depth + 1);
    }
  }
  if (!stringLike && !numberLike && !boolLike && !arrayLike && !objectLike) {
    add(target, "wrong type", flat);
  }
  if (flat.enum && flat.enum.length > 0) add(target, "invalid enum", flat);
  if (variants.length > 0 && !bare) {
    for (const variant of variants) walkSchema(variant, target, false, add, depth + 1);
  }
}

function mergeAllOf(schema: Schema): Schema {
  if (!schema.allOf?.length) return schema;

  const properties: Record<string, Schema> = { ...(schema.properties ?? {}) };
  const required = new Set(schema.required ?? []);
  let type = schema.type;
  let format = schema.format;
  let enumValues = schema.enum;
  let items = schema.items;
  const oneOf = [...(schema.oneOf ?? [])];
  const anyOf = [...(schema.anyOf ?? [])];

  for (const part of schema.allOf) {
    if (!part || typeof part !== "object") continue;
    const piece = mergeAllOf(part);
    if (type === undefined && piece.type !== undefined) type = piece.type;
    if (!format && piece.format) format = piece.format;
    if (!enumValues && piece.enum) enumValues = piece.enum;
    if (!items && piece.items) items = piece.items;
    if (piece.properties) Object.assign(properties, piece.properties);
    for (const name of piece.required ?? []) required.add(name);
    if (piece.oneOf) oneOf.push(...piece.oneOf);
    if (piece.anyOf) anyOf.push(...piece.anyOf);
  }

  const merged: Schema = {};
  if (type !== undefined) merged.type = type;
  if (format) merged.format = format;
  if (enumValues) merged.enum = enumValues;
  if (items) merged.items = items;
  if (Object.keys(properties).length > 0) merged.properties = properties;
  if (required.size > 0) merged.required = [...required];
  if (oneOf.length > 0) merged.oneOf = oneOf;
  if (anyOf.length > 0) merged.anyOf = anyOf;
  return merged;
}

function typeNames(type: Schema["type"]): string[] {
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((item): item is string => typeof item === "string");
  return [];
}

function enumKinds(values: unknown[] | undefined): { strings: boolean; numbers: boolean } {
  if (!values || values.length === 0) return { strings: false, numbers: false };
  return {
    strings: values.every((value) => typeof value === "string"),
    numbers: values.every((value) => typeof value === "number"),
  };
}

function rank(kind: string): number {
  const index = KIND_ORDER.indexOf(kind);
  return index === -1 ? KIND_ORDER.length : index;
}

function mixSeed(seed: number, operation: Operation): number {
  let hash = (seed >>> 0) ^ 0x811c9dc5;
  const text = `${operation.method}\n${operation.path}\n${operation.operationId ?? ""}`;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function pick<T>(items: T[], max: number, rng: Rng): T[] {
  const index = items.map((_, i) => i);
  for (let i = index.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const swap = index[i];
    index[i] = index[j] ?? i;
    index[j] = swap ?? j;
  }
  return index
    .slice(0, max)
    .sort((a, b) => a - b)
    .map((i) => items[i] as T);
}

function preview(value: unknown): string {
  if (typeof value === "string") {
    if (value.length > 24) {
      return `${JSON.stringify(value.slice(0, 12))}... (${value.length} chars)`;
    }
    return JSON.stringify(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  const text = JSON.stringify(value);
  return text === undefined ? "null" : text;
}
