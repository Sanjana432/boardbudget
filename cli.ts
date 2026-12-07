import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import { example } from "./example.ts";
import { readJson } from "./input.ts";
import { analyze } from "./model.ts";

function print(data: unknown): void {
  console.log(JSON.stringify(data, null, 2));
}

async function cli([command, ...args]: string[]): Promise<void> {
  if (command === "example" && args.length === 0) {
    print(example.board);
    return;
  }
  if (command === "demo" && args.length === 0) {
    print(analyze(example));
    return;
  }
  if (command !== "analyze") {
    throw new Error("Use demo, example, or analyze --file board.json [--component aux --mode startup --current 300].");
  }
  const { values } = parseArgs({
    args,
    options: {
      file: { type: "string" },
      component: { type: "string" },
      mode: { type: "string" },
      current: { type: "string" },
    },
  });
  if (!values.file) throw new Error("Provide --file board.json or use --file - for standard input.");
  let change: { componentId: string; mode: string; currentMa: number } | null = null;
  if (values.component !== undefined || values.mode !== undefined || values.current !== undefined) {
    if (!values.component || !values.mode || !values.current || !/^[0-9]{1,6}$/.test(values.current)) {
      throw new Error("Set --component, --mode, and --current in whole mA together.");
    }
    change = { componentId: values.component, mode: values.mode, currentMa: Number(values.current) };
  }
  const source = values.file === "-" ? process.stdin : createReadStream(values.file);
  try {
    print(analyze({ board: await readJson(source), change }));
  } finally {
    source.destroy();
  }
}

try {
  await cli(process.argv.slice(2));
} catch (error) {
  console.error("BoardBudget: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
