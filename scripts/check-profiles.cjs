// Profiles moved between PCs: Octet's own file out and in, and Simple IP Config's profiles.ini in.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '../ui/index.html'), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const from = ui.indexOf(start), to = ui.indexOf(end, from);
  assert(from >= 0 && to > from, `Missing UI boundary: ${start}`);
  return ui.slice(from, to);
}
const line = start => section(start, '\n') + '\n';

function page() {
  const store = new Map();
  const ctx = vm.createContext({ structuredClone, TextDecoder, t: k => k, lang: 'en', pref: k => store.get(k) ?? null, keep: (k, v) => store.set(k, v), adapters: [], sel: 0, draft: null });
  vm.runInContext(section('const masks =', '\nfunction ipField(') + line('const ipNum =') + line('const same =') + line('const okMetric =')
    + section('const validIp =', 'const keys =') + section('// IP profiles: a named', '// ---- Switch port'), ctx);
  const plain = v => JSON.parse(JSON.stringify(v));
  return { read: text => plain(ctx.profileImport(text)), text: b => ctx.profileText(Uint8Array.from(b)), file: () => vm.runInContext('profileFile()', ctx),
    save: (n, c) => ctx.profileSave(n, c), list: () => plain(vm.runInContext('profiles()', ctx)), names: () => vm.runInContext('profiles().map(p => p.name).join("|")', ctx) };
}

// As Simple IP Config 2.9 writes it (_Profile_getSectionStr, iniNameEncode).
const ini = (name, o = {}) => `[${name}]\r\n` + Object.entries({ IpAuto: 'false', IpAddress: '192.168.1.50', IpSubnet: '255.255.255.0', IpGateway: '192.168.1.1', DnsAuto: 'false',
  IpDnsPref: '1.1.1.1', IpDnsAlt: '', RegisterDns: 'false', AdapterName: 'Ethernet', Memo: 'rack 2{crlf}port 4', ...o }).map(([k, v]) => `${k}=${v}\r\n`).join('');
const options = '[Options]\r\nVersion=2.9.7\r\nStartupAdapter=Ethernet\r\n';
const cfg = { ipAuto: false, address: '10.0.0.5', subnet: '255.255.255.0', gateway: '10.0.0.1', gwMetric: '', extra: [{ address: '10.1.0.5', subnet: '255.255.0.0' }], gws: [{ gateway: '10.0.0.2', metric: '20' }], dnsAuto: false, dns1: '1.1.1.1', dns2: '' };

