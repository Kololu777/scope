import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const DATA_IMAGE_PREFIX = /^data:image\/[a-z+.-]+;base64,/i;

export function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

export function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

export function isAllowedBrowserGet(req) {
  const fetchSite = String(req.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (fetchSite === "cross-site") return false;
  if (!isAllowedOrigin(req)) return false;
  const referer = req.headers.referer;
  if (referer) {
    try {
      if (!isLoopbackHost(new URL(referer).hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

export function writeSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

export function openSse(res) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();
}

export async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Payload too large"), { status: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 });
  }
}

export function requestOrigin(req) {
  if (typeof req.headers.origin === "string" && req.headers.origin) return req.headers.origin;
  const host = req.headers.host || "127.0.0.1:5173";
  return `http://${host}`;
}

export async function sendSafeFile(res, baseDir, filePath, contentType) {
  const resolvedBase = resolve(baseDir);
  const resolvedTarget = resolve(filePath);
  if (!resolvedTarget.startsWith(resolvedBase + sep)) {
    sendJson(res, 403, { error: "Forbidden path" });
    return;
  }
  const info = await stat(resolvedTarget).catch(() => null);
  if (!info || !info.isFile()) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }
  const data = await readFile(resolvedTarget);
  res.statusCode = 200;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-cache");
  res.end(data);
}

export function decodeBase64Image(raw) {
  return Buffer.from(raw.replace(DATA_IMAGE_PREFIX, ""), "base64");
}

export function requireTrimmedUrl(body, res) {
  if (typeof body.url !== "string" || !body.url.trim()) {
    sendJson(res, 400, { error: "url is required" });
    return null;
  }
  return body.url.trim();
}

export function parseOpMeta(payload, fallbackBoardKey = "") {
  return {
    boardKey: typeof payload.boardKey === "string" ? payload.boardKey : fallbackBoardKey,
    opId: typeof payload.opId === "string" ? payload.opId : "",
    clientId: typeof payload.clientId === "string" ? payload.clientId : "",
    clientSeq: typeof payload.clientSeq === "number" ? payload.clientSeq : 0,
  };
}
