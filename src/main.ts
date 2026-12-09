#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseCommand } from "./commandLine.js";
import { formatDryRun } from "./fuzzPlan.js";
import { loadSpec } from "./loadSpec.js";
import { listOperations } from "./operations.js";

const usage = `api-fuzz-guard <spec> --base-url <url> [options]

  --base-url <url>         where the api is running
  --header <name:value>    extra header, repeat to add more
  --timeout <ms>           request timeout, default 10000
  --max-cases-per-op <n>   cap per operation, default 40
  --seed <n>               seed for case generation
  --out <file>             write the dry run to a file
  --dry-run                print the operations and inputs, send nothing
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

  try {
    const doc = await loadSpec(command.spec);
    const operations = listOperations(doc);
    if (!command.dryRun) {
      process.stderr.write("sending is not implemented yet; pass --dry-run\n");
      return 1;
    }
    const text = formatDryRun(operations, {
      spec: command.spec,
      baseUrl: command.baseUrl,
      timeoutMs: command.timeoutMs,
      maxCasesPerOp: command.maxCasesPerOp,
      headers: command.headers,
      ...(command.seed !== undefined ? { seed: command.seed } : {}),
    });
    if (command.outPath) await writeFile(command.outPath, text);
    else process.stdout.write(text);
    return 0;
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