{ // Simple IP Config
  const p = page();
  assert.deepEqual(p.read(options + ini('PLC {lb}line 2{rb}') + ini('Home', { IpAuto: 'true', DnsAuto: 'true', IpAddress: '', IpSubnet: '', IpGateway: '', IpDnsPref: '' })), { added: 2, same: 0, bad: [] });
  assert.equal(p.names(), 'Home|PLC [line 2]');
  const [home, plc] = p.list();
  assert.equal(home.cfg.ipAuto && home.cfg.dnsAuto, true);
  assert.deepEqual(plc.cfg, { ipAuto: false, address: '192.168.1.50', subnet: '255.255.255.0', gateway: '192.168.1.1', gwMetric: '', extra: [], gws: [], dnsAuto: false, dns1: '1.1.1.1', dns2: '' });
}
{ // Empty fields as zeros or dots are empty, not an address
  const p = page();
  p.read(ini('Bench', { IpGateway: '0.0.0.0', IpDnsPref: '...' }));
  assert.equal(p.list()[0].cfg.gateway + p.list()[0].cfg.dns1, '');
}
{ // Bad ones are left out by name, the rest go in
  const p = page();
  assert.deepEqual(p.read(ini('Good') + ini('Typo', { IpAddress: '192.168.1.500' }) + ini('No mask', { IpSubnet: '255.0.255.0' }) + '[Not a profile]\r\nx=1\r\n'), { added: 1, same: 0, bad: ['Typo', 'No mask', 'Not a profile'] });
  assert.equal(p.names(), 'Good');
}
{ // A static IP never takes DNS from DHCP (Rust refuses it)
  const p = page();
  p.read(ini('Static', { DnsAuto: 'true' }));
  assert.equal(p.list()[0].cfg.dnsAuto, false);
}
{ // Out and in again
  const a = page(), b = page();
  a.save('Site ช่าง', cfg); a.save('DHCP', { ...cfg, ipAuto: true, dnsAuto: true, extra: [], gws: [] });
  assert.deepEqual(b.read(a.file()), { added: 2, same: 0, bad: [] });
  assert.deepEqual(b.list(), a.list());
  assert.deepEqual(b.read(a.file()), { added: 0, same: 2, bad: [] }, 'the same file twice adds nothing');
}
{ // Same name, other values: both stay, and only once
  const p = page(), q = page();
  p.save('Office', cfg); q.save('office', { ...cfg, address: '10.0.0.9' });
  assert.equal(p.read(q.file()).added, 1);
  assert.equal(p.names(), 'Office|office (2)');
  assert.equal(p.list()[0].cfg.address, '10.0.0.5', 'the one here is not touched');
  assert.equal(p.read(q.file()).same, 1);
}
{ // Not a profile file: nothing changes
  const p = page();
  p.save('Office', cfg);
  for (const text of ['', 'hello', '{', '{}', '[1,2]', '{"profiles":[]}', options]) assert.equal(p.read(text), null, text);
  assert.deepEqual(p.read('{"profiles":[null,5,{"name":"x"},{"name":"y","cfg":{"ipAuto":false,"address":{},"extra":"no"}}]}'), { added: 0, same: 0, bad: ['?', '?', 'x', 'y'] });
  assert.equal(p.names(), 'Office');
}
{ // A name is one line: it goes on a menu, a file and a command line
  const p = page();
  p.read('{"profiles":[{"name":"a\\n\\u0000b","cfg":{"ipAuto":true,"dnsAuto":true}}]}');
  assert.equal(p.names(), 'a b');
}
{ // Bytes: UTF-8 with a BOM, UTF-16 and the Windows code page old INI files use
  const p = page();
  assert.equal(p.text([0xEF, 0xBB, 0xBF, 0x41]), 'A');
  assert.equal(p.text([0xFF, 0xFE, 0x0A, 0x0E]), '\u0E0A');
  assert.equal(p.text([0x5B, 0xE9, 0x5D]), '[é]');
}
// A profile picked in the tray: the page applies it, and the window comes up only to ask or to say what failed.
async function checkTray() {
  const lan = { id: 'lan', name: 'Ethernet', desc: '', state: 'down', cfg: { ipAuto: true, dnsAuto: true } };
  const wifi = { id: 'wifi', name: 'Wi-Fi', desc: '', state: 'up', cfg: { ...cfg } };
  const off = { id: 'off', name: 'Ethernet 2', desc: '', state: 'disabled', cfg: { ipAuto: true, dnsAuto: true } };
  const vm2 = { id: 'v', name: 'vEthernet', desc: 'Hyper-V', state: 'up', cfg: { ipAuto: true, dnsAuto: true } };
  const sent = [], said = [], calls = [];
  let edits = [], wrong = [], saved = [{ name: 'Office', cfg }];
  const ctx = vm.createContext({
    adapters: [wifi, lan, off, vm2], sel: 0, busyNow: false, hidden: new Set(), tauri: true, mac: false, page: 'scan', L: en => en, cfgOf: a => a.cfg,
    profiles: () => saved, pfMatch: c => c.address === cfg.address ? 'Office' : '', changed: () => edits, problems: () => wrong,
    select: async i => { ctx.sel = i; }, pfPick: p => { edits = same(p.cfg, ctx.adapters[ctx.sel].cfg) ? [] : ['address']; },
    $: () => ({ onclick: () => { sent.push(ctx.adapters[ctx.sel].id); edits = []; } }), say: (text, kind) => said.push([text, kind]),
    invoke: async (cmd, args) => { calls.push(cmd); ctx.told = args; }, document: { querySelector: () => null }, showPage: p => { ctx.page = p; },
    settingsOpen: () => false, speedOpen: () => false,
  });
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  vm.runInContext(line('let unseen =') + section('function kind(a)', '\n}\n') + '\n}\n' + section('// ---- Profiles from outside', '// ---- end of profiles from outside'), ctx);
  const pick = async (id, name) => { sent.length = said.length = calls.length = 0; await ctx.pfApply(id, name); return calls.includes('show_window'); };

  ctx.trayTell();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.told)), { profiles: ['Office'], adapters: [{ id: 'wifi', name: 'Wi-Fi', now: 'Office' }, { id: 'lan', name: 'Ethernet', now: '' }] },
    'only cards that can take one, each with what it has now');
  calls.length = 0; ctx.trayTell();
  assert.equal(calls.length, 0, 'the same menu is not built twice');
  await ctx.pfApply('wifi', 'Office');
  assert.deepEqual(calls, ['tray_profiles'], 'but after a pick it is: Windows turns the tick of the picked item by itself');

  assert.equal(await pick('lan', 'Office'), false, 'no window for a plain change');
  assert.deepEqual(sent, ['lan']);
  assert.equal(ctx.page, 'ip');
  assert.equal(vm.runInContext('unseen', ctx), true, 'a question or a failure from here on brings the window up');
  assert.equal(await pick('wifi', 'Office'), false);
  assert.deepEqual(sent, [], 'already so: nothing to do');

  // From a desktop shortcut: the same, but an Octet that is already administrator only fills the form.
  let left = ['lan', 'Office', false];
  ctx.invoke = async cmd => { calls.push(cmd); if (cmd === 'launch_pick') { const x = left; left = null; return x; } };
  const launch = async () => { sent.length = said.length = calls.length = 0; edits = []; await ctx.pfLaunch(); return calls.includes('show_window'); };
  assert.equal(await launch(), false);
  assert.deepEqual(sent, ['lan']);
  assert.equal(await launch(), false, 'a pick is taken once');
  assert.deepEqual(sent, []);
  left = ['lan', 'Office', true];
  assert.equal(await launch(), true, 'already administrator: nobody would be asked, so the window is');
  assert.deepEqual(sent, [], 'and nothing is applied');
  assert.deepEqual(edits, ['address'], 'the form is filled');
  edits = [];

  const refused = async (id, name, why) => { assert.equal(await pick(id, name), true, why); assert.deepEqual(sent, [], why); };
  await refused('gone', 'Office', 'an adapter that is not there');
  await refused('off', 'Office', 'a disabled adapter');
  await refused('lan', 'Deleted', 'a profile that is not there');
  edits = ['dns1'];
  await refused('lan', 'Office', 'edits not applied yet');
  assert.deepEqual(edits, ['dns1'], 'and they stay');
  edits = []; wrong = [['address']];
  await refused('lan', 'Office', 'values the form refuses');
  wrong = []; edits = []; ctx.busyNow = true;
  await refused('lan', 'Office', 'a change is running');
  ctx.busyNow = false; ctx.document.querySelector = () => ({});
  await refused('lan', 'Office', 'a question is up');

  // The permission prompt declined: the picked values go, or the next pick would find them as unapplied edits.
  Object.assign(ctx, { structuredClone, draft: { address: '1.2.3.4' }, renderForm() {} });
  vm.runInContext(section('const cancelled =', '// A change that needs admin rights') + 'unseen = true; failed("Cancelled: no");', ctx);
  assert.deepEqual(ctx.draft, ctx.adapters[ctx.sel].cfg);
  ctx.draft = { address: '1.2.3.4' };
  vm.runInContext('failed("Cancelled: no")', ctx);
  assert.equal(ctx.draft.address, '1.2.3.4', 'typed in the window: kept');
}

