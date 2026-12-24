#!/usr/bin/env node
'use strict';

// cc-go-statusline —— Claude Code 状态栏，专注 OpenCode Go。
// 从 stdin 读 Claude Code 会话 JSON，打印一行 ANSI 彩色文本。
// 字段（默认顺序）：目录 · 模型 · 思考强度 · 时间 · 上下文 · 缓存 · Go 额度(5h/7d/30d) · git 分支
//
// 默认灰跟随 Claude Code 主题色，其他风格（纯色/渐变/自由搭配）按所选颜色。
// OpenCode Go 额度走官方接口 https://opencode.ai/inference/go/v1/usage（与控制台同源），60s 缓存 + 后台子进程刷新。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

// ---------- CLI ----------
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { printHelp(); process.exit(0); }
if (args.includes('--version') || args.includes('-v')) {
  console.log(require('../package.json').version);
  process.exit(0);
}

const RESET = '\x1b[0m';
const BOLD  = '\x1b[1m';

// 256 色前景
const c256 = (n) => `\x1b[38;5;${n}m`;

const isNum = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const isStr = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const get = (o, k) => (o && typeof o === 'object' ? o[k] : undefined);

// ---------- 配置 & token ----------
const CONFIG_DIR  = path.join(os.homedir(), '.config', 'cc-go-statusline');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const CACHE_FILE  = path.join(CONFIG_DIR, 'usage-cache.json');
const LOCK_FILE   = path.join(CONFIG_DIR, 'usage-cache.lock');
const DISPLAY_STATE_FILE = path.join(CONFIG_DIR, 'display-state.json');   // 百分比防闪烁状态（上下文/缓存）
const PREV_FILE   = path.join(CONFIG_DIR, 'prev-statusline.json');   // 覆盖前的原 statusLine，uninstall 时还原
const GO_USAGE_URL = 'https://opencode.ai/inference/go/v1/usage';
const CACHE_TTL  = 60 * 1000;
const LOCK_TTL   = 15 * 1000;

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
  catch (e) { return null; }
}

// 写 config.json（可能含 token）：目录 700、临时文件 600 原子替换
function writeConfigFile(obj) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch (e) { /* Windows 等平台忽略 */ }
  fs.renameSync(tmp, CONFIG_FILE);
  try { fs.chmodSync(CONFIG_DIR, 0o700); } catch (e) { /* ignore */ }
}

// 生成指向当前脚本的绝对命令（node 绝对路径 + 脚本绝对路径），不依赖 shell PATH
function buildSelfCommand() {
  const quote = (p) => '"' + String(p).replace(/"/g, '\\"') + '"';
  return quote(process.execPath) + ' ' + quote(__filename);
}

// statusLine 默认刷新间隔（秒）：让旧会话也能定时重跑状态栏命令，改配置后不用等消息事件
const STATUSLINE_REFRESH = 10;

// Claude Code 只认 ~/.claude/settings.json 的 statusLine，不读 config.json，所以写配置时顺手接入
// 返回 { ok, changed, old, warning }；失败只警告不阻断 config.json 写入
function ensureStatusLine() {
  const command = buildSelfCommand();
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  let s = {};
  let exists = false;
  try {
    const raw = fs.readFileSync(settingsPath, 'utf8').trim();
    if (raw) { s = JSON.parse(raw); exists = true; }
  } catch (e) {
    if (e.code === 'ENOENT') {
      exists = false;
    } else {
      return { ok: false, changed: false, warning: '~/.claude/settings.json 解析失败，未接入 statusLine：' + e.message };
    }
  }
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    return { ok: false, changed: false, warning: '~/.claude/settings.json 不是对象，未接入 statusLine' };
  }
  const cur = s.statusLine;
  const isOurs = !!(cur && typeof cur.command === 'string' && cur.command.includes('cc-go-statusline'));
  // 本工具已手动配过 refreshInterval 就保留，否则补默认 10 秒
  const refreshInterval = isOurs && typeof cur.refreshInterval === 'number'
    ? cur.refreshInterval : STATUSLINE_REFRESH;
  if (cur && cur.type === 'command' && cur.command === command &&
      cur.refreshInterval === refreshInterval) {
    return { ok: true, changed: false, refreshInterval };
  }
  const old = !isOurs && cur && typeof cur.command === 'string' ? cur.command : null;
  s.statusLine = { type: 'command', command, refreshInterval };
  try {
    if (!exists) fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + '\n', exists ? {} : { mode: 0o600 });
  } catch (e) {
    return { ok: false, changed: false, warning: '写入 ~/.claude/settings.json 失败：' + e.message };
  }
  // 覆盖非本工具的 statusLine 时记录原值，供 uninstall 还原；本工具自己的旧命令不记
  if (!isOurs) {
    try {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      fs.writeFileSync(PREV_FILE, JSON.stringify({ statusLine: cur && typeof cur === 'object' ? cur : null }, null, 2));
    } catch (e) { /* 备份失败不阻断接入 */ }
  }
  return { ok: true, changed: true, old, refreshInterval };
}

// 读取覆盖前保存的原 statusLine（无则 null）
function readPrevStatusLine() {
  try {
    const j = JSON.parse(fs.readFileSync(PREV_FILE, 'utf8'));
    const p = j && j.statusLine;
    if (p && typeof p === 'object' && typeof p.command === 'string' && p.command.trim() &&
        !p.command.includes('cc-go-statusline')) return p;
  } catch (e) { /* ignore */ }
  return null;
}

