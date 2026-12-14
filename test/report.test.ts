import { describe, expect, it } from "vitest";
import type { Outcome } from "../src/classify.js";
import {
  escapeHtml,
  formatCoverage,
  formatFindingsTable,
  formatNoFindings,
  renderHtml,
  renderJson,
  type ReportedCase,
} from "../src/report.js";

const counts: Record<Outcome, number> = {
  crash: 1,
  "accepted-invalid": 1,
  rejected: 1,
  transport: 0,
  other: 0,
};

const nasty = `</h2><script>alert("x")</script><img src=x onerror=alert(1)>&`;

function row(partial: Partial<ReportedCase> & Pick<ReportedCase, "outcome" | "target" | "kind">): ReportedCase {
  return {
    method: partial.method ?? "GET",
    path: partial.path ?? "/a",
    target: partial.target,
    kind: partial.kind,
    status: partial.status ?? 200,
    ms: partial.ms ?? 1,
    outcome: partial.outcome,
    excerpt: partial.excerpt ?? "",
    ...(partial.operationId ? { operationId: partial.operationId } : {}),
    ...(partial.curl ? { curl: partial.curl } : {}),
  };
}

describe("formatFindingsTable", () => {
  it("groups findings by operation and leaves rejections out", () => {
    const text = formatFindingsTable([
      row({
        method: "GET",
        path: "/a",
        operationId: "one",
        target: "query q",
        kind: "empty string",
        status: 200,
        ms: 3,
        outcome: "accepted-invalid",
      }),
      row({
        method: "GET",
        path: "/a",
        operationId: "one",
        target: "query q",
        kind: "wrong type",
        status: 400,
        ms: 2,
        outcome: "rejected",
      }),
      row({
        method: "POST",
        path: "/b",
        operationId: "two",
        target: "body",
        kind: "empty string",
        status: 500,
        ms: 8,
        outcome: "crash",
      }),
    ]);
    const lines = text.split("\n");
    expect(lines[0]).toBe("findings");
    expect(lines[1]).toBe("GET /a  one");
    expect(lines[2]).toContain("target");
    expect(lines[3]).toContain("query q");
    expect(lines[3]).toContain("empty string");
    expect(lines[3]).toContain("accepted-invalid");
    expect(lines[4]).toBe("POST /b  two");
    expect(lines[6]).toContain("crash");
    expect(text).not.toContain("wrong type");
  });

  it("prints a curl under a finding and lists quiet operations", () => {
    const text = formatFindingsTable([
      row({
        target: "body",
        kind: "empty string",
        status: 500,
        outcome: "crash",
        curl: "curl -sS -X POST 'http://h/a'",
      }),
    ]);
    expect(text).toContain("    curl -sS -X POST 'http://h/a'");

    const notes = [
      { method: "GET", path: "/a", operationId: "one", constraints: ["required", "type"] },
      { method: "GET", path: "/health", constraints: [] },
    ];
    const cases = [
      row({ method: "GET", path: "/a", operationId: "one", target: "path id", kind: "missing required", outcome: "crash" }),
    ];
    expect(formatCoverage(notes)).toBe("coverage\nGET /a  one\n  required, type\nGET /health\n  none");
    expect(formatNoFindings(notes, cases)).toBe("no findings\nGET /health");
  });

  it("says none when there are no findings", () => {
    expect(
      formatFindingsTable([
        row({ target: "body", kind: "empty string", status: 400, outcome: "rejected" }),
      ]),
    ).toBe("findings\nnone");
  });
});

describe("renderJson", () => {
  it("keeps every case, grouped, and round-trips hostile text", () => {
    const raw = renderJson({
      spec: nasty,
      baseUrl: "http://127.0.0.1:9",
      timeoutMs: 1000,
      maxCasesPerOp: 5,
      seed: 2,
      findings: 1,
      counts,
      cases: [
        row({
          method: "GET",
          path: nasty,
          operationId: nasty,
          target: nasty,
          kind: "empty string",
          status: 200,
          outcome: "accepted-invalid",
          excerpt: nasty,
        }),
        row({
          method: "GET",
          path: nasty,
          operationId: nasty,
          target: "query q",
          kind: "wrong type",
          status: 400,
          outcome: "rejected",
          excerpt: "no",
        }),
      ],
    });
    const parsed = JSON.parse(raw) as {
      spec: string;
      seed: number;
      findings: number;
      operations: { operationId: string; path: string; cases: { excerpt: string; outcome: string }[] }[];
    };
    expect(parsed.spec).toBe(nasty);
    expect(parsed.seed).toBe(2);
    expect(parsed.findings).toBe(1);
    expect(parsed.operations).toHaveLength(1);
    expect(parsed.operations[0]?.cases).toHaveLength(2);
    expect(parsed.operations[0]?.cases[0]?.excerpt).toBe(nasty);
    expect(parsed.operations[0]?.path).toBe(nasty);
  });
});

describe("renderHtml", () => {
  it("escapes hostile spec text and stays self-contained", () => {
    const html = renderHtml({
      spec: nasty,
      baseUrl: `http://evil.test/?q=${nasty}`,
      timeoutMs: 1000,
      maxCasesPerOp: 5,
      findings: 1,
      counts,
      cases: [
        row({
          method: "GET",
          path: nasty,
          operationId: nasty,
          target: nasty,
          kind: nasty,
          status: 500,
          outcome: "crash",
          excerpt: nasty,
          curl: `curl -sS -X GET '${nasty}'`,
        }),
      ],
    });

    expect(html).toContain("<style>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;/h2&gt;");
    expect(html).toContain("&quot;");
    expect(html).toContain("&amp;");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("</h2><script");
    expect(html).not.toMatch(/<(script|img|link|iframe|object|embed)\b/i);
    expect(html).not.toMatch(/url\s*\(/i);
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
  });

  it("escapes ampersands once", () => {
    expect(escapeHtml(`a&b <c> "d" 'e'`)).toBe("a&amp;b &lt;c&gt; &quot;d&quot; &#39;e&#39;");
  });
});
