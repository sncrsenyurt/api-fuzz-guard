export type HttpMethod =
  | "get"
  | "put"
  | "post"
  | "delete"
  | "options"
  | "head"
  | "patch"
  | "trace";

export type ParamLocation = "path" | "query" | "header" | "cookie";

export interface Schema {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  additionalProperties?: boolean | Schema;
  allOf?: Schema[];
  oneOf?: Schema[];
  anyOf?: Schema[];
  nullable?: boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: boolean | number;
  exclusiveMaximum?: boolean | number;
  minLength?: number;
  maxLength?: number;
  example?: unknown;
  examples?: unknown;
  default?: unknown;
  $ref?: string;
}

export interface Parameter {
  name: string;
  in: ParamLocation;
  required?: boolean;
  schema?: Schema;
  example?: unknown;
}

export interface RequestBody {
  required: boolean;
  contentType: string;
  schema?: Schema;
  example?: unknown;
}

export interface Operation {
  method: HttpMethod;
  path: string;
  operationId?: string;
  parameters: Parameter[];
  body?: RequestBody;
}

const METHODS: readonly HttpMethod[] = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
];

const LOCATIONS = new Set<ParamLocation>(["path", "query", "header", "cookie"]);

export function listOperations(doc: Record<string, unknown>): Operation[] {
  if (!isRecord(doc.paths)) return [];

  const operations: Operation[] = [];
  for (const [path, item] of Object.entries(doc.paths)) {
    if (!isRecord(item)) continue;
    const shared = readParameters(item.parameters);
    for (const method of METHODS) {
      const raw = item[method];
      if (!isRecord(raw)) continue;

      const operation: Operation = {
        method,
        path,
        parameters: mergeParameters(shared, readParameters(raw.parameters)),
      };
      if (typeof raw.operationId === "string" && raw.operationId.length > 0) {
        operation.operationId = raw.operationId;
      }
      const body = readBody(raw.requestBody);
      if (body) operation.body = body;
      operations.push(operation);
    }
  }
  return operations;
}

function mergeParameters(shared: Parameter[], own: Parameter[]): Parameter[] {
  const merged = new Map<string, Parameter>();
  for (const param of [...shared, ...own]) {
    merged.set(`${param.in} ${param.name}`, param);
  }
  return [...merged.values()];
}

function readParameters(value: unknown): Parameter[] {
  if (!Array.isArray(value)) return [];
  const params: Parameter[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.name !== "string" || item.name.length === 0) continue;
    if (typeof item.in !== "string" || !isLocation(item.in)) continue;

    const param: Parameter = { name: item.name, in: item.in };
    if (item.required === true) param.required = true;
    if (isRecord(item.schema)) param.schema = item.schema as Schema;
    const example = item.example !== undefined ? item.example : firstExampleValue(item.examples);
    if (example !== undefined) param.example = example;
    params.push(param);
  }
  return params;
}

function readBody(value: unknown): RequestBody | undefined {
  if (!isRecord(value) || !isRecord(value.content)) return undefined;
  const entries = Object.entries(value.content);
  if (entries.length === 0) return undefined;

  const preferred =
    entries.find(([type]) => type === "application/json") ??
    entries.find(([type]) => type.startsWith("application/json")) ??
    entries[0];
  if (!preferred) return undefined;

  const media = preferred[1];
  const body: RequestBody = {
    required: value.required === true,
    contentType: preferred[0],
  };
  if (isRecord(media)) {
    if (isRecord(media.schema)) body.schema = media.schema as Schema;
    const example = media.example !== undefined ? media.example : firstExampleValue(media.examples);
    if (example !== undefined) body.example = example;
  }
  return body;
}

function firstExampleValue(value: unknown): unknown {
  if (!isRecord(value)) return undefined;
  for (const entry of Object.values(value)) {
    if (isRecord(entry) && "value" in entry) return entry.value;
  }
  return undefined;
}

function isLocation(value: string): value is ParamLocation {
  return LOCATIONS.has(value as ParamLocation);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