// cc-go-statusline install：npm install -g 时由 postinstall 自动调用，把 statusLine 接入 settings.json
function install() {
  // 本地 npm install（非 -g）不碰全局 settings；手动运行本命令照常执行
  if (process.env.npm_lifecycle_event === 'postinstall' && process.env.npm_config_global !== 'true') {
    process.exit(0);
  }
  const r = ensureStatusLine();
  if (r.changed) {
    console.log('✓ 已接入 ~/.claude/settings.json 的 statusLine' + (r.old ? '（原指向：' + r.old + '）' : ''));
    console.log('  运行 cc-go-statusline config 配置；新开/重启 Claude Code 生效');
  } else if (r.ok) {
    console.log('· ~/.claude/settings.json 的 statusLine 已指向 cc-go-statusline');
  } else if (r.warning) {
    console.warn('⚠ ' + r.warning);
  }
  process.exit(0);
}

// cc-go-statusline set '<json 或 base64>' → 写入 config.json
function applyConfig(input) {
  if (!input) {
    console.error('用法：cc-go-statusline set "<json 或 base64>"');
    process.exit(1);
  }
  let jsonStr = input.trim();
  if (!jsonStr.startsWith('{')) {
    try { jsonStr = Buffer.from(jsonStr, 'base64').toString('utf8'); }
    catch (e) { /* ignore */ }
  }
  try {
    const cfg = JSON.parse(jsonStr);
    const existing = readConfig() || {};
    // 合并而非覆盖：保留用户已有的 token / theme 等字段，只更新本次传入的
    const merged = Object.assign({}, existing, cfg);
    writeConfigFile(merged);
    console.log('✓ 配置已写入 ' + CONFIG_FILE);
    const r = ensureStatusLine();
    if (r.changed) {
      console.log('✓ statusLine 已接入 ~/.claude/settings.json' + (r.old ? '（原指向：' + r.old + '）' : ''));
      console.log(r.old ? '  无需重启，最多 10 秒自动刷新' : '  新开/重启 Claude Code 生效');
    } else if (r.warning) {
      console.error('⚠ ' + r.warning);
    }
    process.exit(0);
  } catch (e) {
    console.error('✗ 配置解析失败：' + e.message);
    process.exit(1);
  }
}

// cc-go-statusline uninstall：清理本包引入的所有痕迹（settings.json 的 statusLine 还原/移除 + ~/.config 目录）
function uninstall() {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  try {
    const s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (s.statusLine && typeof s.statusLine.command === 'string' &&
        s.statusLine.command.includes('cc-go-statusline')) {
      const prev = readPrevStatusLine();
      if (prev) {
        s.statusLine = prev;
        fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + '\n');
        console.log('✓ 已还原 ' + settingsPath + ' 的原 statusLine：' + prev.command);
      } else {
        delete s.statusLine;
        fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + '\n');
        console.log('✓ 已移除 ' + settingsPath + ' 的 statusLine');
      }
    } else {
      console.log('· settings.json 没有指向 cc-go-statusline 的 statusLine，跳过');
    }
  } catch (e) {
    console.log('· settings.json 未读取到（跳过）：' + e.message);
  }
  try {
    if (fs.existsSync(CONFIG_DIR)) {
      fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
      console.log('✓ 已删除 ' + CONFIG_DIR);
    } else {
      console.log('· 配置目录不存在，跳过');
    }
  } catch (e) {
    console.log('· 配置目录删除失败：' + e.message);
  }
  console.log('\n最后一步（删除命令本身）：');
  console.log('  npm uninstall -g cc-go-statusline');
  process.exit(0);
}

// cc-go-statusline config：启动本地配置器服务 + 自动打开浏览器（点「一键生效」直接写配置）
function serveConfig() {
  const http = require('http');
  const docsDir = path.join(__dirname, '..', 'docs');
  const htmlPath = path.join(docsDir, 'configurator.html');
  const vendorFiles = {
    '/vendor/pickr.min.js': ['pickr.min.js', 'application/javascript; charset=utf-8'],
    '/vendor/pickr.min.css': ['pickr.min.css', 'text/css; charset=utf-8'],
  };
  let html;
  try { html = fs.readFileSync(htmlPath, 'utf8'); }
  catch (e) {
    console.error('✗ 找不到配置器页面：' + htmlPath);
    console.error('  请直接用浏览器打开它，用「复制到终端执行」方式落地');
    process.exit(1);
  }

  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && (url === '/' || url === '/configurator.html')) {
      // 每次实时读，改了配置器 HTML 刷新即生效（不用重启服务）
      try {
        const h = fs.readFileSync(htmlPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(h);
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('read error');
      }
      return;
    }
    if (req.method === 'GET' && vendorFiles[url]) {
      const [file, mime] = vendorFiles[url];
      try {
        const buf = fs.readFileSync(path.join(docsDir, 'vendor', file));
        res.writeHead(200, { 'Content-Type': mime });
        res.end(buf);
      } catch (e) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
      }
      return;
    }
    if (req.method === 'GET' && url === '/config') {
      // 返回当前配置，配置器打开时回填；token 不回显给页面
      const cfg = Object.assign({}, readConfig() || {});
      delete cfg.token;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(cfg));
      return;
    }
    if (req.method === 'POST' && url === '/apply') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          const cfg = JSON.parse(body);
          const existing = readConfig() || {};
          const merged = Object.assign({}, existing, cfg);   // 合并，不覆盖 token/theme
          writeConfigFile(merged);
          const r = ensureStatusLine();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, statusLine: r.ok, warning: r.warning || null, refreshInterval: r.refreshInterval || null }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  server.listen(process.env.CC_STATUSLINE_PORT ? parseInt(process.env.CC_STATUSLINE_PORT, 10) : 0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    console.log('✓ 配置器已启动：' + url);
    console.log('  改完点「一键生效」直接写入配置；Ctrl+C 退出');
    if (!process.env.CC_STATUSLINE_NO_OPEN) openBrowser(url);
  });
}

