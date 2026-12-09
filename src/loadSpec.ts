import { readFile } from "node:fs/promises";
import { parse as parseYaml } from "yaml";

export async function loadSpec(source: string): Promise<Record<string, unknown>> {
  const text = stripBom(await readSource(source));
  const parsed = parseSpec(text, source);
  if (!isRecord(parsed)) throw new Error("spec is not a document");

  const version = parsed.openapi;
  if (typeof version !== "string" || !version.startsWith("3.")) {
    throw new Error("expected an OpenAPI 3 document");
  }

  const resolved = resolveRefs(parsed, parsed, []);
  if (!isRecord(resolved)) throw new Error("spec is not a document");
  return resolved;
}

async function readSource(source: string): Promise<string> {
  if (/^https?:\/\//i.test(source)) {
    let response: Response;
    try {
      response = await fetch(source);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`failed to fetch spec: ${detail}`);
    }
    if (!response.ok) throw new Error(`failed to fetch spec: ${response.status}`);
    return response.text();
  }

  try {
    return await readFile(source, "utf8");
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    if (code === "ENOENT") throw new Error(`spec not found: ${source}`);
    throw new Error(`failed to read spec: ${source}`);
  }
}

function parseSpec(text: string, source: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("spec is empty");

  const preferJson =
    source.endsWith(".json") || trimmed.startsWith("{") || trimmed.startsWith("[");
  if (preferJson) {
    try {
      return JSON.parse(text);
    } catch {
      if (source.endsWith(".json")) throw new Error("spec is not valid json");
    }
  }

  try {
    return parseYaml(text, { schema: "core" });
  } catch {
    throw new Error("spec is not valid yaml");
  }
}

function resolveRefs(node: unknown, root: unknown, stack: string[]): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => resolveRefs(item, root, stack));
  }
  if (!isRecord(node)) return node;

  if (typeof node.$ref === "string") {
    const ref = node.$ref;
    if (!ref.startsWith("#")) {
      throw new Error(`only local $ref is supported: ${ref}`);
    }
    if (stack.includes(ref)) return { $ref: ref };

    const target = readPointer(root, ref.slice(1));
    if (target === undefined) throw new Error(`unresolved $ref: ${ref}`);
    const cloned = isRecord(target) || Array.isArray(target) ? structuredClone(target) : target;
    return resolveRefs(cloned, root, [...stack, ref]);
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    out[key] = resolveRefs(value, root, stack);
  }
  return out;
}

function readPointer(root: unknown, pointer: string): unknown {
  if (pointer === "" || pointer === "/") return root;
  if (!pointer.startsWith("/")) throw new Error(`bad $ref: #${pointer}`);

  let current: unknown = root;
  for (const raw of pointer.slice(1).split("/")) {
    const token = decodePointer(raw);
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(token)) return undefined;
      const index = Number(token);
      if (index >= current.length) return undefined;
      current = current[index];
      continue;
    }
    if (!isRecord(current) || !(token in current)) return undefined;
    current = current[token];
  }
  return current;
}

// ~1 before ~0, per JSON pointer
function decodePointer(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
