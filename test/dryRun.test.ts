import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCases, formatCase } from "../src/buildCases.js";
import { planOperation } from "../src/fuzzPlan.js";
import { loadSpec } from "../src/loadSpec.js";
import { main } from "../src/main.js";
import { listOperations, type Operation } from "../src/operations.js";

const shopYaml = fileURLToPath(new URL("./specs/shop.yaml", import.meta.url));
const shopJson = fileURLToPath(new URL("./specs/shop.json", import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("dry run", () => {
  it("prints generated cases for the same seed", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const args = [
      shopYaml,
      "--base-url",
      "http://127.0.0.1:4010",
      "--timeout",
      "2500",
      "--max-cases-per-op",
      "12",
      "--seed",
      "3",
      "--header",
      "X-Debug: on",
      "--dry-run",
    ];
    const first = await capture(() => main(args));
    const second = await capture(() => main(args));

    expect(first.code).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(second.stdout).toBe(first.stdout);
    expect(first.stdout).toContain(`spec: ${shopYaml}`);
    expect(first.stdout).toContain("base url: http://127.0.0.1:4010");
    expect(first.stdout).toContain("timeout: 2500");
    expect(first.stdout).toContain("max cases per op: 12");
    expect(first.stdout).toContain("seed: 3");
    expect(first.stdout).toContain("header X-Debug: on");

    const operations = listOperations(await loadSpec(shopYaml));
    for (const operation of operations) {
      const id = operation.operationId ? `  ${operation.operationId}` : "";
      expect(first.stdout).toContain(`${operation.method.toUpperCase()} ${operation.path}${id}`);
      const built = buildCases(operation, { seed: 3, maxCases: 12 });
      expect(built.cases.length).toBeLessThan(built.total);
      expect(first.stdout).toContain(`  ${built.cases.length} of ${built.total} cases`);
      for (const item of built.cases) {
        expect(first.stdout).toContain(`  ${formatCase(item)}`);
      }
    }

    const other = await capture(() =>
      main(args.map((arg) => (arg === "3" ? "8" : arg))),
    );
    expect(other.code).toBe(0);
    expect(other.stdout).not.toBe(first.stdout);
  });

  it("prints a json spec, including an operation with nothing to fuzz", async () => {
    const args = [shopJson, "--base-url", "http://localhost:3000", "--dry-run"];
    const { code, stdout } = await capture(() => main(args));
    const again = await capture(() => main(args));
    expect(code).toBe(0);
    expect(again.stdout).toBe(stdout);
    expect(stdout).toContain("GET /health  health\n  nothing to fuzz");
    expect(stdout).toContain('body.sku: "" (empty string)');
    expect(stdout).toContain("body.sku: omitted (missing required)");
    expect(stdout).toContain("(negative number)");
    expect(stdout).toContain("(overflow number)");
    expect(stdout).toContain("(extra property)");
    expect(stdout).toContain("timeout: 10000");
    expect(stdout).toContain("max cases per op: 40");
    expect(stdout).not.toContain(" of ");
    expect(stdout).not.toContain("seed:");
  });

  it("writes the plan to --out and leaves stdout alone", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "api-fuzz-out-"));
    try {
      const out = path.join(dir, "plan.txt");
      const { code, stdout } = await capture(() =>
        main([shopJson, "--base-url", "http://localhost:3000", "--out", out, "--dry-run"]),
      );
      expect(code).toBe(0);
      expect(stdout).toBe("");
      const text = await readFile(out, "utf8");
      expect(text).toContain("POST /orders  createOrder");
      expect(text).toContain("extra property");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("records a result when the server is not there", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { code, stderr, stdout } = await capture(() =>
      main([
        shopJson,
        "--base-url",
        "http://127.0.0.1:9",
        "--timeout",
        "500",
        "--max-cases-per-op",
        "2",
      ]),
    );
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("POST /orders  createOrder");
    expect(stdout).toMatch(/  0  \d+ms  transport  /);
    expect(stdout).toContain("crash: 0");
    expect(stdout).toContain("accepted-invalid: 0");
    expect(stdout).toMatch(/transport: [1-9]/);
    expect(stdout).not.toContain("pass --dry-run");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exits 1 for a bad flag or a spec it cannot read", async () => {
    const badFlag = await capture(() => main(["--base-url", "http://localhost"]));
    expect(badFlag.code).toBe(1);
    expect(badFlag.stderr).toContain("spec path is required");

    const missing = await capture(() =>
      main(["test/specs/no-such.yaml", "--base-url", "http://localhost", "--dry-run"]),
    );
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("spec not found:");
  });

  it("refuses report files on a dry run", async () => {
    const { code, stderr, stdout } = await capture(() =>
      main([shopJson, "--base-url", "http://127.0.0.1:9", "--dry-run", "--json", "out.json", "--html", "out.html"]),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("drop --dry-run");
    expect(stdout).toBe("");
  });

  it("prints help and exits 0", async () => {
    const { code, stdout } = await capture(() => main(["--help"]));
    expect(code).toBe(0);
    expect(stdout).toContain("api-fuzz-guard <spec> --base-url <url>");
    expect(stdout).toContain("--dry-run");
    expect(stdout).toContain("--only");
    expect(stdout).toContain("--skip");
    expect(stdout).toContain("--json");
    expect(stdout).toContain("--html");
  });

  it("plans mixed schemas, arrays, and required fields", () => {
    const operation: Operation = {
      method: "post",
      path: "/mix",
      parameters: [
        {
          name: "q",
          in: "query",
          schema: { type: ["string", "integer"], enum: ["a", 1] },
        },
        {
          name: "tags",
          in: "query",
          schema: { type: "array", items: { type: "string" } },
        },
        {
          name: "force",
          in: "header",
          schema: { type: "boolean" },
        },
        { name: "id", in: "path" },
      ],
      body: {
        required: false,
        contentType: "application/json",
        schema: {
          oneOf: [
            { type: "string", format: "date-time" },
            {
              type: "object",
              required: ["name"],
              properties: { name: { type: "string", format: "uuid" } },
            },
          ],
        },
      },
    };

    const planned = Object.fromEntries(
      planOperation(operation).map((item) => [item.target, item.inputs]),
    );

    expect(planned["query q"]).toEqual([
      "empty string",
      "very long text",
      "negative number",
      "overflow number",
      "wrong type",
      "invalid enum",
    ]);
    expect(planned["query tags"]).toEqual(["wrong type"]);
    expect(planned["query tags[]"]).toEqual(["empty string", "very long text", "wrong type"]);
    expect(planned["header force"]).toEqual(["wrong type"]);
    expect(planned["path id"]).toEqual(["wrong type", "missing required"]);
    expect(planned.body).toEqual([
      "empty string",
      "very long text",
      "wrong type",
      "extra property",
      "bad format",
    ]);
    expect(planned["body.name"]).toEqual([
      "empty string",
      "very long text",
      "wrong type",
      "missing required",
      "bad format",
    ]);
  });
});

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