function openBrowser(url) {
  const fail = () => console.log('  请手动在浏览器打开：' + url);
  try {
    let child;
    if (process.platform === 'win32') {
      // start "" url：空标题，避免 url 被当成窗口标题导致打开失败
      child = spawn('start', ['', url], { detached: true, stdio: 'ignore', windowsHide: true, shell: true });
    } else {
      // macOS: open，Linux: xdg-open（直接 spawn，不经 shell）
      const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
      child = spawn(cmd, [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', fail);   // 命令不存在（如精简 Linux 没 xdg-open）→ 提示 URL
    child.unref();
  } catch (e) {
    fail();
  }
}

// token 优先级：环境变量 → 配置文件 → Claude Code settings.json
// OpenCode Go / Anthropic 兼容接入常见写法不一，这些环境变量名都认（按顺序找）
const TOKEN_ENV_KEYS = [
  'OPENCODE_GO_API_KEY', 'OPENCODE_API_KEY',
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY',
];
function getToken() {
  for (const k of TOKEN_ENV_KEYS) if (process.env[k]) return process.env[k];
  const cfg = readConfig();
  if (cfg && cfg.token) return cfg.token;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    const env = s.env || {};
    for (const k of TOKEN_ENV_KEYS) if (env[k]) return env[k];
    return null;
  } catch (e) { return null; }
}

// ---------- 配色（三层：style 预设 → palette 命名色覆盖 → 渐变/明暗） ----------
const PALETTES = {
  // 信息色（目录/模型/额度/分支）统一一个色系，用明度/色相分主次；
  // 状态色（上下文%/额度%/思考强度）只用 绿→黄→红。
  mono: {
    dark: {
      model:'#8a8a8a', dir:'#8a8a8a', goLab:'#8a8a8a', branch:'#8a8a8a', sep:'#585858',
      ctxLow:'#8a8a8a', ctxMid:'#8a8a8a', ctxHigh:'#8a8a8a',
      effLow:'#8a8a8a', effMedium:'#8a8a8a', effHigh:'#8a8a8a', effXhigh:'#8a8a8a', effMax:'#8a8a8a',
    },
    light: {
      model:'#777777', dir:'#777777', goLab:'#777777', branch:'#777777', sep:'#aaaaaa',
      ctxLow:'#777777', ctxMid:'#777777', ctxHigh:'#777777',
      effLow:'#777777', effMedium:'#777777', effHigh:'#777777', effXhigh:'#777777', effMax:'#777777',
    },
  },
  // 默认灰：主文字不指定颜色，继承 Claude Code 状态栏主题色（暗 #a8a8a8 / 亮 #5f5f5f，auto 自动跟随）；
  // 分隔符取 Claude Code 输入框边线色；不用 SGR dim（会被主题色再叠一层变暗，且各终端表现不一致）
  default: {
    dark: {
      model:null, dir:null, goLab:null, branch:null, sep:'#888888',
      ctxLow:null, ctxMid:null, ctxHigh:null,
      effLow:null, effMedium:null, effHigh:null, effXhigh:null, effMax:null,
    },
    light: {
      model:null, dir:null, goLab:null, branch:null, sep:'#8a8a8a',
      ctxLow:null, ctxMid:null, ctxHigh:null,
      effLow:null, effMedium:null, effHigh:null, effXhigh:null, effMax:null,
    },
  },
  gradient: {
    dark: {
      model:'#87afff', dir:'#5fd7ff', goLab:'#af5fd7', branch:'#d787d7', sep:'#585858',
      ctxLow:'#5fd700', ctxMid:'#ffd700', ctxHigh:'#ff0000',
      effLow:'#8a8a8a', effMedium:'#ffd787', effHigh:'#ffaf00', effXhigh:'#ff8700', effMax:'#ff0000',
    },
    light: {
      model:'#5f5faf', dir:'#005faf', goLab:'#5f00af', branch:'#af005f', sep:'#6c6c6c',
      ctxLow:'#005f00', ctxMid:'#875f00', ctxHigh:'#af0000',
      effLow:'#444444', effMedium:'#875f00', effHigh:'#af5f00', effXhigh:'#af5f5f', effMax:'#870000',
    },
  },
  colorful: {
    dark: {
      model:'#af5fd7', dir:'#5fd7ff', goLab:'#ff87d7', branch:'#87d787', sep:'#585858',
      ctxLow:'#5fd700', ctxMid:'#ffd700', ctxHigh:'#ff0000',
      effLow:'#8a8a8a', effMedium:'#ffd787', effHigh:'#ffaf00', effXhigh:'#ff8700', effMax:'#ff0000',
    },
    light: {
      model:'#5f00af', dir:'#005faf', goLab:'#af005f', branch:'#00875f', sep:'#6c6c6c',
      ctxLow:'#005f00', ctxMid:'#875f00', ctxHigh:'#af0000',
      effLow:'#444444', effMedium:'#875f00', effHigh:'#af5f00', effXhigh:'#af5f5f', effMax:'#870000',
    },
  },
};

// ---------- 颜色工具：hex 转换 / 明暗派生 / 渐变插值 ----------
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(r, g, b) {
  const c = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}
function hexToHsl(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return [0, 0, 0];
  const [r, g, b] = rgb.map(v => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s * 100, l * 100];
}
function hslToHex(h, s, l) {
  h /= 360; s /= 100; l /= 100;
  const f = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  let r, g, b;
  if (s === 0) { r = g = b = l; }
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = f(p, q, h + 1/3); g = f(p, q, h); b = f(p, q, h - 1/3);
  }
  return rgbToHex(r * 255, g * 255, b * 255);
}
// darken/lighten：在 HSL 空间沿明度轴移动 percent%（dir -1=变暗 +1=变亮）
function shade(hex, percent, dir) {
  const [h, s, l] = hexToHsl(hex);
  const nl = dir < 0 ? l * (1 - percent / 100) : l + (100 - l) * (percent / 100);
  return hslToHex(h, s, nl);
}

// 解析颜色值：数字(256色) / '#hex' / 'darken|lighten(#hex,n)' / 'linear-gradient(#a,#b)' / {gradient:[...]}
function parseColor(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^#?[0-9a-f]{6}$/i.test(s)) return (s[0] === '#' ? s : '#' + s);
    let m = /^(darken|lighten)\(\s*(#[0-9a-f]{6})\s*,\s*(\d+)\s*\)$/i.exec(s);
    if (m) return shade(m[2], parseInt(m[3], 10), m[1].toLowerCase() === 'darken' ? -1 : 1);
    m = /^linear-gradient\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$/i.exec(s);
    if (m) return { gradient: [m[1], m[2]] };
    return null;
  }
  if (v && typeof v === 'object' && Array.isArray(v.gradient) && v.gradient.length >= 2) return v;
  return null;
}

// ANSI 输出：数字→256色，hex→truecolor(24-bit)
function colorCode(v) {
  if (typeof v === 'number') return `\x1b[38;5;${v}m`;
  if (typeof v === 'string') {
    if (v.startsWith('\x1b[')) return v;   // 已是 ANSI 码（预设直接给转义序列）
    const rgb = hexToRgb(v);
    return rgb ? `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m` : '';
  }
  return '';
}
// 渲染：支持渐变（逐字符插值）与加粗
function paintColor(v, text, bold) {
  if (text === null || text === undefined) return null;
  if (v === null || v === undefined) return text;   // 不输出颜色 → 继承 Claude Code 状态栏主题色
  const pre = bold ? BOLD : '';
  if (v && typeof v === 'object' && v.gradient) return pre + gradientText(v.gradient, text);
  return pre + colorCode(v) + text + RESET;
}
function gradientText(stops, text) {
  const a = hexToRgb(stops[0]), b = hexToRgb(stops[stops.length - 1]);
  if (!a || !b) return text + RESET;
  const n = text.length;
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 0 : i / (n - 1);
    const r = Math.round(a[0] + (b[0] - a[0]) * t);
    const g = Math.round(a[1] + (b[1] - a[1]) * t);
    const bl = Math.round(a[2] + (b[2] - a[2]) * t);
    out += `\x1b[38;2;${r};${g};${bl}m` + text[i];
  }
  return out + RESET;
}

// 整行渐变预设（style=gradient 时整行使用）
const GRADIENT_PRESETS = {
  rainbow: ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#5856d6'],
  violet:  ['#7c3aed', '#3b82f6'],
  sunset:  ['#f97316', '#ec4899', '#8b5cf6'],
  aurora:  ['#10b981', '#06b6d4', '#8b5cf6'],
  // 流行终端主题配色（官方调色板）
  tokyo:      ['#7dcfff', '#7aa2f7', '#bb9af7'],
  catppuccin: ['#89dceb', '#89b4fa', '#cba6f7', '#f5c2e7'],
  dracula:    ['#8be9fd', '#bd93f9', '#ff79c6'],
  rosepine:   ['#ebbcba', '#c4a7e7', '#9ccfd8'],
  gruvbox:    ['#fabd2f', '#fe8019', '#fb4934'],
};
function stripAnsi(s) { return String(s).replace(/\x1b\[[0-9;]*m/g, ''); }
// 读取渐变 stops：config.gradient 数组 / 预设名，仅在 style=gradient 时生效
function getGradientStops() {
  const cfg = readConfig();
  if (!cfg || cfg.style !== 'gradient') return null;
  const g = cfg.gradient;
  if (Array.isArray(g)) {
    const hex = g.map(v => (typeof v === 'string' ? v.trim() : ''))
      .filter(v => /^#[0-9a-f]{6}$/i.test(v));
    if (hex.length >= 2) return hex;
  } else if (typeof g === 'string' && GRADIENT_PRESETS[g.toLowerCase()]) {
    return GRADIENT_PRESETS[g.toLowerCase()];
  }
  return GRADIENT_PRESETS.tokyo;  // 默认东京夜
}

function detectTheme() {
  // 1. config.json 手动覆盖
  const cfg = readConfig();
  if (cfg && (cfg.theme === 'light' || cfg.theme === 'dark')) return cfg.theme;
  // 2. 读 Claude Code settings.json 的 theme
  try {
    const s = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    const t = (s.theme || '').toLowerCase();
    if (t.includes('light')) return 'light';
    if (t.includes('dark')) return 'dark';
    if (t.startsWith('custom:')) {
      const slug = t.slice(7);
      const tf = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'themes', slug + '.json'), 'utf8'));
      return (tf.base && tf.base.toLowerCase().includes('light')) ? 'light' : 'dark';
    }
  } catch (e) { /* ignore */ }
  return 'dark'; // auto / 无 theme → 默认暗色
}

