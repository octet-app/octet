// Exercise the real update handler and tray routing with deferred IPC.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = fs.readFileSync(path.join(__dirname, '../ui/index.html'), 'utf8');
const from = ui.indexOf('const updWait =');
const to = ui.indexOf('function updMore()', from);
assert(from >= 0 && to > from, 'missing update handlers');

async function main() {
  const calls = [], events = {}, button = {}, phases = [];
  const upd = { s: 'idle', p: 0 };
  const context = vm.createContext({
    upd, updShow: () => phases.push(upd.s), keep() {},
    $: id => { assert.equal(id, 's-upd-go'); return button; },
    tauri: { event: { listen: (name, handle) => { events[name] = handle; } } },
    invoke: (command, args) => new Promise((resolve, reject) => calls.push({ command, args, resolve, reject })),
  });
  vm.runInContext(ui.slice(from, to), context);
  const request = command => {
    assert.equal(calls.length, 1);
    const call = calls.shift();
    assert.equal(call.command, command);
    return call;
  };
  const tray = payload => events.tray({ payload });
  const progress = payload => events['update-progress']({ payload });

  const failedCheck = button.onclick();
  request('update_check').reject(new Error('offline'));
  await failedCheck;
  assert.equal(upd.s, 'failed');
  const check = button.onclick();
  await button.onclick();
  request('update_check').resolve({ version: '1.2.3', notes: ['release note'] });
  await check;
  assert.equal(upd.s, 'new');

  tray('update-restart');
  assert.equal(calls.length, 0, 'stale tray restart must not download');
  const failedDownload = button.onclick();
  const download = request('update_install');
  assert.equal(download.args.version, '1.2.3');
  tray('update-download');
  assert.equal(calls.length, 0, 'download already pending');
  progress(0.5);
  assert.equal(upd.p, 0.5);
  download.reject(new Error('verification failed'));
  await failedDownload;
  assert.equal(upd.s, 'failed');
  assert.equal(upd.p, 0);

  // Installed with winget: the same steps, and a failure still knows it, for the "by hand" line under the row.
  const wingetCheck = button.onclick();
  request('update_check').resolve({ version: '1.2.3', notes: [], winget: true });
  await wingetCheck;
  assert.equal(upd.winget, true);
  const wingetInstall = button.onclick();
  const install = request('update_install');
  assert.equal(install.args.version, '1.2.3', 'the same command: Rust knows who installs');
  await button.onclick();
  assert.equal(calls.length, 0, 'winget already at work');
  install.reject('winget failed (0x8A150011)');
  await wingetInstall;
  assert.equal(upd.s, 'failed');
  assert.equal(upd.winget, true);

  const recheck = button.onclick();
  request('update_check').resolve({ version: '1.2.3', notes: ['release note'], winget: false });
  await recheck;
  assert.equal(upd.winget, false);
  tray('update-download');
  request('update_install').resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(upd.s, 'ready');
  tray('update-download');
  assert.equal(calls.length, 0, 'stale tray download must not restart');
  const restart = button.onclick();
  tray('update-restart');
  assert.equal(upd.s, 'restarting');
  request('update_restart').reject(new Error('could not launch'));
  await restart;
  assert.equal(upd.s, 'restart-failed');
  assert.equal(upd.v, '1.2.3');
  assert.equal(upd.err, 'Error: could not launch');
  progress(0.25);
  assert.equal(upd.p, 1);
  const retry = button.onclick();
  request('update_restart').resolve();
  await retry;
  assert.equal(upd.s, 'restarting', 'native success waits for exit');
  await button.onclick();
  assert.equal(calls.length, 0);
  assert(phases.includes('restart-failed'));

  for (const winget of [0, 4000]) {
    const demo = { s: 'idle', p: 0 }, demoButton = {};
    vm.runInNewContext(ui.slice(from, to), {
      tauri: null, upd: demo, demo: { winget }, updShow() {}, keep() {},
      $: () => demoButton, setTimeout: work => work(),
    });
    await demoButton.onclick();
    assert.equal(demo.s, 'new');
    assert.equal(demo.winget, !!winget);
    await demoButton.onclick();
    assert.equal(demo.s, 'ready');
    await demoButton.onclick();
    assert.equal(demo.s, 'idle');
  }
  console.log('Update state: retries, winget, progress, stale tray actions, duplicate restart guard and demo passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
