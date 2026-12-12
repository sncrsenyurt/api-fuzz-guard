import type { APIRequestContext } from "playwright";
import { buildCases, formatCase, type FuzzCase } from "./buildCases.js";
import type { Header } from "./commandLine.js";
import type { Operation } from "./operations.js";
import { prepareRequest } from "./prepareRequest.js";

export interface RunInfo {
  spec: string;
  baseUrl: string;
  timeoutMs: number;
  maxCasesPerOp: number;
  seed?: number;
  headers: Header[];
  only?: string[];
  skip?: string[];
}

export interface CaseResult {
  fuzz: FuzzCase;
  status: number;
  ms: number;
  excerpt: string;
}

const EXCERPT = 100;

export async function runCases(
  context: APIRequestContext,
  operations: Operation[],
  info: RunInfo,
): Promise<string> {
  const lines = heading(info);
  lines.push("");

  if (operations.length === 0) {
    lines.push("no operations");
    return `${lines.join("\n")}\n`;
  }

  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index];
    if (!operation) continue;
    if (index > 0) lines.push("");
    const id = operation.operationId ? `  ${operation.operationId}` : "";
    lines.push(`${operation.method.toUpperCase()} ${operation.path}${id}`);

    const built = buildCases(operation, {
      seed: info.seed ?? 0,
      maxCases: info.maxCasesPerOp,
    });
    if (built.total === 0) {
      lines.push("  nothing to fuzz");
      continue;
    }
    if (built.cases.length < built.total) {
      lines.push(`  ${built.cases.length} of ${built.total} cases`);
    }
    for (const fuzz of built.cases) {
      const result = await sendCase(context, operation, fuzz, info);
      lines.push(`  ${formatResult(result)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export function formatResult(result: CaseResult): string {
  const tail = result.excerpt ? `  ${result.excerpt}` : "";
  return `${formatCase(result.fuzz)}  ${result.status}  ${result.ms}ms${tail}`;
}

async function sendCase(
  context: APIRequestContext,
  operation: Operation,
  fuzz: FuzzCase,
  info: RunInfo,
): Promise<CaseResult> {
  const prepared = prepareRequest(operation, fuzz, info.headers);
  const started = performance.now();
  try {
    const response = await context.fetch(prepared.path, {
      method: prepared.method,
      headers: prepared.headers,
      params: prepared.query,
      timeout: info.timeoutMs,
      failOnStatusCode: false,
      ...(prepared.body !== undefined ? { data: prepared.body } : {}),
    });
    const text = await response.text();
    return {
      fuzz,
      status: response.status(),
      ms: elapsed(started),
      excerpt: clip(text),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { fuzz, status: 0, ms: elapsed(started), excerpt: clip(message) };
  }
}

function heading(info: RunInfo): string[] {
  const lines = [
    `spec: ${info.spec}`,
    `base url: ${info.baseUrl}`,
    `timeout: ${info.timeoutMs}`,
    `max cases per op: ${info.maxCasesPerOp}`,
  ];
  if (info.seed !== undefined) lines.push(`seed: ${info.seed}`);
  if (info.only && info.only.length > 0) lines.push(`only: ${info.only.join(", ")}`);
  if (info.skip && info.skip.length > 0) lines.push(`skip: ${info.skip.join(", ")}`);
  for (const header of info.headers) lines.push(`header ${header.name}: ${header.value}`);
  return lines;
}

function elapsed(started: number): number {
  return Math.max(0, Math.round(performance.now() - started));
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= EXCERPT) return flat;
  return `${flat.slice(0, EXCERPT - 3)}...`;
}
