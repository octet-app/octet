// Exercise the WebView workflows with mocked DOM nodes, timers and network replies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = fs.readFileSync(path.join(__dirname, '../ui/index.html'), 'utf8');
function section(start, end) {
  const from = ui.indexOf(start);
  const to = ui.indexOf(end, from);
  assert(from >= 0 && to > from, start);
  return ui.slice(from, to);
}
const adapter = id => ({ id, state: 'up', cfg: { address: '192.0.2.40', gateway: '192.0.2.1' } });
const noop = () => {};
const el = { classList: { toggle: noop, remove: noop }, querySelector: () => ({}) };
const pending = () => new Promise(noop);

async function checkPing() {
  const a = adapter('A'), reads = [];
  const rows = Array.from({ length: 3 }, () => ({ el, f: { set: noop } }));
  const state = vm.createContext({
    adapters: [a], sel: 0, hidden: new Set(), probe: { rows, key: '', own: '', pick: 0 },
    inTray: false, page: 'probe', document: {}, validIp: Boolean, placeThumb: noop,
    fillChip: (r, target) => Object.assign(r, { target, got: [], pts: [] }),
    paintProbe: noop, setTimeout: noop, clock: () => 0, SLOTS: 12,
    net: (_, args) => new Promise(resolve => reads.push({ args, resolve })),
  });
  vm.runInContext(section('function probeBuild()', 'function placeThumb'), state);
  const tick = vm.runInContext('probeTick()', state);
  assert.equal(reads[0].args.source, '192.0.2.40');
  a.cfg.address = '192.0.2.41';
  vm.runInContext('probeBuild()', state);
  a.cfg.address = '192.0.2.40';
  vm.runInContext('probeBuild()', state);
  reads[0].resolve({ ms: 5 });
  await tick;
  assert.equal(rows[0].got.length, 0, 'old sample survived a source change');
  state.hidden.add(a.id);
  await vm.runInContext('probeTick()', state);
  state.adapters.length = 0;
  await vm.runInContext('probeTick()', state);
  assert.equal(reads.length, 1, 'tick sent a probe without a visible adapter');
}

function checkScan() {
  const a = adapter('A');
  const state = vm.createContext({
    adapters: [a], sel: 0, hidden: new Set(), prefix: 24, MAXB: 4,
    scan: { run: 0, blocks: [], cells: [] }, $: () => el, validIp: Boolean,
    scanBasis(a) { return { ip: a.cfg.address, src: a.cfg.address, prefix: state.prefix, off: false }; },
    scanBase: () => '192.0.2', ipNum: ip => ip.split('.').reduce((n, v) => n * 256 + Number(v), 0),
    L: en => en, scanWait: 0, clearTimeout: noop, scanChips: noop, scanTell: noop,
    setScanPicks: noop, scanMenu: noop, scanMap: noop, scanGo: noop, scanSpy: noop, scanCur: noop,
    requestAnimationFrame: noop, performance, scanAsk: pending, tauri: false,
  });
  vm.runInContext(section('function scanStart(', '// Keyboard: the grid'), state);
  state.scan.at4 = i => state.scan.starts[0] + i;
  const start = () => vm.runInContext('scanStart()', state);
  start();
  start();
  assert.equal(state.scan.run, 1, 'a repeated refresh restarted an identical sweep');
  assert.equal(state.scan.edge(127), '');
  state.prefix = 25;
  start();
  assert.equal(state.scan.edge(127), 'bc');
  assert.equal(state.scan.edge(130), 'out');
  state.adapters[0] = adapter('B');
  start();
  assert.equal(state.scan.run, 3, 'another adapter reused the same-address grid');
  state.adapters[0].cfg.gateway = '192.0.2.2';
  start();
  assert.equal(state.scan.run, 4);
}

async function checkPicker(dismiss) {
  const reads = [], actions = [], a = adapter('A');
  const state = vm.createContext({
    adapters: [a], sel: 0, page: 'scan', open: true, a,
    btn: { isConnected: true, children: [{}, {}] }, L: en => en,
    $: () => ({ classList: { contains: () => state.open }, querySelector: () => null }),
    net: () => new Promise(resolve => reads.push(resolve)), foundAll: () => ({}), foundKey: a => a.id,
    keep: () => actions.push('save'), setScanPicks: open => actions.push(open), scanRanges: () => [],
  });
  vm.runInContext(section('async function findNets(', '$("scan-pick").onclick'), state);
  const work = vm.runInContext('findNets(a, btn)', state);
  assert(reads.length > 0);
  dismiss(state);
  reads.forEach(resolve => resolve(null));
  await work;
  assert.deepEqual(actions, [], 'stale search saved partial results or reopened its menu');
}

async function main() {
  await checkPing();
  checkScan();
  await checkPicker(state => { state.open = false; });
  await checkPicker(state => { state.adapters[0] = adapter('B'); });
  await checkPicker(state => { state.btn.isConnected = false; });
  // The same slot now has a free-address menu. Its previous host result must leave it alone.
  const cell = {}, menu = { firstChild: { append: noop }, contains: () => false };
  const ports = vm.createContext({
    $: () => menu, adapters: [adapter('A')], sel: 0, scan: { hosts: {}, menu: 12 },
    document: { createElement: () => ({ dataset: {} }) }, L: en => en, PORTS: [[80, 'HTTP']],
    net: async () => ({ open: 5 }), cell,
  });
  vm.runInContext(section('async function scanPorts(', 'const openDevice'), ports);
  await vm.runInContext('scanPorts(12, cell, "192.0.2.12")', ports);
  console.log('Diagnostic state: Ping source and removal, Scan identity and prefix, stale pickers and port results passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
