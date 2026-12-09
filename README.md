# api-fuzz-guard

Generates boundary and malformed inputs from an OpenAPI schema, sends them to the API, and flags endpoints that return 500 or accept invalid input.

The generator is mine. Playwright will send the requests. A yaml parser reads specs that are not json. How I judge a 500, or a 2xx that took invalid input, stays in this repo too.

Cases I want: empty strings, very long text, negative and overflow numbers, wrong types, missing required fields, extra properties, invalid enums, bad formats. On path, query, header, and body.

## status

Flags, loading, and a dry run work. A spec can be a file or an http(s) url, yaml or json. Local `$ref`s (the ones that start with `#`) are resolved, including a cycle, which I leave in place instead of looping. A dry run lists each operation and the inputs I would fuzz. It does not send anything.

`--seed` and `--max-cases-per-op` are accepted and printed. They matter once I build concrete values and call the server. Without `--dry-run` the process exits 1, because sending is not wired up yet.

## usage

```bash
node dist/main.js openapi.yaml --base-url http://localhost:3000 --dry-run
```

The bin name is `api-fuzz-guard` once the package is installed. `npm run build` writes `dist/main.js`. `npm test` runs the unit tests.

```text
--header name:value     extra header, repeat to add more
--timeout <ms>          default 10000
--max-cases-per-op <n>  default 40
--seed <n>
--out <file>            write the dry run to a file instead of stdout
```

A dry run exits 0. A bad flag, a spec I cannot read, or a document that is not OpenAPI 3 exits 1.
