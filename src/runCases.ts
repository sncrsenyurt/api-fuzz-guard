import type { APIRequestContext } from "playwright";
import { buildCases, formatCase, type FuzzCase } from "./buildCases.js";
import { classifyStatus, isFinding, type Outcome } from "./classify.js";
import type { Header } from "./commandLine.js";
import { exercisedConstraints } from "./coverage.js";
import { toCurl } from "./curl.js";
import type { Operation } from "./operations.js";
import { prepareRequest } from "./prepareRequest.js";
import {
  formatCoverage,
  formatFindingsTable,
  formatNoFindings,
  type OperationNote,
  type ReportedCase,
} from "./report.js";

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

export interface RunReport {
  text: string;
  findings: number;
  counts: Record<Outcome, number>;
  cases: ReportedCase[];
  operations: OperationNote[];
}

export async function runCases(
  context: APIRequestContext,
  operations: Operation[],
  info: RunInfo,
): Promise<RunReport> {
  const lines = heading(info);
  lines.push("");
  const counts: Record<Outcome, number> = {
    crash: 0,
    "accepted-invalid": 0,
    rejected: 0,
    transport: 0,
    other: 0,
  };

  const cases: ReportedCase[] = [];

  if (operations.length === 0) {
    lines.push("no operations");
    return { text: `${lines.join("\n")}\n`, findings: 0, counts, cases, operations: [] };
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
      const outcome = classifyStatus(result.status);
      counts[outcome] += 1;
      const curl = isFinding(outcome)
        ? toCurl(info.baseUrl, prepareRequest(operation, fuzz, info.headers))
        : undefined;
      cases.push({
        method: operation.method.toUpperCase(),
        path: operation.path,
        target: fuzz.target,
        kind: fuzz.kind,
        status: result.status,
        ms: result.ms,
        outcome,
        excerpt: result.excerpt,
        ...(operation.operationId ? { operationId: operation.operationId } : {}),
        ...(curl ? { curl } : {}),
      });
      lines.push(`  ${formatResult(result)}`);
    }
  }

  const summaries = summarize(operations, cases);
  lines.push("");
  lines.push(formatFindingsTable(cases));
  lines.push("");
  lines.push(formatCoverage(summaries));
  lines.push("");
  lines.push(formatNoFindings(summaries, cases));
  lines.push("");
  lines.push(`crash: ${counts.crash}`);
  lines.push(`accepted-invalid: ${counts["accepted-invalid"]}`);
  lines.push(`rejected: ${counts.rejected}`);
  lines.push(`transport: ${counts.transport}`);
  if (counts.other > 0) lines.push(`other: ${counts.other}`);

  return {
    text: `${lines.join("\n")}\n`,
    findings: counts.crash + counts["accepted-invalid"],
    counts,
    cases,
    operations: summaries,
  };
}

function summarize(operations: Operation[], cases: ReportedCase[]): OperationNote[] {
  const notes: OperationNote[] = [];
  for (const operation of operations) {
    const method = operation.method.toUpperCase();
    const mine = cases.filter(
      (item) =>
        item.method === method &&
        item.path === operation.path &&
        (item.operationId ?? "") === (operation.operationId ?? ""),
    );
    notes.push({
      method,
      path: operation.path,
      ...(operation.operationId ? { operationId: operation.operationId } : {}),
      constraints: exercisedConstraints(operation, mine),
    });
  }
  return notes;
}

export function formatResult(result: CaseResult): string {
  const outcome = classifyStatus(result.status);
  const tail = result.excerpt ? `  ${result.excerpt}` : "";
  return `${formatCase(result.fuzz)}  ${result.status}  ${result.ms}ms  ${outcome}${tail}`;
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
