export const MAX_JSON_BYTES = 65_536;
export const MODES = ["idle", "active", "startup"] as const;

type Mode = typeof MODES[number];
type PerMode<T> = Record<Mode, T>;
type Rail = {
  id: string;
  label: string;
  voltageMv: number;
  ratedMa: number;
  usablePercent: number;
  usableMa: number;
};
type Component = {
  id: string;
  label: string;
  rail: string;
  currents: PerMode<number>;
};
export type Change = { componentId: string; mode: Mode; currentMa: number };
type Load = { currentMa: number; powerUw: number; marginMa: number };
type RailResult = Rail & { loads: PerMode<Load> };

function mapModes<T>(fn: (mode: Mode) => T): PerMode<T> {
  return { idle: fn("idle"), active: fn("active"), startup: fn("startup") };
}

function record(value: unknown, keys: string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(name + " must be an object.");
  }
  const fields = value as Record<string, unknown>;
  const supplied = Object.keys(fields);
  if (supplied.length !== keys.length || !keys.every((key) => Object.hasOwn(fields, key))) {
    throw new Error(name + " must contain " + keys.join(", ") + ".");
  }
  return fields;
}

function entries(value: unknown, min: number, max: number, name: string): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new Error(name + " must have " + min + " to " + max + " entries.");
  }
  return value;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length > 64 || !value.trim() || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new Error(name + " must be 1 to 64 printable characters.");
  }
  return value.trim();
}

function id(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_-]{0,23}$/.test(value)) {
    throw new Error(name + " must start with a lowercase letter and contain at most 24 letters, digits, hyphens or underscores.");
  }
  return value;
}

function integer(value: unknown, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(name + " must be a whole number from " + min + " to " + max + ".");
  }
  return value;
}

function parseRail(raw: unknown): Rail {
  const rail = record(raw, ["id", "label", "voltageMv", "ratedMa", "usablePercent"], "A rail");
  const railId = id(rail.id, "Rail ID");
  const ratedMa = integer(rail.ratedMa, 1, 100_000, railId + " rated mA");
  const usablePercent = integer(rail.usablePercent, 1, 100, railId + " usable percentage");
  const usableMa = Math.floor(ratedMa * usablePercent / 100);
  if (usableMa < 1) throw new Error(railId + " has less than 1 mA of usable capacity.");
  return {
    id: railId,
    label: text(rail.label, railId + " label"),
    voltageMv: integer(rail.voltageMv, 1, 60_000, railId + " voltage mV"),
    ratedMa,
    usablePercent,
    usableMa,
  };
}

function parseComponent(raw: unknown): Component {
  const component = record(raw, ["id", "label", "rail", "currents"], "A component");
  const componentId = id(component.id, "Component ID");
  const currents = record(component.currents, [...MODES], componentId + " currents");
  return {
    id: componentId,
    label: text(component.label, componentId + " label"),
    rail: id(component.rail, componentId + " rail"),
    currents: mapModes((mode) => integer(currents[mode], 0, 100_000, componentId + " " + mode + " mA")),
  };
}

function requireUnique(values: { id: string }[], name: string): void {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value.id)) throw new Error("Duplicate " + name + " ID " + value.id + ".");
    seen.add(value.id);
  }
}

function parseBoard(raw: unknown) {
  const board = record(raw, ["name", "rails", "components"], "The board");
  const name = text(board.name, "Board name");
  const rails = entries(board.rails, 1, 16, "Rails").map(parseRail);
  const components = entries(board.components, 0, 128, "Components").map(parseComponent);
  requireUnique(rails, "rail");
  requireUnique(components, "component");
  const railIds = new Set(rails.map((rail) => rail.id));
  for (const component of components) {
    if (!railIds.has(component.rail)) {
      throw new Error(component.id + " refers to unknown rail " + component.rail + ".");
    }
  }
  return { name, rails, components };
}

function parseChange(raw: unknown, components: Component[]): Change | null {
  if (raw == null) return null;
  const change = record(raw, ["componentId", "mode", "currentMa"], "The comparison change");
  const componentId = id(change.componentId, "Comparison component ID");
  if (!components.some((component) => component.id === componentId)) {
    throw new Error("The comparison component " + componentId + " does not exist.");
  }
  const mode = change.mode;
  if (mode !== "idle" && mode !== "active" && mode !== "startup") {
    throw new Error("The comparison mode must be idle, active, or startup.");
  }
  return { componentId, mode, currentMa: integer(change.currentMa, 0, 100_000, "Comparison current mA") };
}

function compareMargins(rail: RailResult, mode: Mode, other: RailResult, otherMode: Mode): number {
  // Compare headroom ratios with integer products, including negative margins.
  return rail.loads[mode].marginMa * other.usableMa - other.loads[otherMode].marginMa * rail.usableMa;
}

function run(rails: Rail[], components: Component[], change: Change | null) {
  const currents = new Map(rails.map((rail) => [rail.id, mapModes(() => 0)]));
  for (const component of components) {
    const load = currents.get(component.rail)!;
    for (const mode of MODES) {
      load[mode] += change?.componentId === component.id && change.mode === mode
        ? change.currentMa : component.currents[mode];
    }
  }
  const results = rails.map((rail): RailResult => ({
    ...rail,
    loads: mapModes((mode) => {
      const currentMa = currents.get(rail.id)![mode];
      return { currentMa, powerUw: rail.voltageMv * currentMa, marginMa: rail.usableMa - currentMa };
    }),
  }));
  const limitByMode = mapModes((mode) => results.reduce((selected, rail) => {
    const difference = compareMargins(rail, mode, selected, mode);
    return difference < 0 || (difference === 0 && rail.id < selected.id) ? rail : selected;
  }));
  const modes = mapModes((mode) => ({
    powerUw: results.reduce((total, rail) => total + rail.loads[mode].powerUw, 0),
    overloadedRails: results.filter((rail) => rail.loads[mode].marginMa < 0).map((rail) => rail.id),
    limitingRailId: limitByMode[mode].id,
  }));

  // Prefer the startup snapshot when multiple modes have the same tightest margin.
  let limitingMode: Mode = "startup";
  for (const mode of MODES) {
    if (compareMargins(limitByMode[mode], mode, limitByMode[limitingMode], limitingMode) < 0) {
      limitingMode = mode;
    }
  }
  const rail = limitByMode[limitingMode];
  return {
    rails: results,
    modes,
    limiting: { railId: rail.id, mode: limitingMode, marginMa: rail.loads[limitingMode].marginMa },
  };
}

export function analyze(raw: unknown) {
  const request = record(raw, ["board", "change"], "The request");
  const board = parseBoard(request.board);
  const change = parseChange(request.change, board.components);
  const baseline = run(board.rails, board.components, null);
  return {
    name: board.name,
    change,
    baseline,
    candidate: change ? run(board.rails, board.components, change) : baseline,
  };
}
