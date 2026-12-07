import type { Readable } from "node:stream";
import { MAX_JSON_BYTES } from "./model.ts";

export class InputError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function readJson(stream: Readable): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const block of stream.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.from(block);
    size += chunk.length;
    if (size > MAX_JSON_BYTES) {
      throw new InputError("JSON input must be no larger than 64 KiB.", 413);
    }
    chunks.push(chunk);
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
  } catch {
    throw new InputError("Save the JSON document as UTF-8.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new InputError("Send a valid JSON document.");
  }
}
