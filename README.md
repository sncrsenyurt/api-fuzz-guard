# api-fuzz-guard

Generates boundary and malformed inputs from an OpenAPI schema, sends them to the API, and flags endpoints that return 500 or accept invalid input.

The generator is mine. Playwright sends the requests. A yaml parser reads specs that are not json. How I judge a 500, or a 2xx that took invalid input, stays in this repo too.

Cases I want: empty strings, very long text, negative and overflow numbers, wrong types, missing required fields, extra properties, invalid enums, bad formats. On path, query, header, and body.

## status

A spec can be a file or an http(s) url, yaml or json. Local `$ref`s (the ones that start with `#`) are resolved, including a cycle, which I leave in place instead of looping.

A dry run prints the cases and sends nothing. Same `--seed` prints the same cases. I use seed 0 when `--seed` is left off. `--max-cases-per-op` caps how many cases each operation keeps. `--only` and `--skip` take an operationId or `METHOD /path`.

A normal run sends each case. Fields the case does not touch get a normal value: an example, then a default, then an enum, then a plain value for the type. I print the status, the time in ms, a short excerpt, and how I read it. A 5xx is a crash. A 2xx on one of these cases means the server accepted invalid input. A 4xx is the rejection I wanted. Timeouts and connection errors stay in their own bucket, and they are not findings.

The console ends with a findings table, the constraints each operation actually hit, and the operations that came back clean. Every finding has a curl line. `--json` and `--html` carry the same notes. The html file keeps its css inline, and I escape text that came from the spec.

## demo

`npm run demo` listens on port 3000. `POST /orders` returns 500 when the body is bad. `POST /widgets` accepts that same junk with 200. `POST /tickets` rejects it with 400.

```bash
npm run build
npm run demo
node dist/main.js demo/openapi.yaml --base-url http://127.0.0.1:3000 --seed 1
```

That exits 2. From a real run with `--seed 1`, the first finding and then the summary:

```text
findings
POST /orders  placeOrder
  target            kind              status  ms      outcome
  body              wrong type        500     9ms     crash
    curl -sS -X POST 'http://127.0.0.1:3000/orders' -H 'content-type: application/json' --data '["nope"]'

coverage
POST /orders  placeOrder
  minLength, maxLength, minimum, maximum, enum, required, type
POST /widgets  saveWidget
  minLength, maxLength, minimum, maximum, enum, required, type
POST /tickets  fileTicket
  minLength, maxLength, minimum, maximum, enum, required, type

no findings
POST /tickets  fileTicket

crash: 15
accepted-invalid: 15
rejected: 15
transport: 0
```

![html report](docs/report.png)

## usage

```bash
node dist/main.js demo/openapi.yaml --base-url http://127.0.0.1:3000 --seed 1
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
