import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { parseArgs } from "node:util";
import { example } from "./example.ts";
import { InputError, readJson } from "./input.ts";
import { analyze, MAX_JSON_BYTES } from "./model.ts";

const pages = new Map([
  ["/", { file: "index.html", mime: "text/html" }],
  ["/style.css", { file: "style.css", mime: "text/css" }],
  ["/app.js", { file: "app.js", mime: "text/javascript" }],
]);

function reply(res: ServerResponse, status: number, mime: string, content: string | Uint8Array): void {
  res.writeHead(status, {
    "Content-Type": mime + "; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(content);
}

function json(res: ServerResponse, status: number, content: unknown): void {
  reply(res, status, "application/json", JSON.stringify(content));
}

async function processRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = req.url?.split("?", 1)[0];
  const asset = path === undefined ? undefined : pages.get(path);
  if (req.method === "GET" && asset) {
    const contents = await readFile(new URL("./web/" + asset.file, import.meta.url));
    reply(res, 200, asset.mime, contents);
    return;
  }
  if (path === "/api/example" && req.method === "GET") {
    json(res, 200, example);
    return;
  }
  if (path === "/api/analyze" && req.method === "POST") {
    const mime = req.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
    if (mime !== "application/json") {
      throw new InputError("Send an application/json request.", 415);
    }
    if (Number(req.headers["content-length"]) > MAX_JSON_BYTES) {
      res.setHeader("Connection", "close");
      req.resume();
      throw new InputError("JSON input must be no larger than 64 KiB.", 413);
    }

    let request: unknown;
    try {
      request = await readJson(req);
    } catch (error) {
      if (error instanceof InputError && error.status === 413) {
        res.setHeader("Connection", "close");
        req.resume();
      }
      throw error;
    }
    let result;
    try {
      result = analyze(request);
    } catch (err) {
      throw new InputError(err instanceof Error ? err.message : "Invalid board schema.");
    }
    json(res, 200, result);
    return;
  }
  if (asset || path === "/api/example" || path === "/api/analyze") {
    res.setHeader("Allow", path === "/api/analyze" ? "POST" : "GET");
    json(res, 405, { error: "Method unavailable." });
    return;
  }
  json(res, 404, { error: "Resource not found." });
}

export function createBoardServer() {
  return createServer({ headersTimeout: 3000, requestTimeout: 5000, keepAliveTimeout: 3000 }, (req, res) => {
    processRequest(req, res).catch((error) => {
      if (res.destroyed) return;
      if (error instanceof InputError) json(res, error.status, { error: error.message });
      else json(res, 500, { error: "The request could not be completed." });
    });
  });
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { port: { type: "string", default: "8199" } } });
    if (!/^[0-9]{1,5}$/.test(values.port) || Number(values.port) < 1 || Number(values.port) > 65535) {
      throw new Error("Use a port from 1 to 65535.");
    }
    const server = createBoardServer();
    server.on("error", (error) => {
      console.error("BoardBudget: " + error.message);
      process.exitCode = 1;
    });
    server.listen(Number(values.port), "127.0.0.1", () => {
      console.log("BoardBudget is available at http://127.0.0.1:" + values.port);
    });
  } catch (error) {
    console.error("BoardBudget: " + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  }
}
