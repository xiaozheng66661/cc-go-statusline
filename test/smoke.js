#!/usr/bin/env node
'use strict';

// 冒烟测试：全部在临时 HOME 下执行，不碰真实配置，不访问网络
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'cc-go-statusline.js');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const isWin = process.platform === 'win32';
const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-go-statusline-test-'));
  fs.mkdirSync(path.join(home, '.config', 'cc-go-statusline'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  return home;
}
function envFor(home, extra) {
  return Object.assign({}, process.env, {
    HOME: home, USERPROFILE: home, CC_STATUSLINE_NO_OPEN: '1',
  }, extra || {});
}
function run(home, args, input) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    input: input === undefined ? '' : input, encoding: 'utf8', env: envFor(home),
  });
  assert.strictEqual(r.status, 0, `command failed: ${args.join(' ')}\n${r.stderr}`);
  return r.stdout;
}
function writeConfig(home, cfg) {
  fs.writeFileSync(path.join(home, '.config', 'cc-go-statusline', 'config.json'), JSON.stringify(cfg), { mode: 0o600 });
}
function writeSettings(home, settings) {
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify(settings));
}
function render(home, data) {
  writeSettings(home, { theme: 'dark' });
  if (!fs.existsSync(path.join(home, '.config', 'cc-go-statusline', 'config.json'))) {
    writeConfig(home, { segments: ['dir', 'model', 'context', 'cache'], style: 'default' });
  }
  return run(home, [], JSON.stringify(data));
}

