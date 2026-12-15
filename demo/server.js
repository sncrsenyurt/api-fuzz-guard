import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const modes = {
  "/orders": "crash",
  "/widgets": "lax",
  "/tickets": "strict",
};

const sizes = new Set(["s", "m", "l"]);

export function start(port = 0) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/health") {
        send(res, 200, { ok: true });
        return;
      }
      const mode = modes[url.pathname];
      if (req.method !== "POST" || !mode) {
        send(res, 404, { error: "not found" });
        return;
      }
      const problem = validate(raw);
      if (mode === "lax") {
        send(res, 200, { saved: true });
        return;
      }
      if (!problem) {
        send(res, 201, { ok: true });
        return;
      }
      send(res, mode === "crash" ? 500 : 400, { error: problem });
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const got = address && typeof address === "object" ? address.port : port;
      resolve({
        port: got,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

function validate(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "bad json";
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "body";
  for (const key of Object.keys(parsed)) {
    if (key !== "sku" && key !== "qty" && key !== "size") return "extra";
  }
  if (!("sku" in parsed) || !("qty" in parsed)) return "required";
  if (typeof parsed.sku !== "string" || parsed.sku.length < 1 || parsed.sku.length > 16) return "sku";
  if (typeof parsed.qty !== "number" || !Number.isInteger(parsed.qty) || parsed.qty < 1 || parsed.qty > 10) {
    return "qty";
  }
  if ("size" in parsed && (typeof parsed.size !== "string" || !sizes.has(parsed.size))) return "size";
  return null;
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(text);
}

function launchedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (launchedDirectly()) {
  const port = Number(process.env.PORT) || 3000;
  start(port).then(() => {
    process.stdout.write(`listening on ${port}\n`);
  });
}
