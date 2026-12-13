import { describe, expect, it } from "vitest";
import { CommandError, parseCommand } from "../src/commandLine.js";

describe("parseCommand", () => {
  it("reads a full command", () => {
    expect(
      parseCommand([
        "api.yaml",
        "--base-url",
        "https://api.example.com/v1",
        "--header",
        "Authorization: Bearer one",
        "--header",
        "X-Trace: a:b",
        "--timeout",
        "1500",
        "--max-cases-per-op",
        "8",
        "--seed",
        "-4",
        "--out",
        "report.txt",
        "--dry-run",
      ]),
    ).toEqual({
      help: false,
      spec: "api.yaml",
      baseUrl: "https://api.example.com/v1",
      headers: [
        { name: "Authorization", value: "Bearer one" },
        { name: "X-Trace", value: "a:b" },
      ],
      timeoutMs: 1500,
      maxCasesPerOp: 8,
      seed: -4,
      outPath: "report.txt",
      dryRun: true,
      only: [],
      skip: [],
    });
  });

  it("fills defaults", () => {
    expect(parseCommand(["spec.yaml", "--base-url", "http://localhost:3000"])).toEqual({
      help: false,
      spec: "spec.yaml",
      baseUrl: "http://localhost:3000",
      headers: [],
      timeoutMs: 10000,
      maxCasesPerOp: 40,
      dryRun: false,
      only: [],
      skip: [],
    });
  });

  it("accepts the spec after flags", () => {
    expect(
      parseCommand(["--base-url", "http://localhost:3000", "--dry-run", "spec.yaml"]),
    ).toMatchObject({ spec: "spec.yaml", dryRun: true });
  });

  it("accepts equals form", () => {
    const command = parseCommand([
      "spec.yaml",
      "--base-url=http://localhost:9",
      "--timeout=20",
      "--header=Accept: application/json",
    ]);
    expect(command).toMatchObject({
      baseUrl: "http://localhost:9",
      timeoutMs: 20,
      headers: [{ name: "Accept", value: "application/json" }],
    });
  });

  it("uses the last value for single flags", () => {
    const command = parseCommand([
      "a.yaml",
      "--base-url",
      "http://localhost:1",
      "--base-url",
      "http://localhost:2",
      "--seed",
      "1",
      "--seed",
      "2",
    ]);
    expect(command).toMatchObject({ baseUrl: "http://localhost:2", seed: 2 });
  });

  it("reads json and html paths", () => {
    const command = parseCommand([
      "spec.yaml",
      "--base-url",
      "http://localhost",
      "--json",
      "out.json",
      "--html=report.html",
    ]);
    expect(command).toMatchObject({ jsonPath: "out.json", htmlPath: "report.html" });
  });

  it("collects only and skip, repeated or comma separated", () => {
    const command = parseCommand([
      "spec.yaml",
      "--base-url",
      "http://localhost",
      "--only",
      "getNote, addNote",
      "--only",
      "GET /notes/{noteId}",
      "--skip=health, GET /health",
    ]);
    expect(command).toMatchObject({
      only: ["getNote", "addNote", "GET /notes/{noteId}"],
      skip: ["health", "GET /health"],
    });
  });

  it("returns help without a spec", () => {
    expect(parseCommand(["--help"])).toEqual({ help: true });
    expect(parseCommand(["-h"])).toEqual({ help: true });
  });

  it("throws CommandError for a missing spec", () => {
    expect(() => parseCommand([])).toThrow(CommandError);
    expect(() => parseCommand([])).toThrow("spec path is required");
  });

  const bad: Array<[string[], string]> = [
    [["spec.yaml"], "--base-url is required"],
    [["spec.yaml", "extra", "--base-url", "http://localhost"], "unexpected argument: extra"],
    [["spec.yaml", "--base-url", "localhost:3000"], "--base-url must be an http(s) url"],
    [["spec.yaml", "--base-url", "ftp://localhost"], "--base-url must be an http(s) url"],
    [["spec.yaml", "--base-url", "http://localhost", "--header", "nope"], "header must look like name:value"],
    [["spec.yaml", "--base-url", "http://localhost", "--header", "Name:"], "header must look like name:value"],
    [["spec.yaml", "--base-url", "http://localhost", "--header"], "--header needs a value"],
    [["spec.yaml", "--base-url", "http://localhost", "--timeout", "fast"], "--timeout must be a positive integer"],
    [["spec.yaml", "--base-url", "http://localhost", "--timeout", "0"], "--timeout must be a positive integer"],
    [["spec.yaml", "--base-url", "http://localhost", "--timeout", "-5"], "--timeout must be a positive integer"],
    [["spec.yaml", "--base-url", "http://localhost", "--max-cases-per-op", "1.5"], "--max-cases-per-op must be a positive integer"],
    [["spec.yaml", "--base-url", "http://localhost", "--seed", "nope"], "--seed must be an integer"],
    [["spec.yaml", "--base-url", "http://localhost", "--wat"], "unknown flag: --wat"],
    [["spec.yaml", "--base-url", "http://localhost", "-x"], "unknown flag: -x"],
    [["spec.yaml", "--base-url", "http://localhost", "--out"], "--out needs a value"],
    [["spec.yaml", "--base-url", "http://localhost", "--out", "   "], "--out needs a file path"],
    [["spec.yaml", "--base-url", "http://localhost", "--only"], "--only needs a value"],
    [["spec.yaml", "--base-url", "http://localhost", "--only", " , "], "--only needs an operation"],
    [["spec.yaml", "--base-url", "http://localhost", "--skip", ""], "--skip needs an operation"],
    [["spec.yaml", "--base-url", "http://localhost", "--json"], "--json needs a value"],
    [["spec.yaml", "--base-url", "http://localhost", "--json", "  "], "--json needs a file path"],
    [["spec.yaml", "--base-url", "http://localhost", "--html", ""], "--html needs a file path"],
  ];

  it.each(bad)("%j", (argv, message) => {
    expect(() => parseCommand(argv)).toThrow(message);
  });
});
