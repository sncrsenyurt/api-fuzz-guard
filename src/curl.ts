import type { PreparedRequest } from "./prepareRequest.js";

const CLIP = 80;

export function toCurl(baseUrl: string, request: PreparedRequest): string {
  const url = new URL(request.path || "/", baseUrl);
  for (const [key, value] of Object.entries(request.query)) url.searchParams.append(key, value);
  const parts = ["curl", "-sS", "-X", request.method, quote(url.toString())];
  for (const [name, value] of Object.entries(request.headers)) {
    parts.push("-H", quote(`${name}: ${clip(value)}`));
  }
  if (request.body !== undefined) parts.push("--data", quote(clip(request.body)));
  return parts.join(" ");
}

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function clip(value: string): string {
  if (value.length <= CLIP) return value;
  return `${value.slice(0, CLIP - 3)}...`;
}
