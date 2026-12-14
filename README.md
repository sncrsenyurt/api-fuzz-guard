# api-fuzz-guard

Generates boundary and malformed inputs from an OpenAPI schema, sends them to the API, and flags endpoints that return 500 or accept invalid input.

The generator is mine. Playwright sends the requests. A yaml parser reads specs that are not json. How I judge a 500, or a 2xx that took invalid input, stays in this repo too.

Cases I want: empty strings, very long text, negative and overflow numbers, wrong types, missing required fields, extra properties, invalid enums, bad formats. On path, query, header, and body.

## status

Flags and loading work. A spec can be a file or an http(s) url, yaml or json. Local `$ref`s (the ones that start with `#`) are resolved, including a cycle, which I leave in place instead of looping.

A dry run prints the cases and sends nothing. Same `--seed` prints the same cases. I use seed 0 when `--seed` is left off. `--max-cases-per-op` keeps that many and drops the rest.

A normal run sends each case. Fields the case does not touch get a normal value: an example, then a default, then an enum, then a plain value for the type. I print the status, the time in ms, a short excerpt of the response, and how I read it. A 5xx is a crash. A 2xx on one of these cases means the server accepted invalid input. A 4xx is the rejection I wanted. Timeouts and connection errors stay in their own bucket, and they are not findings.

`--only` and `--skip` take an operationId or `METHOD /path`. Repeat the flag, or separate names with commas.

The console ends with a findings table, one block per operation, then the constraints each operation actually hit (minLength, maxLength, minimum, maximum, enum, required, format, type) and the operations that came back clean. Every finding has a curl line. `--json` and `--html` carry the same notes. The html file keeps its css inline, and I escape text that came from the spec.

## usage

```bash
node dist/main.js openapi.yaml --base-url http://localhost:3000
node dist/main.js openapi.yaml --base-url http://localhost:3000 --dry-run
```

The bin name is `api-fuzz-guard` once the package is installed. `npm run build` writes `dist/main.js`. `npm test` runs the unit tests.

```text
--header name:value     extra header, repeat to add more
--timeout <ms>          default 10000
--max-cases-per-op <n>  default 40
--seed <n>
--only <op>             operationId or "METHOD /path", repeat or use commas
--skip <op>             skip operations, same shape as --only
--out <file>            write the console report to a file instead of stdout
--json <file>           write a json record of the run
--html <file>           write a self-contained html report
```

A dry run exits 0. A bad flag, a spec I cannot read, a document that is not OpenAPI 3, or an `--only` that matches nothing exits 1. A run with a crash or a 2xx on invalid input exits 2.
