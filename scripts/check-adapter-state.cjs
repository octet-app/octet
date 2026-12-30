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

const source = section('let adapterReadTail = null;', 'const change =')
  + section('const keys = ', 'const okMetric = ');

// How a failed change is said; a declined permission prompt is a "no", not an error.
const declining = 'let unseen = false;\n' + section('const cancelled =', '// A change that needs admin rights');

function harness() {
  const reads = [];
  const state = vm.createContext({
    structuredClone, hidden: new Set(), adapters: [], sel: 0, draft: null, firstRead: null,
    invoke: command => {
      assert.equal(command, 'read_adapters');
      return new Promise((resolve, reject) => reads.push(Object.assign(resolve, { reject })));
    },
    keep() {},
  });
  vm.runInContext(`const firstVisible = () => adapters.findIndex(a => !hidden.has(a.id));\n${source}`, state);
  return { state, read: reads, reload: () => vm.runInContext('reload()', state) };
}

const adapter = (id, cfg = {}) => ({ id, cfg: { ipAuto: true, dnsAuto: true, dns1: '8.8.8.8', dns2: '', register: true, ...cfg } });

async function checkShareRecovery() {
  const store = new Map(), writes = [], button = {};
  const src = { id: 'src', index: 1, name: 'Uplink', cfg: {} };
  const dst = { id: 'dst', index: 2, name: 'LAN', cfg: { address: '10.0.0.2', metric: '12' } };
  let problem = '', storageAvailable = true;
  const noop = () => {};
  const ctx = vm.createContext({
    adapters: [src, dst], sel: 1, busyNow: false, tauri: true, mac: false, OS: 'Windows',
    shFrom: src.id, shScope: '192.168.1.1', shNote: '', shMndp: [], shDevs: [],
    $: () => button, L: en => en, net24: ip => ip.split('.').slice(0, 3).join('.'),
    ownsIp: () => true, pref: k => store.get(k) || null, forget: k => store.delete(k),
    keep: (k, v) => { if (storageAvailable) store.set(k, v); },
    change: async req => { writes.push(req); if (problem) throw problem; }, cfgOf: a => a.cfg,
    renderShare: noop, renderAdapter: noop, renderList: noop, shSay: noop, lock: noop,
    say: noop, setTimeout: noop, readMacShare: noop, reload: async () => {},
  });
  vm.runInContext(declining + section('const sharing =', '// The Share state') + section('function shareMode(a)', '// macOS gives')
    + section('$("share-go").onclick =', '// A dial-up link'), ctx);
  const record = () => JSON.parse(store.get('octet-share') || 'null');
  storageAvailable = false;
  await button.onclick();
  assert.equal(writes.length, 0, 'no network change before saving the snapshot');
  storageAvailable = true;
  for (problem of ['Cancelled: administrator permission was not given', 'Sharing unchanged: role conflict']) {
    await button.onclick();
    assert.equal(record(), null);
  }
  problem = 'Could not change sharing on LAN';
  await button.onclick();
  assert.equal(record().recovery, true);
  assert.equal(record().cfg.address, dst.cfg.address);
  assert.equal(vm.runInContext('shareMode(adapters[sel]).mode', ctx), 'recover');
  ctx.adapters[0] = { ...src, id: 'replacement' };
  const before = writes.length;
  await button.onclick();
  assert.equal(writes.length, before, 'refuse a replacement that reused the index');
  ctx.adapters[0] = { ...src, index: 5 };
  await button.onclick();
  assert.equal(record().recovery, true, 'failed restore can be retried');
  problem = '';
  await button.onclick();
  assert.equal(writes.at(-1).public, 5);
  assert.equal(writes.at(-1).restore.index, dst.index);
  assert.deepEqual(Array.from(writes.at(-1).identities), [src.id, dst.id]);
  assert.equal(record(), null);
}

