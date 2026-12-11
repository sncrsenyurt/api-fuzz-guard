import type { Header } from "./commandLine.js";
import type { FuzzCase } from "./buildCases.js";
import type { Operation, Schema } from "./operations.js";

export interface PreparedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body?: string;
}

export function baselineValue(schema: Schema | undefined, depth = 0): unknown {
  if (!schema || depth > 6) return "sample";
  const example = exampleOf(schema);
  if (example !== undefined) return clone(example);
  if (schema.default !== undefined) return clone(schema.default);

  const flat = flatten(schema);
  if (flat.enum && flat.enum.length > 0) return clone(flat.enum[0]);
  if (!flat.type && !flat.properties && flat.oneOf && flat.oneOf.length > 0) {
    return baselineValue(flat.oneOf[0], depth + 1);
  }
  if (!flat.type && !flat.properties && flat.anyOf && flat.anyOf.length > 0) {
    return baselineValue(flat.anyOf[0], depth + 1);
  }
  return valueForType(flat, depth);
}

export function prepareRequest(operation: Operation, fuzz: FuzzCase, cliHeaders: Header[]): PreparedRequest {
  const pathParams: Record<string, string> = {};
  const query: Record<string, string> = {};
  const headers: Record<string, string> = {};
  const cookies: Record<string, string> = {};

  for (const header of cliHeaders) {
    if (header.name.toLowerCase() === "cookie") continue;
    headers[header.name] = header.value;
  }

  for (const param of operation.parameters) {
    const value = param.example !== undefined ? clone(param.example) : baselineValue(param.schema);
    const text = asText(value);
    if (param.in === "path") pathParams[param.name] = text;
    else if (param.in === "query") query[param.name] = text;
    else if (param.in === "header") headers[param.name] = cleanHeader(text);
    else cookies[param.name] = text;
  }

  let bodyValue = operation.body
    ? operation.body.example !== undefined
      ? clone(operation.body.example)
      : baselineValue(operation.body.schema)
    : undefined;
  let sendBody = operation.body !== undefined;

  const where = splitTarget(fuzz.target);
  if (where.location === "body") {
    if (!sendBody) sendBody = true;
    if (where.name === "") {
      if (fuzz.omit) {
        sendBody = false;
        bodyValue = undefined;
      } else if (fuzz.kind === "extra property") {
        bodyValue = mergeExtra(bodyValue, fuzz.value);
      } else {
        bodyValue = fuzz.value;
      }
    } else if (fuzz.omit) {
      bodyValue = omitAt(bodyValue, where.name);
    } else if (fuzz.kind === "extra property") {
      bodyValue = mergeAt(bodyValue, where.name, fuzz.value);
    } else {
      bodyValue = setAt(bodyValue, where.name, fuzz.value);
    }
  } else {
    const key = paramKey(where.name);
    const bag = where.location === "path" ? pathParams : where.location === "query" ? query : where.location === "header" ? headers : cookies;
    if (fuzz.omit) delete bag[key];
    else if (where.location === "header") bag[key] = cleanHeader(asText(fuzz.value));
    else bag[key] = asText(fuzz.value);
  }

  const cliCookie = cliHeaders.find((header) => header.name.toLowerCase() === "cookie");
  const cookieText = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value.replace(/[\r\n;]/g, "")}`)
    .join("; ");
  const cookieHeader = [cliCookie?.value, cookieText].filter((part) => part).join("; ");
  if (cookieHeader) headers.Cookie = cookieHeader;

  const prepared: PreparedRequest = {
    method: operation.method.toUpperCase(),
    path: fillPath(operation.path, pathParams),
    query,
    headers,
  };
  if (sendBody && bodyValue !== undefined) {
    prepared.body = encodeBody(bodyValue, operation.body?.contentType ?? "application/json");
    const contentType = operation.body?.contentType ?? "application/json";
    if (!headerNames(headers).includes("content-type")) headers["content-type"] = contentType;
  }
  return prepared;
}

function exampleOf(schema: Schema): unknown {
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (isRecord(schema.examples)) {
    for (const entry of Object.values(schema.examples)) {
      if (isRecord(entry) && "value" in entry) return entry.value;
    }
  }
  return undefined;
}

function valueForType(schema: Schema, depth: number): unknown {
  const types = typeNames(schema.type).filter((type) => type !== "null");
  const type = types[0];
  if (type === "object" || schema.properties) {
    const obj: Record<string, unknown> = {};
    for (const [name, prop] of Object.entries(schema.properties ?? {})) {
      obj[name] = baselineValue(prop, depth + 1);
    }
    return obj;
  }
  if (type === "array" || schema.items) {
    return schema.items ? [baselineValue(schema.items, depth + 1)] : [];
  }
  if (type === "integer") return sampleInteger(schema);
  if (type === "number") return sampleNumber(schema);
  if (type === "boolean") return true;
  if (type === "null" || (typeNames(schema.type).length === 1 && typeNames(schema.type)[0] === "null")) return null;
  return sampleString(schema);
}

function sampleInteger(schema: Schema): number {
  if (typeof schema.exclusiveMinimum === "number") return Math.floor(schema.exclusiveMinimum) + 1;
  if (typeof schema.minimum === "number") {
    return schema.exclusiveMinimum === true ? Math.floor(schema.minimum) + 1 : Math.ceil(schema.minimum);
  }
  if (typeof schema.maximum === "number" && schema.maximum < 1) return Math.floor(schema.maximum);
  return 1;
}

function sampleNumber(schema: Schema): number {
  if (typeof schema.exclusiveMinimum === "number") return schema.exclusiveMinimum + 0.5;
  if (typeof schema.minimum === "number") {
    return schema.exclusiveMinimum === true ? schema.minimum + 0.5 : schema.minimum;
  }
  return 1.5;
}

function sampleString(schema: Schema): string {
  let value = "sample";
  if (schema.format === "email" || schema.format === "idn-email") value = "user@example.com";
  else if (schema.format === "uuid") value = "00000000-0000-4000-8000-000000000000";
  else if (schema.format === "date") value = "2020-01-02";
  else if (schema.format === "date-time") value = "2020-01-02T03:04:05Z";
  else if (schema.format === "uri" || schema.format === "uri-reference" || schema.format === "url") {
    value = "https://example.com/a";
  } else if (schema.format === "ipv4") value = "127.0.0.1";
  else if (schema.format === "ipv6") value = "::1";
  else if (schema.format === "hostname") value = "example.com";
  else if (schema.format === "byte") value = "YQ==";

  if (typeof schema.minLength === "number" && value.length < schema.minLength) {
    value = value.padEnd(schema.minLength, "a");
  }
  if (typeof schema.maxLength === "number" && schema.maxLength >= 0 && value.length > schema.maxLength) {
    value = value.slice(0, schema.maxLength);
  }
  return value;
}

function flatten(schema: Schema): Schema {
  if (!schema.allOf?.length) return schema;
  const properties: Record<string, Schema> = { ...(schema.properties ?? {}) };
  let type = schema.type;
  let format = schema.format;
  let enumValues = schema.enum;
  let items = schema.items;
  let minimum = schema.minimum;
  let maximum = schema.maximum;
  const oneOf = [...(schema.oneOf ?? [])];
  const anyOf = [...(schema.anyOf ?? [])];

  for (const part of schema.allOf) {
    if (!part || typeof part !== "object") continue;
    const piece = flatten(part);
    if (type === undefined && piece.type !== undefined) type = piece.type;
    if (!format && piece.format) format = piece.format;
    if (!enumValues && piece.enum) enumValues = piece.enum;
    if (!items && piece.items) items = piece.items;
    if (minimum === undefined && piece.minimum !== undefined) minimum = piece.minimum;
    if (maximum === undefined && piece.maximum !== undefined) maximum = piece.maximum;
    if (piece.properties) Object.assign(properties, piece.properties);
    if (piece.oneOf) oneOf.push(...piece.oneOf);
    if (piece.anyOf) anyOf.push(...piece.anyOf);
  }

  const merged: Schema = {};
  if (type !== undefined) merged.type = type;
  if (format) merged.format = format;
  if (enumValues) merged.enum = enumValues;
  if (items) merged.items = items;
  if (minimum !== undefined) merged.minimum = minimum;
  if (maximum !== undefined) merged.maximum = maximum;
  if (Object.keys(properties).length > 0) merged.properties = properties;
  if (oneOf.length > 0) merged.oneOf = oneOf;
  if (anyOf.length > 0) merged.anyOf = anyOf;
  return merged;
}

function splitTarget(target: string): { location: "path" | "query" | "header" | "cookie" | "body"; name: string } {
  if (target === "body" || target.startsWith("body.")) {
    return { location: "body", name: target === "body" ? "" : target.slice("body.".length) };
  }
  const space = target.indexOf(" ");
  const location = space === -1 ? "" : target.slice(0, space);
  const name = space === -1 ? target : target.slice(space + 1);
  if (location === "path" || location === "query" || location === "header" || location === "cookie") {
    return { location, name };
  }
  return { location: "query", name: target };
}

function paramKey(name: string): string {
  const bracket = name.indexOf("[");
  return bracket === -1 ? name : name.slice(0, bracket);
}

function fillPath(template: string, params: Record<string, string>): string {
  return template.replace(/\{([^}]+)\}/g, (_, name: string) => encodeURIComponent(params[name] ?? ""));
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}

function cleanHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

function encodeBody(value: unknown, contentType: string): string {
  if (contentType.includes("json")) return JSON.stringify(value) ?? "null";
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? "";
}

function headerNames(headers: Record<string, string>): string[] {
  return Object.keys(headers).map((name) => name.toLowerCase());
}

function setAt(body: unknown, pointer: string, value: unknown): unknown {
  const root = isRecord(body) ? clone(body) : {};
  writePointer(root, pointer, value, false);
  return root;
}

function omitAt(body: unknown, pointer: string): unknown {
  const root = isRecord(body) ? clone(body) : {};
  writePointer(root, pointer, undefined, true);
  return root;
}

function mergeAt(body: unknown, pointer: string, extra: unknown): unknown {
  const root = isRecord(body) ? clone(body) : {};
  const current = readPointer(root, pointer);
  writePointer(root, pointer, mergeExtra(current, extra), false);
  return root;
}

function mergeExtra(current: unknown, extra: unknown): unknown {
  if (!isRecord(extra)) return extra;
  const base = isRecord(current) ? current : {};
  return { ...base, ...extra };
}

function writePointer(root: Record<string, unknown>, pointer: string, value: unknown, omit: boolean): void {
  const parts = pointer.split(".").filter((part) => part.length > 0);
  let cursor: Record<string, unknown> = root;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? "";
    const last = i === parts.length - 1;
    const array = part.endsWith("[]");
    const key = array ? part.slice(0, -2) : part;
    if (array) {
      if (!Array.isArray(cursor[key])) cursor[key] = [{}];
      const list = cursor[key] as unknown[];
      if (last) {
        cursor[key] = omit ? [] : [value];
        return;
      }
      if (list.length === 0 || !isRecord(list[0])) list[0] = {};
      cursor = list[0] as Record<string, unknown>;
      continue;
    }
    if (last) {
      if (omit) delete cursor[key];
      else cursor[key] = value;
      return;
    }
    if (!isRecord(cursor[key])) cursor[key] = {};
    cursor = cursor[key] as Record<string, unknown>;
  }
}

function readPointer(root: Record<string, unknown>, pointer: string): unknown {
  const parts = pointer.split(".").filter((part) => part.length > 0);
  let cursor: unknown = root;
  for (const part of parts) {
    const array = part.endsWith("[]");
    const key = array ? part.slice(0, -2) : part;
    if (!isRecord(cursor)) return undefined;
    cursor = cursor[key];
    if (array) {
      cursor = Array.isArray(cursor) ? cursor[0] : undefined;
    }
  }
  return cursor;
}

function typeNames(type: Schema["type"]): string[] {
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((item): item is string => typeof item === "string");
  return [];
}

function clone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  return structuredClone(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
