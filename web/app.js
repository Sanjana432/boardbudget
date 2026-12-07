const field = (id) => document.getElementById(id);
const form = field('analyze');
const report = field('report');
const view = field('view');
const component = field('component');
const mode = field('mode');
const current = field('current');
const boardText = field('board');
const live = field('status');
const example = field('reset');
const submit = form.querySelector('button[type="submit"]');
const modes = { startup: 'Startup', active: 'Active', idle: 'Idle' };
const units = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
const powerUnits = new Intl.NumberFormat('en', { maximumFractionDigits: 6 });
let lastResult = null;

function make(tag, text, kind) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (kind) node.className = kind;
  return node;
}

const milliamps = (n) => units.format(n) + ' mA';
const watts = (n) => powerUnits.format(n / 1_000_000) + ' W';

function message(text, error = false) {
  live.textContent = text;
  live.dataset.error = String(error);
}

function busy(value) {
  submit.disabled = value;
  example.disabled = value;
  report.setAttribute('aria-busy', String(value));
}

function metric(label, value, danger = false) {
  const node = make('article', undefined, 'metric');
  node.append(make('span', label), make('strong', value, danger ? 'overload' : ''));
  return node;
}

function loadRow(label, load, limit, scale, candidate = false) {
  const row = make('div', undefined, 'load-row');
  const track = make('div', undefined, 'track');
  track.setAttribute('aria-hidden', 'true');
  const bar = make('span', undefined, [candidate ? 'candidate' : '', load.marginMa < 0 ? 'overload' : ''].join(' '));
  bar.style.width = (100 * load.currentMa / scale) + '%';
  const line = make('i');
  line.style.left = Math.min(99.6, 100 * limit / scale) + '%';
  track.append(bar, line);
  row.append(make('span', label), track, make('strong', milliamps(load.currentMa), load.marginMa < 0 ? 'overload' : ''));
  return row;
}

function render(result) {
  const active = view.value;
  const baseline = result.baseline.modes[active];
  const candidate = result.candidate.modes[active];
  const labels = new Map(result.baseline.rails.map((rail) => [rail.id, rail.label]));
  field('board-title').textContent = result.name;
  field('limiting').textContent = 'Limiting rail for the candidate in ' + modes[active].toLowerCase() + ' mode is ' + labels.get(candidate.limitingRailId) + '.';
  field('summary').replaceChildren(
    metric(modes[active] + ' baseline power', watts(baseline.powerUw)),
    metric(modes[active] + ' candidate power', watts(candidate.powerUw)),
    metric('Candidate rails over limit', String(candidate.overloadedRails.length), candidate.overloadedRails.length > 0),
  );
  const candidateRails = new Map(result.candidate.rails.map((rail) => [rail.id, rail]));
  field('rail-results').replaceChildren(...result.baseline.rails.map((rail) => {
    const before = rail.loads[active];
    const after = candidateRails.get(rail.id).loads[active];
    const scale = Math.max(rail.usableMa, before.currentMa, after.currentMa, 1);
    const section = make('article', undefined, 'rail');
    const margin = milliamps(Math.abs(after.marginMa)) + (after.marginMa < 0 ? ' over limit' : ' left');
    section.append(
      make('h3', rail.label),
      make('p', milliamps(rail.usableMa) + ' usable · Candidate ' + margin),
      loadRow('Baseline', before, rail.usableMa, scale),
      loadRow('Candidate', after, rail.usableMa, scale, true),
    );
    return section;
  }));
  const railNames = (item) => item.overloadedRails.map((id) => labels.get(id)).join(', ') || 'None';
  field('mode-results').replaceChildren(...Object.entries(modes).map(([key, label]) => {
    const before = result.baseline.modes[key];
    const after = result.candidate.modes[key];
    const row = make('tr');
    if (key === active) row.setAttribute('aria-current', 'true');
    const heading = make('th', label);
    heading.scope = 'row';
    row.append(heading, make('td', watts(before.powerUw)), make('td', watts(after.powerUw)),
      make('td', railNames(before), before.overloadedRails.length ? 'overload' : ''),
      make('td', railNames(after), after.overloadedRails.length ? 'overload' : ''));
    return row;
  }));
}

function parseBoard() {
  try {
    return JSON.parse(boardText.value);
  } catch {
    throw new Error('Enter a valid JSON board in the board description.');
  }
}

function componentsFrom(board) {
  return Array.isArray(board?.components) ? board.components.filter((item) =>
    item && typeof item.id === 'string' && typeof item.label === 'string') : [];
}

function syncComponents(board, selection = component.value) {
  const entries = componentsFrom(board);
  component.replaceChildren(new Option('Compare without a change', ''), ...entries.map((item) => new Option(item.label, item.id)));
  if (entries.some((item) => item.id === selection)) component.value = selection;
  mode.disabled = current.disabled = !component.value;
}

function syncCurrent() {
  mode.disabled = current.disabled = !component.value;
  if (!component.value) return;
  const entry = componentsFrom(parseBoard()).find(({ id }) => id === component.value);
  const amperage = entry?.currents?.[mode.value];
  current.value = Number.isSafeInteger(amperage) ? amperage : '';
}

async function json(request) {
  const response = await request;
  const output = await response.json();
  if (!response.ok) throw new Error(output.error || 'The server rejected this board.');
  return output;
}

async function run(payload) {
  busy(true);
  message('Comparing rail loads…');
  try {
    lastResult = await json(fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }));
    render(lastResult);
    announceComparison();
  } catch (error) {
    message(error.message + (lastResult ? ' Showing the last successful comparison.' : ''), true);
  } finally {
    busy(false);
  }
}

function announceComparison() {
  const over = lastResult.candidate.modes[view.value].overloadedRails.length;
  const selected = modes[view.value].toLowerCase();
  message(over ? 'The candidate exceeds a rail limit during ' + selected + '.' : 'The candidate meets every rail limit during ' + selected + '.');
}

async function loadExample() {
  busy(true);
  try {
    const preset = await json(fetch('/api/example'));
    boardText.value = JSON.stringify(preset.board, null, 2);
    syncComponents(preset.board, preset.change?.componentId);
    if (preset.change && component.value) {
      view.value = mode.value = preset.change.mode;
      current.value = preset.change.currentMa;
    }
    await run(preset);
  } catch (error) {
    message(error.message, true);
    busy(false);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const board = parseBoard();
    const change = component.value ? { componentId: component.value, mode: mode.value, currentMa: current.valueAsNumber } : null;
    if (change) view.value = change.mode;
    run({ board, change });
  } catch (error) {
    message(error.message, true);
  }
});
boardText.addEventListener('input', () => {
  try { syncComponents(parseBoard()); }
  catch { syncComponents(null); }
});
field('file').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 65_536) throw new Error('Use a board JSON file no larger than 64 KiB.');
    const parsed = JSON.parse(await file.text());
    boardText.value = JSON.stringify(parsed, null, 2);
    syncComponents(parsed, '');
    message('Board loaded. Compare loads to analyze the imported values.');
  } catch (error) {
    message(error instanceof SyntaxError ? 'The selected file is not valid JSON.' : error.message, true);
  } finally {
    event.target.value = '';
  }
});
view.addEventListener('change', () => {
  if (lastResult) {
    render(lastResult);
    if (live.dataset.error !== 'true') announceComparison();
  }
});
component.addEventListener('change', syncCurrent);
mode.addEventListener('change', syncCurrent);
example.addEventListener('click', loadExample);
loadExample();