async function checkLeaseCycle() {
  const calls = [], states = [], writes = [], sent = [];
  let timer;
  const state = vm.createContext({
    adapters: [{ id: 'A', index: 1, name: 'A' }], sel: 0, tauri: true, mac: false, draft: {},
    change: req => { calls.push(req.op); sent.push(req); return new Promise((resolve, reject) => writes.push(Object.assign(resolve, { reject }))); },
    reload: async () => { state.adapters = []; state.sel = -1; return false; },
    renderList() {}, renderAdapter() { state.draft = null; },
    setTimeout: callback => { timer = callback; }, clearTimeout() {}, lock: busy => states.push(busy),
    L: en => en, say: msg => calls.push(msg),
  });
  vm.runInContext(declining + section('async function leaseAction(act)', '// ---------- row buttons'), state);
  const work = vm.runInContext('leaseAction("cycle")', state);
  timer();
  assert.deepEqual(states, [true]);
  assert.deepEqual(calls, ['Renewing lease…', 'renew', 'Still waiting for DHCP…']);
  // One request, one permission prompt: a No between a release and its renew would leave the PC with no address.
  assert.equal(sent[0].cycle, true);
  writes.shift()();
  await work;
  assert.equal(sent.length, 1);
  assert.deepEqual(states, [true, false]);
  assert.equal(state.draft, null);
  assert.equal(calls.at(-1), 'Still waiting for DHCP…'); // no success message on the replacement view
  state.adapters = [{ id: 'A', index: 1, name: 'A' }]; state.sel = 0;
  const no = vm.runInContext('leaseAction("renew")', state);
  writes.shift().reject('Cancelled: administrator permission was not given');
  await no;
  assert.equal(calls.at(-1), 'Permission declined, nothing changed');
}

// Windows reports a change while something else holds the page: the read waits its turn instead of being dropped.
async function checkBlockedRefresh() {
  let timer, reads = 0, dialog = true;
  const heard = {}, noop = () => {}, button = { classList: { contains: () => false, add: noop, remove: noop } };
  const ctx = vm.createContext({
    $: () => button, document: { querySelector: () => dialog }, busyNow: true, adapters: [], sel: -1, draft: null,
    tauri: { event: { listen: (name, f) => { heard[name] = f; } } }, addEventListener: noop, clearTimeout: () => { timer = null; },
    setTimeout: (f, ms, ...args) => { timer = () => f(...args); }, reload: async () => { reads++; }, vpnRead: noop,
    renderList: noop, renderAdapter: noop, iconNow: noop, say: noop, L: en => en,
  });
  vm.runInContext(section('let lastRead = Date.now()', 'const tools = $("tools");'), ctx);
  const tick = () => { const f = timer; timer = null; f(); };
  heard['net-changed']();
  tick(); assert.equal(reads, 0); assert(timer, 'a change under a lock is read later');
  ctx.busyNow = false;
  tick(); assert.equal(reads, 0); assert(timer, 'and one under an open question');
  dialog = null;
  tick(); assert.equal(reads, 1); assert.equal(timer, null, 'read once, then quiet');
  ctx.busyNow = true; button.onclick();
  assert.equal(timer, null, 'a click on a busy page asks for nothing later');
}

// Feedback: what is typed while a message is on its way is the next message, not part of the one just sent.
async function checkFeedback() {
  const els = {}, el = id => els[id] ??= { dataset: {}, value: '', firstChild: {} };
  let answer;
  const ctx = vm.createContext({
    $: el, tauri: true, L: en => en, roll() {}, popIcon() {},
    document: { querySelector: () => ({ value: 'idea' }), querySelectorAll: () => [] },
    invoke: () => new Promise((resolve, reject) => { answer = { resolve, reject }; }),
  });
  vm.runInContext(section('let fbState = "idle";', '$("s-mem-clear").onclick'), ctx);
  const send = async (typed, end) => { const sent = el('fb-send').onclick(); if (typed) el('fb-text').value = typed; end(); await sent; };
  el('fb-text').value = 'First message';
  await send('', () => answer.reject('No connection'));
  assert.equal(el('fb-text').value, 'First message', 'a failure keeps the text');
  await send('', () => answer.resolve(7));
  assert.equal(el('fb-text').value, '');
  el('fb-text').value = 'Second message';
  await send('Third message', () => answer.resolve(8));
  assert.equal(el('fb-text').value, 'Third message');
  assert.equal(vm.runInContext('fbState', ctx), 8);
}