const STYLES = ['default', 'solid', 'gradient', 'colorful', 'custom', 'mono'];
function detectStyle() {
  const cfg = readConfig();
  if (cfg && STYLES.includes(cfg.style)) return cfg.style;
  return 'default';
}

// palette 命名色覆盖（用户字段名 → 内部 key）
const PALETTE_KEYMAP = {
  dir: 'dir', model: 'model', branch: 'branch', time: 'time', cache: 'cache',
  quota: 'goLab', goLab: 'goLab', sep: 'sep',
  context_low: 'ctxLow', context_mid: 'ctxMid', context_high: 'ctxHigh',
  effort_low: 'effLow', effort_medium: 'effMedium', effort_high: 'effHigh',
  effort_xhigh: 'effXhigh', effort_max: 'effMax',
};

// palette 支持扁平写法（暗/亮共用）和分主题写法 { dark: {...}, light: {...} }
function paletteOverridesFor(palette, theme) {
  const out = {};
  if (!palette || typeof palette !== 'object') return out;
  for (const [k, v] of Object.entries(palette)) {
    if (k !== 'dark' && k !== 'light') out[k] = v;
  }
  const themed = palette[theme];
  if (themed && typeof themed === 'object') Object.assign(out, themed);
  return out;
}

// 纯色风格：整行所有字段统一一个颜色
function fillPalette(c) {
  return {
    model:c, dir:c, goLab:c, branch:c, time:c, cache:c, sep:c,
    ctxLow:c, ctxMid:c, ctxHigh:c,
    effLow:c, effMedium:c, effHigh:c, effXhigh:c, effMax:c,
  };
}

