import type { Operation, Schema } from "./operations.js";

export interface PlannedInput {
  target: string;
  inputs: string[];
}

export interface DryRunInfo {
  spec: string;
  baseUrl: string;
  timeoutMs: number;
  maxCasesPerOp: number;
  seed?: number;
  headers: { name: string; value: string }[];
}

const INPUT_ORDER = [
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

export function planOperation(operation: Operation): PlannedInput[] {
  const grouped = new Map<string, string[]>();
  const add = (target: string, input: string) => {
    const list = grouped.get(target);
    if (!list) {
      grouped.set(target, [input]);
      return;
    }
    if (!list.includes(input)) list.push(input);
  };

  for (const param of operation.parameters) {
    const required = param.in === "path" || param.required === true;
    walkSchema(param.schema, `${param.in} ${param.name}`, required, add, 0);
  }
  if (operation.body) {
    walkSchema(operation.body.schema, "body", operation.body.required, add, 0);
  }

  const planned: PlannedInput[] = [];
  for (const [target, inputs] of grouped) {
    planned.push({
      target,
      inputs: [...inputs].sort((a, b) => rank(a) - rank(b)),
    });
  }
  return planned;
}

export function formatDryRun(operations: Operation[], info: DryRunInfo): string {
  const lines = [
    `spec: ${info.spec}`,
    `base url: ${info.baseUrl}`,
    `timeout: ${info.timeoutMs}`,
    `max cases per op: ${info.maxCasesPerOp}`,
  ];
  if (info.seed !== undefined) lines.push(`seed: ${info.seed}`);
  for (const header of info.headers) {
    lines.push(`header ${header.name}: ${header.value}`);
  }
  lines.push("");

  if (operations.length === 0) {
    lines.push("no operations");
    return `${lines.join("\n")}\n`;
  }

  operations.forEach((operation, index) => {
    if (index > 0) lines.push("");
    const id = operation.operationId ? `  ${operation.operationId}` : "";
    lines.push(`${operation.method.toUpperCase()} ${operation.path}${id}`);
    const planned = planOperation(operation);
    if (planned.length === 0) {
      lines.push("  nothing to fuzz");
      return;
    }
    for (const item of planned) {
      lines.push(`  ${item.target}: ${item.inputs.join(", ")}`);
    }
  });

  return `${lines.join("\n")}\n`;
}

function walkSchema(
  schema: Schema | undefined,
  target: string,
  required: boolean,
  add: (target: string, input: string) => void,
  depth: number,
): void {
  if (required) add(target, "missing required");
  if (!schema || depth > MAX_DEPTH) {
    add(target, "wrong type");
    return;
  }
  if (schema.$ref) {
    add(target, "wrong type");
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
    for (const variant of variants) walkSchema(variant, target, false, add, depth + 1);
    return;
  }

  const stringLike =
    types.includes("string") ||
    (types.length === 0 && !hasProperties && flat.items === undefined && (fromEnum.strings || !!flat.format));
  const numberLike =
    types.includes("number") ||
    types.includes("integer") ||
    (types.length === 0 && fromEnum.numbers);
  const boolLike = types.includes("boolean");
  const arrayLike = types.includes("array") || flat.items !== undefined;
  const objectLike = types.includes("object") || hasProperties;

  if (stringLike) {
    add(target, "empty string");
    add(target, "very long text");
    add(target, "wrong type");
    if (flat.format) add(target, "bad format");
  }
  if (numberLike) {
    add(target, "negative number");
    add(target, "overflow number");
    add(target, "wrong type");
  }
  if (boolLike) add(target, "wrong type");
  if (arrayLike) {
    add(target, "wrong type");
    if (flat.items && !Array.isArray(flat.items)) {
      walkSchema(flat.items, `${target}[]`, false, add, depth + 1);
    }
  }
  if (objectLike) {
    add(target, "wrong type");
    add(target, "extra property");
    const requiredNames = new Set(flat.required ?? []);
    for (const [name, prop] of Object.entries(flat.properties ?? {})) {
      walkSchema(prop, `${target}.${name}`, requiredNames.has(name), add, depth + 1);
    }
  }
  if (!stringLike && !numberLike && !boolLike && !arrayLike && !objectLike) {
    add(target, "wrong type");
  }
  if (flat.enum && flat.enum.length > 0) add(target, "invalid enum");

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
  if (Array.isArray(type)) return type.filter((item) => typeof item === "string");
  return [];
}

function enumKinds(values: unknown[] | undefined): { strings: boolean; numbers: boolean } {
  if (!values || values.length === 0) return { strings: false, numbers: false };
  return {
    strings: values.every((value) => typeof value === "string"),
    numbers: values.every((value) => typeof value === "number"),
  };
}

function rank(input: string): number {
  const index = INPUT_ORDER.indexOf(input);
  return index === -1 ? INPUT_ORDER.length : index;
}