function request(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: urlPath, method,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function testCliMeta(tmp) {
  const v = run(tmp, ['--version']).trim();
  assert.strictEqual(v, PKG.version);
  assert(run(tmp, ['--help']).includes('cc-go-statusline'));
}

function testInstallSetUninstall() {
  const home = makeHome();
  try {
    writeSettings(home, { env: { KEEP: '1' }, statusLine: { type: 'command', command: '/old/tool.sh' } });
    run(home, ['set', JSON.stringify({ segments: ['dir'], style: 'solid', color: '#5fd7ff', token: 'oc_sk_test' })]);
    const s = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.strictEqual(s.env.KEEP, '1');
    assert.strictEqual(s.statusLine.refreshInterval, 10);
    assert(s.statusLine.command.includes('cc-go-statusline.js'));
    const cfgPath = path.join(home, '.config', 'cc-go-statusline', 'config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.strictEqual(cfg.style, 'solid');
    assert.strictEqual(cfg.token, 'oc_sk_test');
    if (!isWin) {
      assert.strictEqual(fs.statSync(cfgPath).mode & 0o777, 0o600);
      assert.strictEqual(fs.statSync(path.dirname(cfgPath)).mode & 0o777, 0o700);
    }
    run(home, ['uninstall']);
    const s2 = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.strictEqual(s2.statusLine.command, '/old/tool.sh');
    assert(!fs.existsSync(path.dirname(cfgPath)));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

function testStylesAndSegments() {
  const home = makeHome();
  try {
    // solid 整行统一色，上下文圆点保留状态色
    writeConfig(home, { segments: ['dir', 'context'], style: 'solid', color: '#112233' });
    let out = render(home, { workspace: { current_dir: '/x/proj', project_dir: '/x/proj' }, context_window: { used_percentage: 85 } });
    assert(out.includes('\x1b[38;2;17;34;51mproj\x1b[0m'), 'solid text color');
    assert(out.includes('\x1b[38;2;255;0;0m●\x1b[0m'), 'context dot stays red in solid');

    // gradient 默认停靠点
    writeConfig(home, { segments: ['dir'], style: 'gradient', gradient: 'tokyo' });
    out = render(home, { workspace: { current_dir: '/x/proj', project_dir: '/x/proj' } });
    assert(out.startsWith('\x1b[38;2;125;207;255m'), 'tokyo gradient first stop');

    // custom palette 暗色主题覆盖
    writeConfig(home, { segments: ['dir'], style: 'custom', palette: { dark: { dir: '#ff0000' }, light: { dir: '#00ff00' } } });
    writeSettings(home, { theme: 'dark' });
    out = run(home, [], JSON.stringify({ workspace: { current_dir: '/x/proj', project_dir: '/x/proj' } }));
    assert(out.includes('\x1b[38;2;255;0;0mproj\x1b[0m'), 'custom dark palette');

    // 模型后缀去掉 + 目录规则
    writeConfig(home, { segments: ['dir', 'model'], style: 'default' });
    writeSettings(home, { theme: 'dark' });
    out = stripAnsi(run(home, [], JSON.stringify({
      workspace: { current_dir: '/x/p/a/b/c/d/e', project_dir: '/x/p' },
      model: { display_name: 'deepseek-v4.1-flash[1m]' },
    })));
    assert(out.includes('~/a/b/c/d/e'), 'workspace-relative subdir path');
    assert(out.includes('deepseek-v4.1-flash') && !out.includes('[1m]'), 'model suffix stripped');

    out = stripAnsi(run(home, [], JSON.stringify({
      workspace: { current_dir: '/x/very-long-project-name-for-demo', project_dir: '/x/very-long-project-name-for-demo' },
    })));
    assert(out.includes('very-long-project-name-for-demo'), 'long project name not truncated');

    // 路径规则：工作区根显示目录名，子目录 ~/相对工作区，工作区外回退目录名
    const dirOf = (cwd, proj) => stripAnsi(run(home, [], JSON.stringify({
      workspace: { current_dir: cwd, project_dir: proj },
    })));
    assert(dirOf('/mnt/d/AAAAA/code/company/featxxx', '/mnt/d/AAAAA/code/company/featxxx')
      .includes('featxxx'), 'workspace root shows dir name');
    assert(dirOf('/mnt/d/AAAAA/code/company/featxxx/android', '/mnt/d/AAAAA/code/company/featxxx')
      .includes('~/android'), 'workspace subdir ~/relative');
    assert(dirOf('/mnt/d/AAAAA/code/company/featxxx/android/app/src', '/mnt/d/AAAAA/code/company/featxxx')
      .includes('~/android/app/src'), 'deep workspace subdir full relative');
    assert(dirOf('/mnt/c/Users/cai/proj/src', '/mnt/c/Users/cai/proj')
      .includes('~/src'), 'windows path workspace-relative');
    assert(dirOf('/usr/share/thing', '/srv/app')
      .includes('thing'), 'outside workspace fallback basename');

    // 分支段：原生磁盘用 rev-parse 取分支，并可补 * 未提交标记
    const repo = path.join(home, 'branch-repo');
    fs.mkdirSync(repo, { recursive: true });
    const git = (args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    assert.strictEqual(git(['init', '-q', '-b', 'demo']).status, 0);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'test']);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
    git(['add', 'a.txt']);
    git(['commit', '-qm', 'init']);
    fs.appendFileSync(path.join(repo, 'a.txt'), 'mod\n');
    writeConfig(home, { segments: ['branch'], style: 'default' });
    out = stripAnsi(run(home, [], JSON.stringify({ workspace: { current_dir: repo, project_dir: repo } })));
    assert(out.includes('demo*'), 'branch name + dirty marker');

    // 上下文圆点三档阈值
    writeConfig(home, { segments: ['context'], style: 'default' });
    const dot = (pct, sid) => {
      writeSettings(home, { theme: 'dark' });
      return run(home, [], JSON.stringify({ session_id: sid, context_window: { used_percentage: pct } }));
    };
    assert(dot(10, 'd1').includes('\x1b[38;2;95;215;0m●\x1b[0m'), 'green dot');
    assert(dot(50, 'd2').includes('\x1b[38;2;255;135;0m●\x1b[0m'), 'orange dot');
    assert(dot(80, 'd3').includes('\x1b[38;2;255;0;0m●\x1b[0m'), 'red dot');

    // 上下文瞬态 0 保持上次有效值
    dot(37, 's-ctx');
    assert(stripAnsi(dot(0, 's-ctx')).includes('37%'), 'context 0 holds previous');
    assert(stripAnsi(dot(41, 's-ctx')).includes('41%'), 'context updates to new valid');

    // 缓存字段与瞬态 0 保持
    writeConfig(home, { segments: ['cache'], style: 'default' });
    writeSettings(home, { theme: 'dark' });
    const cacheData = (ratio, warm = true) => JSON.stringify({
      session_id: 's-cache',
      prompt_cache: { caching_observed: true, warm, hit_ratio: ratio },
    });
    assert(stripAnsi(run(home, [], cacheData(0.99))).includes('cache 99%'));
    assert(stripAnsi(run(home, [], cacheData(0))).includes('cache 99%'));
    assert(stripAnsi(run(home, [], cacheData(0.98))).includes('cache 98%'));
    assert(stripAnsi(run(home, [], cacheData(null, false))).includes('cache:cold'));

    // 无效 style / gradient 回退
    writeConfig(home, { segments: ['dir'], style: 'bogus' });
    out = render(home, { workspace: { current_dir: '/x/proj', project_dir: '/x/proj' } });
    assert(stripAnsi(out).includes('proj'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

async function testConfigServer() {
  const home = makeHome();
  let child;
  try {
    writeSettings(home, { theme: 'dark' });
    fs.writeFileSync(path.join(home, '.config', 'cc-go-statusline', 'config.json'),
      JSON.stringify({ token: 'oc_sk_secret', segments: ['dir'], style: 'default' }), { mode: 0o600 });
    const port = await getFreePort();
    child = spawn(process.execPath, [BIN, 'config'], {
      env: envFor(home, { CC_STATUSLINE_PORT: String(port) }),
      stdio: 'ignore',
    });
    let ready = false;
    for (let i = 0; i < 50 && !ready; i++) {
      try { const r = await request(port, 'GET', '/config'); ready = r.status === 200; }
      catch (e) { await sleep(100); }
    }
    assert(ready, 'config server did not start');

    const cfgRes = await request(port, 'GET', '/config');
    const cfg = JSON.parse(cfgRes.body);
    assert(!('token' in cfg) && !('hasToken' in cfg), '/config must not expose token');
    assert.strictEqual(cfg.style, 'default');

    const js = await request(port, 'GET', '/vendor/pickr.min.js');
    assert.strictEqual(js.status, 200);
    assert(js.body.includes('Pickr'));
    const css = await request(port, 'GET', '/vendor/pickr.min.css');
    assert.strictEqual(css.status, 200);

    const apply = await request(port, 'POST', '/apply', JSON.stringify({ segments: ['dir', 'cache'], style: 'default' }));
    assert.strictEqual(apply.status, 200);
    assert.strictEqual(JSON.parse(apply.body).ok, true);
    assert.strictEqual(JSON.parse(apply.body).refreshInterval, 10);
    const saved = JSON.parse(fs.readFileSync(path.join(home, '.config', 'cc-go-statusline', 'config.json'), 'utf8'));
    assert.deepStrictEqual(saved.segments, ['dir', 'cache']);
    assert.strictEqual(saved.token, 'oc_sk_secret', '/apply keeps existing token');
  } finally {
    if (child) child.kill();
    await sleep(100);
    fs.rmSync(home, { recursive: true, force: true });
  }
}

(async () => {
  const tmp = makeHome();
  const tests = [
    ['CLI meta (--version/--help)', () => testCliMeta(tmp)],
    ['install/set/uninstall + 权限/还原', testInstallSetUninstall],
    ['配色样式/字段规则/防闪跳', testStylesAndSegments],
    ['配置器服务 (/config /vendor /apply)', testConfigServer],
  ];
  try {
    for (const [name, fn] of tests) {
      await fn();
      console.log('✓ ' + name);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`\n${tests.length} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
