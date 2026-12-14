import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCases, formatCase } from "../src/buildCases.js";
import { loadSpec } from "../src/loadSpec.js";
import { main } from "../src/main.js";
import { listOperations } from "../src/operations.js";

const notes = fileURLToPath(new URL("./specs/notes.yaml", import.meta.url));

describe("live run", () => {
  let url = "";
  let hits = 0;
  let close: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const started = await startServer();
    url = started.url;
    close = started.close;
    hits = 0;
    started.onHit(() => {
      hits += 1;
    });
  });

  afterAll(async () => {
    await close();
  });

  it("does not call the server on a dry run", async () => {
    hits = 0;
    const { code, stdout } = await capture(() =>
      main([notes, "--base-url", url, "--dry-run", "--only", "getNote"]),
    );
    expect(code).toBe(0);
    expect(hits).toBe(0);
    expect(stdout).toContain("getNote");
    expect(stdout).toContain("only: getNote");
    expect(stdout).not.toContain("addNote");
  });

  it("sends every case and keeps baseline fields", async () => {
    hits = 0;
    const { code, stdout, stderr } = await capture(() =>
      main([notes, "--base-url", url, "--header", "X-Test: ping", "--seed", "1", "--timeout", "5000"]),
    );
    expect(code).toBe(2);
    expect(stderr).toBe("");

    const operations = listOperations(await loadSpec(notes));
    let expected = 0;
    for (const operation of operations) {
      const built = buildCases(operation, { seed: 1, maxCases: 40 });
      expected += built.cases.length;
      for (const fuzz of built.cases) {
        const line = stdout.split("\n").find((item) => item.includes(formatCase(fuzz)));
        expect(line, formatCase(fuzz)).toBeTruthy();
        expect(line).toMatch(/  [1-5]\d{2}  \d+ms  /);
      }
    }
    expect(hits).toBe(expected);

    const negative = lineWith(stdout, "body.score:", "(negative number)");
    expect(negative).toContain(" 500 ");
    expect(negative).toContain(" crash ");
    expect(negative).toContain("hello");
    expect(negative).toContain("-1");
    expect(negative).toContain("ping");

    const emptyTitle = lineWith(stdout, 'body.title: ""', "(empty string)");
    expect(emptyTitle).toContain(" 400 ");
    expect(emptyTitle).toContain(" rejected ");
    expect(emptyTitle).toContain('"score":3');

    const missingTitle = lineWith(stdout, "body.title: omitted", "(missing required)");
    expect(missingTitle).toContain("missing title");
    expect(missingTitle).toContain('"score":3');

    const fetched = lineWith(stdout, "path noteId:", "(empty string)");
    expect(fetched).toContain("verbose=true");
    expect(fetched).toContain("test=ping");
    expect(fetched).toContain(" accepted-invalid ");

    expect(stdout).toMatch(/crash: [1-9]/);
    expect(stdout).toMatch(/accepted-invalid: [1-9]/);
    expect(stdout).toContain("rejected:");
    expect(stdout).toContain("curl -sS -X ");
    expect(stdout).toContain("coverage");
    expect(stdout).toContain("required, type");
    expect(stdout).toContain("minimum, maximum, required, type");
    expect(stdout).toMatch(/no findings\nnone/);
  });

  it("writes the report to --out", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "api-fuzz-report-"));
    try {
      const out = path.join(dir, "report.txt");
      const { code, stdout } = await capture(() =>
        main([notes, "--base-url", url, "--max-cases-per-op", "1", "--out", out, "--timeout", "5000"]),
      );
      expect(code).toBe(2);
      expect(stdout).toBe("");
      const text = await readFile(out, "utf8");
      expect(text).toContain("1 of ");
      expect(text).toMatch(/  \d+  \d+ms  /);
      expect(text).toMatch(/accepted-invalid: [1-9]/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 for the operations that remain after skip", async () => {
    hits = 0;
    const { code, stdout } = await capture(() =>
      main([notes, "--base-url", url, "--skip", "addNote", "--timeout", "5000"]),
    );
    expect(code).toBe(2);
    expect(stdout).toContain("getNote");
    expect(stdout).toContain("skip: addNote");
    expect(stdout).not.toContain("POST /notes/{noteId}");
    expect(stdout).toContain("crash: 0");
    expect(stdout).toMatch(/accepted-invalid: [1-9]/);
    expect(hits).toBeGreaterThan(0);
  });

  it("keeps only the named operation", async () => {
    hits = 0;
    const { code, stdout } = await capture(() =>
      main([notes, "--base-url", url, "--only", "get /notes/{noteId}", "--timeout", "5000"]),
    );
    expect(code).toBe(2);
    expect(stdout).toContain("GET /notes/{noteId}  getNote");
    expect(stdout).not.toContain("POST /notes/{noteId}");
    expect(stdout).toContain("only: get /notes/{noteId}");
    expect(hits).toBeGreaterThan(0);

    const missed = await capture(() =>
      main([notes, "--base-url", url, "--only", "nope", "--timeout", "5000"]),
    );
    expect(missed.code).toBe(1);
    expect(missed.stderr).toContain("no operation matched --only");
  });

  it("writes json and html and keeps the exit code", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "api-fuzz-report-"));
    const spec = path.join(dir, "hostile.yaml");
    const jsonPath = path.join(dir, "run.json");
    const htmlPath = path.join(dir, "run.html");
    const operationId = "get</h2><script>alert(1)</script>";
    await writeFile(
      spec,
      `openapi: "3.0.3"
info:
  title: hostile
  version: "1"
paths:
  /notes/{noteId}:
    get:
      operationId: "${operationId}"
      parameters:
        - name: noteId
          in: path
          required: true
          schema:
            type: string
            example: hello
      responses:
        "200":
          description: ok
`,
    );
    try {
      const { code, stdout } = await capture(() =>
        main([
          spec,
          "--base-url",
          url,
          "--json",
          jsonPath,
          "--html",
          htmlPath,
          "--max-cases-per-op",
          "10",
          "--timeout",
          "5000",
        ]),
      );
      expect(code).toBe(2);
      expect(stdout).toContain("findings");
      expect(stdout).toContain(operationId);

      const parsed = JSON.parse(await readFile(jsonPath, "utf8")) as {
        findings: number;
        operations: { operationId: string; path: string; constraints: string[]; cases: { curl?: string }[] }[];
      };
      expect(parsed.findings).toBeGreaterThan(0);
      expect(parsed.operations[0]?.operationId).toBe(operationId);
      expect(parsed.operations[0]?.path).toBe("/notes/{noteId}");
      expect(parsed.operations[0]?.constraints).toEqual(expect.arrayContaining(["required", "type"]));
      const curls = parsed.operations.flatMap((operation) => operation.cases.map((item) => item.curl));
      expect(curls.some((line) => typeof line === "string" && line.startsWith("curl -sS"))).toBe(true);

      const html = await readFile(htmlPath, "utf8");
      expect(html).toContain("<style>");
      expect(html).toContain("coverage");
      expect(html).toContain("no findings");
      expect(html).toContain("curl -sS");
      expect(html).toContain("&lt;script&gt;");
      expect(html).toContain("&lt;/h2&gt;");
      expect(html).not.toContain("<script");
      expect(html).not.toContain("</h2><script");
      expect(html).not.toMatch(/<(script|img|link|iframe)\b/i);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 when the server rejects every case", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("no");
    });
    const port = await new Promise<number>((resolve, reject) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        resolve(address && typeof address === "object" ? address.port : 0);
      });
      server.on("error", reject);
    });
    try {
      const { code, stdout } = await capture(() =>
        main([
          notes,
          "--base-url",
          `http://127.0.0.1:${port}`,
          "--max-cases-per-op",
          "2",
          "--timeout",
          "5000",
        ]),
      );
      expect(code).toBe(0);
      expect(stdout).toContain("crash: 0");
      expect(stdout).toContain("accepted-invalid: 0");
      const quiet = stdout.split("no findings")[1] ?? "";
      expect(quiet).toContain("GET /notes/{noteId}  getNote");
      expect(quiet).toContain("POST /notes/{noteId}  addNote");
      expect(stdout).toContain(" rejected ");
      expect(stdout).toMatch(/rejected: [1-9]/);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

function lineWith(stdout: string, left: string, right: string): string {
  const line = stdout.split("\n").find((item) => item.includes(left) && item.includes(right));
  expect(line).toBeTruthy();
  return line ?? "";
}

function startServer(): Promise<{
  url: string;
  close: () => Promise<void>;
  onHit: (fn: () => void) => void;
}> {
  let onHit = () => {};
  const server = createServer((req, res) => {
    onHit();
    void handle(req, res);
  });
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        onHit(fn) {
          onHit = fn;
        },
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
    server.on("error", reject);
  });
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const raw = await readRaw(req);
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const test = String(req.headers["x-test"] ?? "");
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`note ${url.pathname} verbose=${url.searchParams.get("verbose") ?? ""} test=${test}`);
    return;
  }

  let parsed: { title?: unknown; score?: unknown } | null = null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as { title?: unknown; score?: unknown };
  } catch {
    parsed = null;
  }
  if (!parsed) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not object", test }));
    return;
  }
  if (typeof parsed.score === "number" && parsed.score < 0) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ title: parsed.title, score: parsed.score, test, error: "bad score" }));
    return;
  }
  if (parsed.title === "") {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ title: "", score: parsed.score, test, error: "empty title" }));
    return;
  }
  if (!("title" in parsed)) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "missing title", score: parsed.score ?? null, test }));
    return;
  }
  res.writeHead(201, { "content-type": "application/json" });
  res.end(JSON.stringify({ title: parsed.title, score: parsed.score, test, ok: true }));
}

function readRaw(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function capture(run: () => Promise<number>): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const outSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
  try {
    const code = await run();
    return { code, stdout: stdout.join(""), stderr: stderr.join("") };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}