function resolvePalette() {
  const cfg = readConfig();
  const theme = detectTheme();
  const style = detectStyle();
  let base;
  if (style === 'solid') {
    const c = cfg ? parseColor(cfg.color) : null;
    base = (typeof c === 'string' || typeof c === 'number')
      ? fillPalette(c)
      : (PALETTES.default[theme] || PALETTES.default.dark);
  } else if (style === 'custom') {
    base = PALETTES.default[theme] || PALETTES.default.dark;
  } else {
    base = (PALETTES[style] || PALETTES.default)[theme] || PALETTES.default.dark;
  }
  const P = Object.assign({}, base);
  if (P.time === undefined) P.time = P.goLab;   // 旧预设没有 time 字段时沿用额度标签色
  if (P.cache === undefined) P.cache = P.time;  // 缓存沿用时间色
  // palette 只用于自由搭配（legacy 的 colorful/mono 保留兼容）；切回默认/渐变时忽略残留的旧 palette
  const allowPalette = style === 'custom' || style === 'colorful' || style === 'mono';
  if (allowPalette && cfg && cfg.palette && typeof cfg.palette === 'object') {
    for (const [k, v] of Object.entries(paletteOverridesFor(cfg.palette, theme))) {
      const target = PALETTE_KEYMAP[k] || k;
      if (target in P) {
        const parsed = parseColor(v);
        if (parsed !== null) P[target] = parsed;
      }
    }
  }
  return P;
}

const P = resolvePalette();

const MODEL  = P.model;
const DIR    = P.dir;
const GO_LAB = P.goLab;
const BRANCH = P.branch;
const TIME   = P.time;
const CACHE  = P.cache;
const SEPC   = P.sep;

const SEP = ' ' + colorCode(SEPC) + '│' + RESET + ' ';
const DOT = ' ' + colorCode(SEPC) + '·' + RESET + ' ';

// ---------- Go 额度缓存 ----------
function readCache() {
  try {
    const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (!j || typeof j !== 'object' || !j.usage) return null;
    return { ts: isNum(j.ts) || 0, usage: j.usage };
  } catch (e) { return null; }
}

function lockIsFresh() {
  try { return Date.now() - fs.statSync(LOCK_FILE).mtimeMs < LOCK_TTL; }
  catch (e) { return false; }
}

function kickRefresh() {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    if (lockIsFresh()) return;
    fs.writeFileSync(LOCK_FILE, String(Date.now()));
    const child = spawn(process.execPath, [__filename, '--refresh-go'], {
      detached: true, stdio: 'ignore', windowsHide: true, env: process.env,
    });
    child.unref();
  } catch (e) { /* ignore */ }
}