// Apply with an address another adapter of this PC has (a cable that is out answers no ARP).
async function checkOwnAddress() {
  const btn = { classList: { add() {} } }, asked = [], writes = [], flags = [];
  const lan = { id: 'lan', index: 1, name: 'Ethernet', mac: 'AA', state: 'up', cfg: { address: '10.0.0.5', gateway: '' } };
  const usb = { id: 'usb', index: 2, name: 'USB LAN', mac: 'BB', state: 'down', cfg: { address: '10.0.0.9' }, extraIps: ['10.0.0.10'] };
  let yes = false, arp = null;
  const noop = () => {};
  const ctx = vm.createContext({
    structuredClone, adapters: [lan, usb], sel: 0, busyNow: false, applies: 0, draft: null, fields: { address: {} }, PROXY_PORTS: [],
    $: () => btn, L: en => en, validIp: ip => !!ip, changed: () => ['address'], rowsOf: () => [], precheck: () => null, cfgOf: a => a.cfg,
    clearMsgs: noop, lock: noop, say: noop, iconNow: noop, setTimeout: noop, maker: async () => null,
    net: async cmd => cmd === 'who_has' ? arp : null,
    ask: async (title, ok, icon, more, facts) => { asked.push(JSON.stringify([title, more, facts])); return yes; },
    flag: (field, text) => flags.push(text), change: req => { writes.push(req); return new Promise(noop); },
  });
  vm.runInContext(section('const ownsIp =', '\n') + '\n' + section('$("apply").onclick =', '// Refresh: spinner and skeleton rows'), ctx);
  const apply = address => { asked.length = flags.length = writes.length = 0; ctx.draft = { ipAuto: false, address }; return btn.onclick(); };
  for (const ip of ['10.0.0.9', '10.0.0.10']) {
    await apply(ip);
    assert.equal(asked.length, 1, `${ip} is on another adapter of this PC: ask first`);
    assert.match(asked[0], /USB LAN/);
    assert.match(flags[0], /USB LAN/);
    assert.equal(writes.length, 0, 'a "no" writes nothing');
  }
  yes = true; arp = 'BB';
  await apply('10.0.0.9');
  assert.equal(asked.length, 1, "this PC's own ARP answer is not another device");
  assert.equal(writes.length, 1);
  arp = 'CC';
  await apply('10.0.0.9');
  assert.equal(asked.length, 2, 'a device on the network is still asked about');
  arp = null;
  await apply('10.0.0.77');
  assert.equal(asked.length, 0, 'a free address asks nothing');
  assert.equal(writes.length, 1);
}

async function main() {
  await checkShareRecovery();
  await checkBlockedRefresh();
  await checkFeedback();
  await checkOwnAddress();
  const queued = harness();
  queued.state.adapters.push(adapter('A'));
  const refresh = queued.reload(), readback = queued.reload();
  assert.equal(queued.read.length, 1, 'post-write readback overlapped an earlier refresh');
  queued.read.shift()([adapter('A', { metric: '10' })]);
  await refresh;
  assert.equal(queued.read.length, 1, 'readback must request its own snapshot');
  queued.read.shift()([adapter('A', { metric: '20' })]);
  await readback;
  assert.equal(queued.state.adapters[0].cfg.metric, '20');
  const failed = queued.reload(), retry = queued.reload();
  queued.read.shift().reject(new Error('read failed'));
  await assert.rejects(failed, /read failed/);
  queued.read.shift()([adapter('A')]);
  await retry;
  const share = vm.createContext({ mac: true, macShare: { on: true, public: 1, private: [2] }, sharing: () => null });
  vm.runInContext(section('function shareMode(a)', '// macOS gives this Mac'), share);
  const mode = () => share.shareMode({ id: 'A', index: 2 }).mode;
  assert.equal(mode(), 'external');
  share.sharing = () => ({ id: 'A', index: 2, pub: 1 });
  assert.equal(mode(), 'on');
  share.macShare.private.push(3);
  assert.equal(mode(), 'external');
  share.macShare = { on: true, public: 4, private: [2] };
  assert.equal(mode(), 'external');
  share.macShare.on = false;
  assert.equal(mode(), 'gone');
  await checkLeaseCycle();
  const { state, read, reload } = harness();
  const a = adapter('A'), b = adapter('B', { metric: '10' });
  state.adapters.push(a, b);
  // The delayed post-Apply read starts on A. While it is pending the user selects and edits B.
  Object.assign(state, { tauri: true, here: () => false, renderList() {},
    renderAdapter: () => { state.draft = vm.runInContext('structuredClone(cfgOf(adapters[sel]))', state); } });
  const postApplyRead = section('// The form is open again by now:', '// A reload makes new adapter objects');
  const postApply = vm.runInContext('(async () => {\n' + postApplyRead + '})()', state);
  state.sel = 1;
  state.renderAdapter();
  state.draft.register = false;
  read.shift()([a, b]);
  await postApply;
  assert.equal(state.draft.register, false, 'post-Apply read discarded edits on B');
  state.sel = 0;
  state.renderAdapter();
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
  console.log('Adapter state: read ordering and recovery, selection, post-Apply edits, DNS, Share, DHCP, own addresses, blocked refresh and feedback passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