// Import's picker: on Windows it is Rust's, because WebView2 opens none while Octet runs as administrator.
async function checkPicker() {
  const said = [], taken = []; let clicks = 0, answer = null;
  const ctx = vm.createContext({ tauri: true, mac: false, L: en => en, Uint8Array, swEl: () => ({ click() { clicks++; } }), $: () => ({}), pfDraw() {},
    say: (text, kind) => said.push([text, kind]), profileText: b => String.fromCharCode(...b), profileImport: text => { taken.push(text); return text === 'ok' ? { added: 1, same: 0, bad: [] } : null; },
    invoke: async cmd => { assert.equal(cmd, 'open_profiles'); if (answer instanceof Error) throw answer.message; return answer; } });
  vm.runInContext(section('const pfFile =', '// ---- Profiles from outside'), ctx);
  const pick = async a => { answer = a; said.length = taken.length = clicks = 0; await ctx.pfPickFile(); };

  await pick(['profiles.ini', [111, 107]]);
  assert.deepEqual([taken, said, clicks], [['ok'], [['1 imported', 'ok']], 0]);
  await pick(null);
  assert.deepEqual([taken, said], [[], []], 'closed without a file');
  await pick(['big.json', new Array(1_000_001).fill(32)]);
  assert.deepEqual([taken, said], [[], [['No profiles in big.json', 'bad']]], 'too big to be one');
  await pick(new Error('Access is denied'));
  assert.deepEqual(said, [['Could not open the file: Access is denied', 'bad']]);
  ctx.mac = true;
  await pick(null);
  assert.equal(clicks, 1, 'elsewhere the page has its own');
}

checkTray().then(checkPicker).then(() => console.log('Profiles: export, import, Simple IP Config, name clashes, bad files and encodings, and picks from the tray and shortcuts passed'))
  .catch(e => { console.error(e); process.exitCode = 1; });
