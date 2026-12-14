import { describe, expect, it } from "vitest";
import { toCurl } from "../src/curl.js";

describe("toCurl", () => {
  it("builds one line with method, url, headers, and body", () => {
    expect(
      toCurl("http://127.0.0.1:9", {
        method: "POST",
        path: "/notes/hello",
        query: { verbose: "true" },
        headers: { "content-type": "application/json", "X-Test": "ping" },
        body: '{"title":"hello","score":-1}',
      }),
    ).toBe(
      "curl -sS -X POST 'http://127.0.0.1:9/notes/hello?verbose=true' -H 'content-type: application/json' -H 'X-Test: ping' --data '{\"title\":\"hello\",\"score\":-1}'",
    );
  });

  it("quotes a single quote and shortens a long body", () => {
    const quoted = toCurl("http://127.0.0.1:9", {
      method: "GET",
      path: "/q",
      query: {},
      headers: { "X-Name": "a'b" },
    });
    expect(quoted).toContain(`'X-Name: a'\\''b'`);

    const body = "a".repeat(200);
    const line = toCurl("http://127.0.0.1:9", {
      method: "POST",
      path: "/x",
      query: {},
      headers: {},
      body,
    });
    expect(line).toContain("...");
    expect(line.length).toBeLessThan(body.length);
  });
});
