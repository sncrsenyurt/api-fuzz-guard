#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { request as playwrightRequest } from "playwright";
import { parseCommand } from "./commandLine.js";
import { formatDryRun } from "./fuzzPlan.js";
import { loadSpec } from "./loadSpec.js";
import { listOperations } from "./operations.js";
import { renderHtml, renderJson } from "./report.js";
import { runCases } from "./runCases.js";
import { selectOperations } from "./selectOperations.js";

const usage = `api-fuzz-guard <spec> --base-url <url> [options]

  --base-url <url>         where the api is running
  --header <name:value>    extra header, repeat to add more
  --timeout <ms>           request timeout, default 10000
  --max-cases-per-op <n>   cap per operation, default 40
  --seed <n>               seed for case generation
  --only <op>              operationId or "METHOD /path", repeat or use commas
  --skip <op>              skip operations, same shape as --only
  --out <file>             write the console report to a file
  --json <file>            write a json record of the run
  --html <file>            write a self-contained html report
  --dry-run                print the cases, send nothing
  -h, --help               show this help
`;

export async function main(argv: string[]): Promise<number> {
  let command;
  try {
    command = parseCommand(argv);
  } catch (err) {
    process.stderr.write(`${textOf(err)}\n`);
    return 1;
  }

  if (command.help) {
    process.stdout.write(usage);
    return 0;
  }

  if (command.dryRun && (command.jsonPath || command.htmlPath)) {
    process.stderr.write("drop --dry-run to write --json or --html\n");
    return 1;
  }

  try {
    const doc = await loadSpec(command.spec);
    const operations = selectOperations(listOperations(doc), command.only, command.skip);
    const info = {
      spec: command.spec,
      baseUrl: command.baseUrl,
      timeoutMs: command.timeoutMs,
      maxCasesPerOp: command.maxCasesPerOp,
      headers: command.headers,
      only: command.only,
      skip: command.skip,
      ...(command.seed !== undefined ? { seed: command.seed } : {}),
    };
    let text: string;
    let findings = 0;
    if (command.dryRun) {
      text = formatDryRun(operations, info);
    } else {
      const context = await playwrightRequest.newContext({
        baseURL: command.baseUrl,
        timeout: command.timeoutMs,
      });
      try {
        const report = await runCases(context, operations, info);
        text = report.text;
        findings = report.findings;
        const record = {
          spec: command.spec,
          baseUrl: command.baseUrl,
          timeoutMs: command.timeoutMs,
          maxCasesPerOp: command.maxCasesPerOp,
          findings: report.findings,
          counts: report.counts,
          cases: report.cases,
          operations: report.operations,
          ...(command.seed !== undefined ? { seed: command.seed } : {}),
        };
        if (command.jsonPath) await writeFile(command.jsonPath, renderJson(record));
        if (command.htmlPath) await writeFile(command.htmlPath, renderHtml(record));
      } finally {
        await context.dispose();
      }
    }
    if (command.outPath) await writeFile(command.outPath, text);
    else process.stdout.write(text);
    return findings > 0 ? 2 : 0;
  } catch (err) {
    process.stderr.write(`${textOf(err)}\n`);
    return 1;
  }
}

function textOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function startedAsCli(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (startedAsCli()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exit(code);
    },
    (err: unknown) => {
      process.stderr.write(`${textOf(err)}\n`);
      process.exit(1);
    },
  );
}
