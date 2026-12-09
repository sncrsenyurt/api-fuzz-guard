import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSpec } from "../src/loadSpec.js";
import { listOperations } from "../src/operations.js";

const shopYaml = fileURLToPath(new URL("./specs/shop.yaml", import.meta.url));
const shopJson = fileURLToPath(new URL("./specs/shop.json", import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("loadSpec", () => {
  it("loads yaml and resolves local refs", async () => {
    const doc = await loadSpec(shopYaml);
    const item = (doc.paths as Record<string, { parameters: unknown[] }>)["/items/{itemId}"];
    expect(item.parameters[0]).toEqual({
      name: "itemId",
      in: "path",
      required: true,
      schema: { type: "string" },
    });

    const ops = listOperations(doc);
    expect(ops.map((op) => `${op.method} ${op.path} ${op.operationId}`)).toEqual([
      "get /items/{itemId} getItem",
      "post /items/{itemId} addNote",
    ]);

    const getItem = ops[0];
    expect(getItem?.parameters.map((param) => `${param.in} ${param.name}`)).toEqual([
      "path itemId",
      "query limit",
      "query sort",
      "header X-Request-Id",
    ]);
    expect(getItem?.parameters.find((param) => param.name === "limit")).toEqual({
      name: "limit",
      in: "query",
      schema: { type: "integer" },
    });
    expect(getItem?.parameters.find((param) => param.name === "sort")?.schema).toMatchObject({
      type: "string",
      enum: ["name", "price"],
    });

    const note = ops[1]?.body;
    expect(note?.required).toBe(true);
    expect(note?.contentType).toBe("application/json");
    expect(note?.schema?.allOf?.[0]).toMatchObject({
      type: "object",
      required: ["text"],
    });
    expect(note?.schema?.allOf?.[0]?.properties?.tag).toMatchObject({
      type: "object",
      properties: { label: { type: "string", format: "email" } },
    });
    expect(note?.schema?.allOf?.[0]?.properties?.tag).not.toHaveProperty("$ref");

    const schemas = (
      doc.components as {
        schemas: { Node: { properties: { child: { properties: { child: { $ref?: string } } } } } };
      }
    ).schemas;
    expect(schemas.Node.properties.child.properties.child.$ref).toBe("#/components/schemas/Node");
  });

  it("loads a json spec", async () => {
    const doc = await loadSpec(shopJson);
    const ops = listOperations(doc);
    expect(ops.map((op) => op.operationId)).toEqual(["health", "createOrder"]);
    expect(ops[1]?.body?.schema).toMatchObject({
      type: "object",
      required: ["sku"],
      properties: {
        sku: { type: "string" },
        qty: { type: "integer" },
      },
    });
  });

  it("resolves a local ref in json", async () => {
    await withFile(
      "widgets.json",
      JSON.stringify({
        openapi: "3.0.3",
        info: { title: "widgets", version: "1" },
        paths: {
          "/widgets": {
            post: {
              operationId: "addWidget",
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/Widget" },
                  },
                },
              },
              responses: { "200": { description: "ok" } },
            },
          },
        },
        components: {
          schemas: {
            Widget: {
              type: "object",
              required: ["id"],
              properties: { id: { type: "string" } },
            },
          },
        },
      }),
      async (file) => {
        const ops = listOperations(await loadSpec(file));
        expect(ops[0]?.body?.schema).toEqual({
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        });
      },
    );
  });

  it("fetches a url", async () => {
    const body = JSON.stringify({
      openapi: "3.0.1",
      info: { title: "remote", version: "1" },
      paths: {
        "/ping": {
          get: {
            operationId: "ping",
            responses: { "200": { description: "ok" } },
          },
        },
      },
    });
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const ops = listOperations(await loadSpec("https://example.com/openapi.json"));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(ops[0]?.operationId).toBe("ping");
  });

  it("reports a failed fetch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("missing", { status: 404 })));
    await expect(loadSpec("https://example.com/missing.yaml")).rejects.toThrow(
      "failed to fetch spec: 404",
    );
  });

  it("reports a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    await expect(loadSpec("https://example.com/openapi.yaml")).rejects.toThrow(
      "failed to fetch spec: network down",
    );
  });

  it("rejects a missing file", async () => {
    const missing = fileURLToPath(new URL("./specs/missing.yaml", import.meta.url));
    await expect(loadSpec(missing)).rejects.toThrow(`spec not found: ${missing}`);
  });

  it("rejects a dangling ref", async () => {
    await withFile(
      "broken.yaml",
      `
openapi: "3.0.3"
info:
  title: broken
  version: "1"
paths:
  /x:
    get:
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Missing"
`,
      async (file) => {
        await expect(loadSpec(file)).rejects.toThrow("unresolved $ref: #/components/schemas/Missing");
      },
    );
  });

  it("rejects a remote ref", async () => {
    await withFile(
      "remote-ref.yaml",
      `
openapi: "3.0.3"
info:
  title: remote
  version: "1"
paths:
  /x:
    get:
      parameters:
        - $ref: "./other.yaml#/parameters/Id"
      responses:
        "200":
          description: ok
`,
      async (file) => {
        await expect(loadSpec(file)).rejects.toThrow("only local $ref is supported: ./other.yaml#/parameters/Id");
      },
    );
  });

  it("rejects swagger 2", async () => {
    await withFile(
      "swagger.yaml",
      `
swagger: "2.0"
info:
  title: old
  version: "1"
paths: {}
`,
      async (file) => {
        await expect(loadSpec(file)).rejects.toThrow("expected an OpenAPI 3 document");
      },
    );
  });

  it("rejects an empty file, a list, and bad json", async () => {
    await withFile("empty.yaml", "   \n", async (file) => {
      await expect(loadSpec(file)).rejects.toThrow("spec is empty");
    });
    await withFile("list.yaml", "- just\n- a\n- list\n", async (file) => {
      await expect(loadSpec(file)).rejects.toThrow("spec is not a document");
    });
    await withFile("bad.json", "{", async (file) => {
      await expect(loadSpec(file)).rejects.toThrow("spec is not valid json");
    });
    await withFile("bad.yaml", "openapi: [\n", async (file) => {
      await expect(loadSpec(file)).rejects.toThrow("spec is not valid yaml");
    });
  });
});

async function withFile(name: string, contents: string, run: (file: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), "api-fuzz-"));
  const file = path.join(dir, name);
  await writeFile(file, contents);
  try {
    await run(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