async function refreshGoUsage() {
  const token = getToken();
  if (!token) return;
  try {
    // 必须带 User-Agent，否则 Cloudflare 按 bot 拦截返回 403
    const res = await fetch(GO_USAGE_URL, {
      headers: {
        Authorization: 'Bearer ' + token,
        'User-Agent': 'opencode/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return;
    const body = await res.json();
    if (!body || !body.usage) return;
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify({ ts: Date.now(), usage: body.usage }));
  } catch (e) { /* ignore */ }
}

// ---------- 渲染工具 ----------
function paint(code, text) {
  return text === null || text === undefined ? null : code + text + RESET;
}

// 上下文状态圆点：暗/亮主题各取一套 绿/橙/红，与百分比文字颜色独立（默认灰主题下也能看出状态）
const CTX_DOT_COLORS = {
  dark:  { low:'#5fd700', mid:'#ff8700', high:'#ff0000' },
  light: { low:'#005f00', mid:'#af5f00', high:'#af0000' },
};

function levelColor(pct) {
  return pct < 50 ? P.ctxLow : (pct < 80 ? P.ctxMid : P.ctxHigh);
}

function effortColor(level) {
  const map = { low: P.effLow, medium: P.effMedium, high: P.effHigh, xhigh: P.effXhigh, max: P.effMax };
  return map[level] || P.effMedium;
}

function getCwd(data) {
  return isStr(get(get(data, 'workspace'), 'current_dir')) || isStr(get(data, 'cwd'));
}

// 路径归一化（Windows 反斜杠 → /，去尾部斜杠，保留盘符根 D:/）
function normPath(p) {
  let q = String(p || '').replace(/\\/g, '/');
  if (q.length > 1) q = q.replace(/\/+$/, '');
  if (/^[A-Za-z]:$/.test(q)) q += '/';
  return q;
}
// p 在 root 下返回相对路径（等于 root 返回 ''），否则 null；盘符路径忽略大小写
function pathUnder(root, p) {
  const r = normPath(root), q = normPath(p);
  if (!r) return null;
  const ci = /^[A-Za-z]:/.test(r) || /^[A-Za-z]:/.test(q);
  const rr = ci ? r.toLowerCase() : r, qq = ci ? q.toLowerCase() : q;
  if (qq === rr) return '';
  const sep = rr.endsWith('/') ? '' : '/';
  if (qq.startsWith(rr + sep)) return q.slice(r.length + (sep ? 1 : 0));
  return null;
}

// 目录段：工作区根显示工作区目录名；工作区子目录显示 ~/相对路径（~ = 工作区根，随 current_dir 变化）；
// 工作区外回退当前目录名；完整显示不截断
function segDir(data) {
  const cwd = getCwd(data);
  if (!cwd) return null;
  const q = normPath(cwd);
  const proj = isStr(get(get(data, 'workspace'), 'project_dir'));
  if (proj) {
    const rel = pathUnder(proj, q);
    if (rel !== null) {
      if (rel === '') {
        const pj = normPath(proj);
        return paintColor(DIR, pj.split('/').filter(Boolean).pop() || pj);
      }
      return paintColor(DIR, '~/' + rel);
    }
  }
  return paintColor(DIR, q.split('/').filter(Boolean).pop() || q);
}

function segModel(data) {
  const raw = isStr(get(get(data, 'model'), 'display_name')) ||
              isStr(get(get(data, 'model'), 'id'));
  // 去掉 Claude Code 追加的上下文变体后缀（如 deepseek-v4.1-flash[1m] → deepseek-v4.1-flash）
  const model = raw ? raw.replace(/(\[[^\]]*\])+$/, '').trim() : null;
  return model ? paintColor(MODEL, model) : null;
}

function segEffort(data) {
  const effort = isStr(get(get(data, 'effort'), 'level'));
  return effort ? paintColor(effortColor(effort), effort) : null;
}

function segContext(data) {
  const cw = get(data, 'context_window');
  let pct = isNum(get(cw, 'used_percentage'));
  if (pct === null) {
    const inTok = isNum(get(cw, 'total_input_tokens'));
    const size = isNum(get(cw, 'context_window_size'));
    if (inTok !== null && size !== null && size > 0) pct = (inTok / size) * 100;
  }
  if (pct === null) {
    pct = smoothPercent('ctx', data, null);
    if (pct === null) return null;
  } else {
    pct = Math.max(0, Math.min(100, pct));
    pct = smoothPercent('ctx', data, pct);
  }
  const dots = CTX_DOT_COLORS[detectTheme()] || CTX_DOT_COLORS.dark;
  const dotColor = pct < 50 ? dots.low : (pct < 80 ? dots.mid : dots.high);
  return paintColor(dotColor, '●') + ' ' + paintColor(levelColor(pct), Math.round(pct) + '%');
}

// 缓存：Claude Code 的 prompt_cache（caching_observed 为 true 才显示）
function fmtExpires(v) {
  let ms = null;
  if (isNum(v)) ms = v < 1e12 ? v * 1000 : v;          // epoch 秒 / 毫秒
  else if (isStr(v)) { const t = Date.parse(v); if (isFinite(t)) ms = t; }  // ISO 字符串
  if (ms === null) return null;
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// 状态栏刷新瞬间，上下文/缓存百分比可能短暂上报 0 或缺失；沿用同会话上次有效值避免 99→0→98 闪跳
const PERCENT_HOLD_MS = 2 * 60 * 1000;
function smoothPercent(kind, data, pct) {
  const now = Date.now();
  const key = kind + ':' + (isStr(get(data, 'session_id')) || '_');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(DISPLAY_STATE_FILE, 'utf8')) || {}; } catch (e) { /* ignore */ }
  const last = state[key];
  const fresh = last && isNum(last.value) !== null && last.value > 0 &&
    isNum(last.ts) !== null && now - last.ts < PERCENT_HOLD_MS;
  if ((pct === null || pct <= 0) && fresh) return last.value;
  if (pct !== null && pct > 0 &&
      (!last || last.value !== pct || now - (isNum(last.ts) || 0) > 30 * 1000)) {
    state[key] = { value: pct, ts: now };
    try {
      const entries = Object.entries(state)
        .filter(([, v]) => v && isNum(v.ts) !== null && now - v.ts < 60 * 60 * 1000)
        .sort((a, b) => b[1].ts - a[1].ts)
        .slice(0, 20);
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      fs.writeFileSync(DISPLAY_STATE_FILE, JSON.stringify(Object.fromEntries(entries)));
    } catch (e) { /* ignore */ }
  }
  return pct;
}

