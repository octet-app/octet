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

// Issue #17: a VPN adapter holds a single address (/32), and a range behind a VPN has to leave through the VPN.
async function checkScanVpn() {
  const make = (id, name, address, subnet, more = {}) => ({ id, name, desc: '', state: 'up', cfg: { address, subnet, gateway: '' }, ...more });
  const wifi = make('W', 'Wi-Fi', '192.168.60.100', '255.255.255.0'), tun = make('T', 'WireGuard Tunnel', '10.8.0.2', '255.255.255.255');
  const dial = make('P', 'Head office', '10.9.0.7', '255.255.255.255', { ppp: true }), lan = make('E', 'Ethernet', '172.16.0.5', '255.255.255.0');
  wifi.cfg.gateway = '192.168.60.1';
  async function sweep(sel, pick, routed) {
    const asked = [], routes = [];
    const cell = () => ({ classList: { add: noop }, dataset: {}, removeAttribute: noop });
    const state = vm.createContext({
      adapters: [wifi, tun, dial, lan], sel, hidden: new Set(), MAXB: 4, $: () => el, L: en => en,
      scan: { run: 0, blocks: [], cells: Array.from({ length: 1024 }, cell), pick, pickFor: [wifi, tun, dial, lan][sel].id },
      scanWait: 0, clearTimeout: noop, scanChips: noop, scanTell: noop, setScanPicks: noop, scanMenu: noop, scanMap: noop,
      scanGo: noop, scanSpy: noop, scanCur: noop, requestAnimationFrame: noop, performance, tauri: true, PROXY_PORTS: [], seenLoad: () => ({ ips: {} }),
      net: async (cmd, args) => {
        if (cmd === 'route_source') { routes.push(args.address); return routed; }
        if (cmd === 'vpn_ranges') return [];
        asked.push(args); return args.address.endsWith('.77') ? { mac: null, vendor: null, ms: 40 } : null;
      },
    });
    vm.runInContext(section('function kind(a)', 'const kindIcon') + section('const ipNum =', '// Windows times')
      + section('const validIp =', '\n') + section('const inNet =', '\n') + section('const masks =', 'function ipField')
      + section('const netOf =', '// Is this address') + 'const numIp = n => [24, 16, 8, 0].map(b => (n >>> b) & 255).join(".");'
      + section('scan.at4 =', 'scan.has') + section('const ownsIp =', '// Addresses seen') + section('function scanStart(', '// Keyboard: the grid'), state);
    vm.runInContext('scanStart()', state);
    await new Promise(resolve => setTimeout(resolve, 20));
    const calls = asked.filter(x => x.address !== wifi.cfg.gateway);
    return { asked: [...new Map(calls.map(x => [x.address, x])).values()], calls, routes, scan: state.scan };
  }
  const range = (ip, pin) => ({ ip, prefix: 24, pin });
  let r = await sweep(1, null, '10.8.0.2');
  assert.equal(r.asked.length, 254, 'a /32 VPN adapter scans the /24 around its address');
  assert(r.asked.every(x => x.source === '10.8.0.2'));
  assert.equal(r.scan.off, true, 'a tunnel has no ARP: silence there is not a free address');
  for (const via of ['10.8.0.2', '10.9.0.7', '10.66.0.9']) {   // a named VPN, a dial-up VPN, one Octet doesn't list
    r = await sweep(0, range('10.20.30.0'), via);
    assert.equal(r.asked.length, 254);
    assert(r.asked.every(x => x.source === via), 'a range routed into a VPN is asked through it: ' + via);
  }
  r = await sweep(0, range('172.16.0.0'), '172.16.0.5');
  assert(r.asked.length === 254 && r.asked.every(x => x.source === '192.168.60.100'), 'another ordinary adapter never takes over the selected one');
  r = await sweep(0, range('192.168.9.0', true), '10.8.0.2');
  assert(r.asked.every(x => x.source === '192.168.60.100'), 'a network found past the router is asked the way it was found');
  r = await sweep(0, { ip: '192.168.60.0', prefix: 24, vpn: '10.77.0.5' }, '192.168.60.100');
  assert.equal(r.scan.off, true);
  assert(r.asked.length === 253 && r.asked.every(x => x.source === '10.77.0.5'), 'a VPN range from the list goes through the VPN, even when this LAN has the same numbers');
  assert.equal(r.routes.length, 0);
  r = await sweep(0, null, '10.8.0.2');
  assert.equal(r.routes.length, 0, "the adapter's own subnet never asks for a route");
  assert(r.asked.length === 253 && r.asked.every(x => x.source === '192.168.60.100'));
  assert.equal(r.calls.length, 253, 'on the LAN itself, ARP answers: one ask each');
  // The far router drops the first ping while it looks up the MAC, so silence past it is asked about twice.
  r = await sweep(1, null, '10.8.0.2');
  assert.equal(r.calls.length, 253 * 2 + 1, 'behind a VPN: silent ones twice, the one that answered once');
}

// The ranges a connected VPN carries join the Scan list, and leave it with the VPN.
async function checkVpnRanges() {
  let list = [
    { name: 'Wi-Fi', desc: 'Qualcomm', source: '192.168.60.100', ip: '192.168.60.0', prefix: 24, tunnel: false },
    { name: 'Office VPN', desc: 'Office VPN', source: '10.77.0.5', ip: '192.168.60.0', prefix: 24, tunnel: true },
    { name: 'OpenVPN', desc: 'TAP-Windows Adapter V9', source: '10.8.0.6', ip: '10.8.0.0', prefix: 24, tunnel: false },
  ], starts = 0;
  const state = vm.createContext({ scan: { pick: null }, page: 'scan', scanStart: () => starts++, net: async () => list });
  vm.runInContext(section('function kind(a)', 'const kindIcon') + section('let vpns =', '// End of vpnRead'), state);
  const read = () => vm.runInContext('vpnRead()', state), names = () => vm.runInContext('vpns.map(v => v.name).join()', state);
  await read();
  assert.equal(names(), 'Office VPN,OpenVPN', 'only VPNs, whether by type or by name');
  state.scan.pick = { ip: '192.168.60.0', prefix: 24, vpn: '10.77.0.5' };
  await read();
  assert.equal(starts, 0, 'a VPN still up keeps its scan');
  list = [];
  await read();
  assert.equal(state.scan.pick, null, 'the VPN is gone: back to the adapter\'s own range');
  assert.equal(starts, 1);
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
  await checkScanVpn();
  await checkVpnRanges();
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
  console.log('Diagnostic state: Ping source and removal, Scan identity, prefix and VPN routes, stale pickers and port results passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
