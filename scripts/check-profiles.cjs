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
{ // Bytes: UTF-8 with a BOM, UTF-16 and the Windows code page old INI files use
  const p = page();
  assert.equal(p.text([0xEF, 0xBB, 0xBF, 0x41]), 'A');
  assert.equal(p.text([0xFF, 0xFE, 0x0A, 0x0E]), '\u0E0A');
  assert.equal(p.text([0x5B, 0xE9, 0x5D]), '[é]');
}
console.log('Profiles: export, import, Simple IP Config, name clashes, bad files and encodings passed');