function cachePct(ratio) {
  return Math.round(ratio <= 1 ? ratio * 100 : ratio);  // 0-1 小数或已是百分比
}

function segCache(data) {
  const pc = get(data, 'prompt_cache');
  if (!pc || pc.caching_observed !== true) return null;
  if (pc.warm !== true) return paintColor(CACHE, 'cache:cold');
  const parts = [];
  const rawRatio = isNum(pc.hit_ratio);
  const pct = smoothPercent('cache', data, rawRatio === null ? null : cachePct(rawRatio));
  if (pct !== null) {
    parts.push(paintColor(CACHE, 'cache ' + Math.round(pct) + '%'));
  } else {
    parts.push(paintColor(CACHE, 'cache'));
  }
  const exp = fmtExpires(pc.expires_at);
  if (exp) parts.push(paintColor(CACHE, exp));
  return parts.join(DOT);
}

function segQuota() {
  const cache = readCache();
  if (!cache) { kickRefresh(); return null; }
  if (Date.now() - cache.ts > CACHE_TTL) kickRefresh();

  const u = cache.usage;
  const parts = [];
  const add = (label, win) => {
    const p = isNum(get(win, 'percent')) ?? parseFloat(get(win, 'percent'));
    if (p === null || !isFinite(p)) return;
    const pct = Math.max(0, Math.min(100, p));
    parts.push(paintColor(GO_LAB, label) + ' ' + paintColor(levelColor(pct), Math.round(pct) + '%'));
  };
  add('5h', get(u, 'rolling'));
  add('7d', get(u, 'weekly'));
  add('30d', get(u, 'monthly'));
  return parts.length ? parts.join(DOT) : null;
}

// 跨系统 worktree 兜底：Windows 版 git 写的 .git 文件里是 D:/... 绝对路径，
// WSL 里 git 直接读会报 not a git repository；转成 /mnt/d/... 后用 --git-dir/--work-tree 读取
function resolveWindowsWorktreeGitDir(cwd) {
  let dir = normPath(cwd);
  while (dir && dir !== '/') {
    const dotGit = (dir === '/' ? '' : dir) + '/.git';
    try {
      const st = fs.statSync(dotGit);
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/mi.exec(fs.readFileSync(dotGit, 'utf8'));
        if (m) {
          let gd = m[1].trim().replace(/\\/g, '/');
          const wm = /^([A-Za-z]):\/(.*)$/.exec(gd);
          if (wm && process.platform !== 'win32') gd = '/mnt/' + wm[1].toLowerCase() + '/' + wm[2];
          else if (!path.posix.isAbsolute(gd)) gd = path.posix.resolve(dir, gd);
          if (fs.existsSync(gd)) return { gitDir: gd, workTree: dir };
        }
        return null;
      }
      if (st.isDirectory()) return null;     // 普通仓库 .git 目录，交给 git 原生处理
    } catch (e) { /* 继续向上找 */ }
    const i = dir.lastIndexOf('/');
    if (i <= 0) break;
    dir = dir.slice(0, i);
  }
  return null;
}

function segBranch(data) {
  const cwd = getCwd(data);
  if (!cwd) return null;
  try {
    let gitArgs = ['-C', cwd];
    // 分支用 rev-parse 快取（大仓库 / WSL 跨盘也只需几十毫秒），不受 git status 慢索引拖累
    let rb = spawnSync('git', [...gitArgs, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8', timeout: 800, windowsHide: true,
    });
    if (rb.status !== 0 || !rb.stdout) {
      const wt = resolveWindowsWorktreeGitDir(cwd);
      if (wt) {
        gitArgs = ['--git-dir=' + wt.gitDir, '--work-tree=' + wt.workTree];
        rb = spawnSync('git', [...gitArgs, 'rev-parse', '--abbrev-ref', 'HEAD'], {
          encoding: 'utf8', timeout: 800, windowsHide: true,
        });
      }
    }
    if (rb.status !== 0 || !rb.stdout) return null;
    const branch = rb.stdout.trim();
    if (!branch || branch === 'HEAD') return null;
    // WSL /mnt 跨盘 git status 要 1~2s+，跳过状态装饰，只显示分支
    if (process.platform === 'linux' && /^\/mnt\/[a-z]\//i.test(cwd)) {
      return paintColor(BRANCH, branch);
    }
    let out = branch;
    // 其余原生磁盘尝试补 ↑↓/*（status 失败/超时则只保留分支）
    try {
      const r = spawnSync('git', [...gitArgs, 'status', '-sb'], {
        encoding: 'utf8', timeout: 1500, windowsHide: true,
      });
      if (r.status === 0 && r.stdout) {
        const lines = r.stdout.split('\n').map(l => l.trim()).filter(l => l);
        const head = lines.length ? lines[0].replace(/^##\s+/, '') : '';
        const ahead = /\bahead (\d+)/.exec(head);
        const behind = /\bbehind (\d+)/.exec(head);
        if (ahead) out += '↑' + ahead[1];
        if (behind) out += '↓' + behind[1];
        if (lines.length > 1) out += '*';                     // 未提交改动
      }
    } catch (e) { /* ignore */ }
    return paintColor(BRANCH, out);
  } catch (e) { return null; }
}

function segTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return paintColor(TIME, pad(d.getHours()) + ':' + pad(d.getMinutes()));
}

