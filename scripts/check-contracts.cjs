// The words Rust and the page say to each other: nothing else checks them, so a renamed one fails silently.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ui = read('ui/index.html');
const rust = Object.fromEntries(['main', 'change', 'menubar', 'tray', 'ics', 'mac', 'winget'].map(f => [f, read(`crates/octet/src/${f}.rs`)]));
const all = Object.values(rust).join('\n');
const names = (text, re) => [...new Set([...text.matchAll(re)].map(m => m[1]))].sort();
const has = (list, want, what) => { assert(want.length, `${what}: nothing found, the pattern is out of date`); for (const x of want) assert(list.includes(x), `${what}: ${x}`); };

// Commands: every one the page calls is registered.
const commands = rust.main.match(/generate_handler!\[([^\]]+)\]/)[1].split(',').map(s => s.trim());
has(commands, names(ui, /\b(?:invoke|net)\("(\w+)"/g), 'the page calls a command Rust does not register');

// Changes: every op the page sends is a Request.
const ops = names(rust.change.match(/pub enum Request \{([\s\S]*?)\n\}/)[1], /^ {4}([A-Z]\w*)/gm).map(s => s[0].toLowerCase() + s.slice(1));
has(ops, names(ui, /\bop: "(\w+)"/g), 'the page sends a change Rust does not know');

// A declined permission prompt, in the exact words Rust uses, is a "no", not a failure.
const said = names(all, /"(Cancelled[^"]*)"\.into\(\)/g);
assert.equal(said.length, 1, 'Windows and macOS say a declined prompt the same way');
const line = re => { const m = ui.match(re); assert(m, `Missing in the page: ${re}`); return m[0]; };
const ctx = vm.createContext({});
vm.runInContext(line(/^const cancelled = .*$/m) + line(/^const shareUnchanged = .*$/m), ctx);
assert.equal(vm.runInContext(`cancelled(${JSON.stringify(said[0])})`, ctx), true);
assert.equal(vm.runInContext('cancelled("Access is denied.")', ctx), false);
assert(!/=== "Cancelled"/.test(ui), 'ask cancelled(), the message carries a reason');
assert(ui.includes(`rej(${JSON.stringify(said[0])})`), 'the demo declines in the words the app uses');

// Share forgets its restore record only on errors that say nothing was touched: each must still be one Rust says.
for (const words of ['Sharing unchanged:', 'Cancelled:', 'Could not start the elevated helper', 'Could not prepare the change', 'Another change is still running']) {
  assert(all.includes(`"${words}`), `Rust no longer says: ${words}`);
  assert.equal(vm.runInContext(`shareUnchanged(${JSON.stringify(words)})`, ctx), true, words);
}

// The menu bar (macOS): update states the page can be in, actions the page handles, the same DNS presets.
const states = names(ui, /\bupd\.s = (?:r \? )?"([\w-]+)"/g);
has(states, names(rust.menubar.match(/match state\.as_str\(\) \{([\s\S]*?)\n    \}/)[1], /^ {8}"([\w-]+)" =>/gm), 'the menu shows an update state the page never enters');
const tray = ui.slice(ui.indexOf('listen("tray"'), ui.indexOf('$("s-upd-go").onclick'));
for (const id of ['settings', 'speed', 'update-download', 'update-restart', 'share-stopped']) {
  assert(rust.menubar.includes(`"${id}"`) && tray.includes(`a === "${id}"`), `tray action: ${id}`);
}
assert(rust.tray.includes('"profile"') && tray.includes('a?.profile'), 'tray action: profile');
const menu = [...rust.menubar.matchAll(/^ {4}\("(\w+)", "([\d.]+)", "([\d.]+)"\)/gm)].map(m => m.slice(1).join());
const page = [...ui.matchAll(/\{ name: "(\w+)", logo: "\w+", ips: \["([\d.]+)", "([\d.]+)"\]/g)].map(m => m.slice(1).join());
assert(menu.length && menu.join('|') === page.join('|'), `DNS presets differ: ${menu.join('|')} / ${page.join('|')}`);

// winget: the command the page gives when winget fails names the package Rust updates, where winget files it.
const id = rust.winget.match(/const ID: &str = "([^"]+)"/)[1];
assert.deepEqual(names(ui, /winget upgrade ([\w.-]+)/g), [id], 'the page names another winget package');
assert(rust.winget.includes(`\\Uninstall\\${id}_Microsoft.Winget.Source_`), 'the registry line is another package');
assert(rust.winget.includes(`/manifests/${id[0]}/${id.replace('.', '/')}"`), 'the list on GitHub is another package');

console.log('Contracts: commands, changes, declined prompt, Share errors, menu bar, DNS presets and winget passed');
