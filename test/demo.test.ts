import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCases } from "../src/buildCases.js";
import { loadSpec } from "../src/loadSpec.js";
import { main } from "../src/main.js";
import { listOperations } from "../src/operations.js";
import { start } from "../demo/server.js";

const spec = fileURLToPath(new URL("../demo/openapi.yaml", import.meta.url));

describe("demo", () => {
  let url = "";
  let close: () => Promise<void> = async () => {};

  beforeAll(async () => {
    const started = await start(0);
    url = `http://127.0.0.1:${started.port}`;
    close = started.close;
  });

  afterAll(async () => {
    await close();
  });

  it("loads the demo spec", async () => {
    const doc = await loadSpec(spec);
    const ids = listOperations(doc).map((operation) => operation.operationId);
    expect(ids).toEqual(["placeOrder", "saveWidget", "fileTicket"]);
  });

  it("crashes, accepts garbage, and rejects in the right places", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "api-fuzz-demo-"));
    const jsonPath = path.join(dir, "demo.json");
    try {
      const { code } = await capture(() =>
        main([spec, "--base-url", url, "--json", jsonPath, "--seed", "1", "--timeout", "5000"]),
      );
      expect(code).toBe(2);

      const report = JSON.parse(await readFile(jsonPath, "utf8")) as {
        counts: { crash: number; "accepted-invalid": number; rejected: number; transport: number };
        noFindings: { operationId?: string }[];
        operations: {
          operationId: string;
          cases: { outcome: string; status: number }[];
        }[];
      };
      const ops = listOperations(await loadSpec(spec));
      const expected = buildCases(ops[0]!, { seed: 1, maxCases: 40 }).cases.length;
      const byId = Object.fromEntries(report.operations.map((operation) => [operation.operationId, operation]));

      expect(byId.placeOrder?.cases).toHaveLength(expected);
      expect(byId.placeOrder?.cases.every((item) => item.outcome === "crash" && item.status === 500)).toBe(true);
      expect(byId.saveWidget?.cases).toHaveLength(expected);
      expect(byId.saveWidget?.cases.every((item) => item.outcome === "accepted-invalid" && item.status === 200)).toBe(
        true,
      );
      expect(byId.fileTicket?.cases).toHaveLength(expected);
      expect(byId.fileTicket?.cases.every((item) => item.outcome === "rejected" && item.status === 400)).toBe(true);
      expect(report.noFindings.map((operation) => operation.operationId)).toEqual(["fileTicket"]);
      expect(report.counts).toMatchObject({
        crash: expected,
        "accepted-invalid": expected,
        rejected: expected,
        transport: 0,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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
