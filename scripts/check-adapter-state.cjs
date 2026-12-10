// Runs the actual worktree UI functions with deferred reads and fake adapters.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '../ui/index.html'), 'utf8');
function section(start, end) {
  const from = ui.indexOf(start);
  const to = ui.indexOf(end, from);
  assert(from >= 0 && to > from, `Missing UI boundary: ${start}`);
  return ui.slice(from, to);
}

const source = section('async function reload()', 'const change =')
  + section('const keys = ', 'const okMetric = ');

function harness() {
  const reads = [];
  const state = vm.createContext({
    structuredClone, hidden: new Set(), adapters: [], sel: 0, draft: null, firstRead: null,
    invoke: command => {
      assert.equal(command, 'read_adapters');
      return new Promise(resolve => reads.push(resolve));
    },
    keep() {},
  });
  vm.runInContext(`const firstVisible = () => adapters.findIndex(a => !hidden.has(a.id));\n${source}`, state);
  return { state, read: reads, reload: () => vm.runInContext('reload()', state) };
}

const adapter = (id, cfg = {}) => ({ id, cfg: { ipAuto: true, dnsAuto: true, dns1: '8.8.8.8', dns2: '', register: true, ...cfg } });

async function main() {
  const { state, read, reload } = harness();
  const a = adapter('A'), b = adapter('B', { metric: '10' });
  state.adapters.push(a, b);
  const pending = reload();
  state.sel = 1;
  state.draft = vm.runInContext('structuredClone(cfgOf(adapters[sel]))', state);
  state.draft.register = false;
  read.shift()([adapter('B', { dnsAuto: false, dns1: '127.0.2.2', metric: '25' }), a]);
  assert.equal(await pending, true);
  assert.equal(state.adapters[state.sel].id, 'B');
  assert.equal(state.draft.dns1, '127.0.2.2');
  assert.equal(state.draft.metric, '25');
  assert.equal(vm.runInContext('changed().join(",")', state), 'register');

  const editing = reload();
  state.draft.dns1 = '9.9.9.9';
  read.shift()([a, adapter('B', { dnsAuto: false, dns1: '127.0.2.3', metric: '25' })]);
  assert.equal(await editing, true);
  assert.equal(state.draft.dns1, '9.9.9.9');
  assert.equal(state.adapters[state.sel].id, 'B');

  const missing = reload();
  read.shift()([a]);
  assert.equal(await missing, false);
  assert.equal(state.adapters[state.sel].id, 'A');

  // Windows reports Manual while Cloudflare's local DNS proxy is in use.
  state.draft = vm.runInContext('structuredClone(cfgOf(adapters[sel]))', state);
  const warp = adapter('A', { dnsAuto: false, dns1: '127.0.2.2', dns2: '127.0.2.3' });
  const connected = reload();
  read.shift()([warp]);
  assert.equal(await connected, true);
  assert.equal(state.draft.dnsAuto, true);
  assert.equal(state.draft.dns1, '127.0.2.2');
  assert.equal(warp.cfg.dnsAuto, false); // Keep the actual OS configuration for Share restore.
  assert.equal(vm.runInContext('changed().join(",")', state), '');
  state.draft.dnsAuto = false;
  state.draft.dns1 = '9.9.9.9';
  assert.equal(vm.runInContext('changed().join(",")', state), 'dnsAuto,dns1');
  state.draft = vm.runInContext('structuredClone(cfgOf(adapters[sel]))', state);
  assert.equal(state.draft.dnsAuto, true);
  const disconnected = reload();
  read.shift()([a]);
  assert.equal(await disconnected, true);
  assert.equal(state.draft.dns1, '8.8.8.8');
  assert.equal(vm.runInContext('changed().join(",")', state), '');
  const manual = reload();
  read.shift()([adapter('A', { dnsAuto: false, dns1: '127.0.2.2', dns2: '9.9.9.9' })]);
  assert.equal(await manual, true);
  assert.equal(state.draft.dnsAuto, false);
  console.log('Adapter state: selection race, DNS reconciliation, manual edit and removal passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