const SEGMENT_FNS = {
  dir: segDir, model: segModel, effort: segEffort, time: segTime,
  context: segContext, cache: segCache, quota: segQuota, branch: segBranch,
};
const DEFAULT_SEGMENTS = ['dir', 'model', 'effort', 'time', 'context', 'cache', 'quota', 'branch'];

// ---------- stdin ----------
function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { resolve(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { resolve(''); }
    };
    try { process.stdin.setEncoding('utf8'); } catch (e) { /* ignore */ }
    process.stdin.on('data', (c) => chunks.push(Buffer.from(c, 'utf8')));
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    const t = setTimeout(finish, 2000);
    if (t && t.unref) t.unref();
  });
}

async function main() {
  const raw = await readStdin();
  if (!raw) return;

  let data;
  try { data = JSON.parse(raw); } catch (e) { return; }
  if (!data || typeof data !== 'object') return;

  const cfg = readConfig();
  const order = (cfg && Array.isArray(cfg.segments))
    ? cfg.segments : DEFAULT_SEGMENTS;

  // 支持换行点 '\n'：把字段分到多行（每行独立渲染）
  const rows = [[]];
  for (let i = 0; i < order.length; i++) {
    const name = order[i];
    if (name === '\n') { rows.push([]); continue; }   // 换行点
    // 模型和思考强度是一组：之间用空格，不插竖线
    if (name === 'model' && order[i + 1] === 'effort') {
      const m = SEGMENT_FNS.model(data);
      const e = SEGMENT_FNS.effort(data);
      const merged = [m, e].filter(Boolean).join(' ');
      if (merged) rows[rows.length - 1].push(merged);
      i++;
      continue;
    }
    const fn = SEGMENT_FNS[name];
    if (!fn) continue;
    const out = fn(data);
    if (out) rows[rows.length - 1].push(out);
  }

  const stops = getGradientStops();
  const lines = rows.filter(r => r.length).map((segs) => {
    if (stops) {
      // 整行渐变：每行从左到右逐字符插值（含分隔符与状态色，全纳入渐变）
      const plain = segs.map(stripAnsi).join(' │ ');
      return gradientText(stops, plain);
    }
    return segs.join(SEP);
  });
  if (lines.length) process.stdout.write(lines.join('\n'));
}

function printHelp() {
  console.log(`cc-go-statusline —— Claude Code 状态栏（专注 OpenCode Go）

用法：在 ~/.claude/settings.json 配置
  { "statusLine": { "type": "command", "command": "cc-go-statusline", "refreshInterval": 10 } }

零安装：{ "statusLine": { "type": "command", "command": "npx cc-go-statusline@latest" } }

字段（默认顺序，可用 config.segments 重排/删减，插 "\\n" 换行）：
  dir · model · effort · time · context · cache · quota · branch
  （dir：工作区根显示目录名，子目录显示 ~/相对工作区路径）
  （model：自动去掉尾部 [..] 变体后缀，如 [1m]）
  （cache：prompt_cache 缓存状态，caching_observed 为 true 才显示）
  （branch：原生磁盘带 ↑↓/*；WSL /mnt 跨盘只显示分支名）

配色（config.style）：
  default（预设默认：跟 Claude Code 主题灰）· solid（纯色，配 color）
  gradient（整行渐变）· custom（自由搭配，配 palette）
  gradient 预设：tokyo / catppuccin / rosepine / gruvbox / aurora，或 ["#起", "#止"]

token 优先级（从高到低）：
  1. 环境变量 OPENCODE_GO_API_KEY / OPENCODE_API_KEY / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_API_KEY
  2. 配置文件 ~/.config/cc-go-statusline/config.json 的 token
  3. ~/.claude/settings.json 的 env（同上几个 key）

配置文件（可选）：~/.config/cc-go-statusline/config.json
  { "segments": ["dir","model","effort","time","context","cache","quota","branch"], "style": "gradient", "gradient": "tokyo" }

子命令：
  cc-go-statusline config         打开配置器（点「一键生效」写入配置）
  cc-go-statusline install        接入 ~/.claude/settings.json 的 statusLine（npm -g 安装时自动执行）
  cc-go-statusline set '<json/base64>'  写入配置并自动接入 ~/.claude/settings.json 的 statusLine
  cc-go-statusline uninstall      移除 settings.json 的 statusLine 与 ~/.config 目录（卸载前运行）
  cc-go-statusline --version      版本号
  cc-go-statusline --refresh-go   立即刷新 Go 额度缓存
`);
}

if (args[0] === 'install') {
  install();
} else if (args[0] === 'set') {
  applyConfig(args[1]);
} else if (args[0] === 'uninstall') {
  uninstall();
} else if (args[0] === 'config') {
  serveConfig();
} else if (args.includes('--refresh-go')) {
  refreshGoUsage().then(() => process.exit(0), () => process.exit(0));
} else {
  main().catch(() => { try { process.stdout.write(''); } catch (e) { /* ignore */ } });
}
