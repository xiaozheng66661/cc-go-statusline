#!/usr/bin/env node
'use strict';

// cc-go-statusline —— Claude Code 状态栏，专注 OpenCode Go。
// 从 stdin 读 Claude Code 会话 JSON，打印一行 ANSI 彩色文本。
// 字段（默认顺序）：目录 · 模型 · 思考强度 · 上下文百分比 · Go 额度(5h/7d/30d) · git 分支
//
// OpenCode Go 额度走官方接口 https://opencode.ai/zen/go/v1/usage
// （与控制台同源），60s 缓存 + 后台子进程刷新，渲染不阻塞网络。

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
const DIM   = '\x1b[2m';

// 256 色前景
const c256 = (n) => `\x1b[38;5;${n}m`;

const MODEL  = c256(141);            // 紫
const DIR    = c256(81);             // 青蓝
const GO_LAB = c256(213);            // 粉紫
const BRANCH = c256(114);            // 绿
const SEPC   = c256(240);            // 分隔符暗灰

const SEP = ' ' + DIM + SEPC + '│' + RESET + ' ';
const DOT = DIM + SEPC + '·' + RESET + ' ';

const isNum = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const isStr = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const get = (o, k) => (o && typeof o === 'object' ? o[k] : undefined);

// ---------- 配置 & token ----------
const CONFIG_DIR  = path.join(os.homedir(), '.config', 'cc-go-statusline');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const CACHE_FILE  = path.join(CONFIG_DIR, 'usage-cache.json');
const LOCK_FILE   = path.join(CONFIG_DIR, 'usage-cache.lock');
const GO_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const CACHE_TTL  = 60 * 1000;
const LOCK_TTL   = 15 * 1000;

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
  catch (e) { return null; }
}

// token 优先级：环境变量 → 配置文件 → Claude Code settings.json
function getToken() {
  if (process.env.OPENCODE_GO_API_KEY) return process.env.OPENCODE_GO_API_KEY;
  if (process.env.ANTHROPIC_AUTH_TOKEN) return process.env.ANTHROPIC_AUTH_TOKEN;
  const cfg = readConfig();
  if (cfg && cfg.token) return cfg.token;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    return (s.env && s.env.ANTHROPIC_AUTH_TOKEN) || null;
  } catch (e) { return null; }
}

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

function levelColor(pct) {
  return pct < 50 ? c256(76) : (pct < 80 ? c256(220) : c256(196)); // 绿/黄/红
}

function getCwd(data) {
  return isStr(get(get(data, 'workspace'), 'current_dir')) || isStr(get(data, 'cwd'));
}

// ---------- 各字段段 ----------
function segDir(data) {
  const cwd = getCwd(data);
  if (!cwd) return null;
  const name = cwd.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || cwd;
  return paint(DIR, name);
}

function segModel(data) {
  const model = isStr(get(get(data, 'model'), 'display_name')) ||
                isStr(get(get(data, 'model'), 'id'));
  return model ? paint(BOLD + MODEL, model) : null;
}

function effortColor(level) {
  switch (level) {
    case 'low':    return c256(245); // 浅灰
    case 'medium': return c256(222); // 黄
    case 'high':   return c256(214); // 橙黄
    case 'xhigh':  return c256(208); // 橙
    case 'max':    return c256(196); // 红
    default:       return c256(222);
  }
}

function segEffort(data) {
  const effort = isStr(get(get(data, 'effort'), 'level'));
  return effort ? paint(effortColor(effort), effort) : null;
}

function segContext(data) {
  const cw = get(data, 'context_window');
  let pct = isNum(get(cw, 'used_percentage'));
  if (pct === null) {
    const inTok = isNum(get(cw, 'total_input_tokens'));
    const size = isNum(get(cw, 'context_window_size'));
    if (inTok !== null && size !== null && size > 0) pct = (inTok / size) * 100;
  }
  if (pct === null) return null;
  pct = Math.max(0, Math.min(100, pct));
  return levelColor(pct) + Math.round(pct) + '%' + RESET;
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
    parts.push(GO_LAB + label + RESET + ' ' + levelColor(pct) + Math.round(pct) + '%' + RESET);
  };
  add('5h', get(u, 'rolling'));
  add('7d', get(u, 'weekly'));
  add('30d', get(u, 'monthly'));
  return parts.length ? paint(DIM, 'go ') + parts.join(DOT) : null;
}

function segBranch(data) {
  const cwd = getCwd(data);
  if (!cwd) return null;
  try {
    const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8', timeout: 1500, windowsHide: true,
    });
    const branch = (r.status === 0 && r.stdout) ? r.stdout.trim() : null;
    return branch ? paint(BRANCH, '\u2387 ' + branch) : null;
  } catch (e) { return null; }
}

const SEGMENT_FNS = {
  dir: segDir, model: segModel, effort: segEffort,
  context: segContext, quota: segQuota, branch: segBranch,
};
const DEFAULT_SEGMENTS = ['dir', 'model', 'effort', 'context', 'quota', 'branch'];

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
  const order = (cfg && Array.isArray(cfg.segments) && cfg.segments.length)
    ? cfg.segments : DEFAULT_SEGMENTS;

  const segs = [];
  for (let i = 0; i < order.length; i++) {
    const name = order[i];
    // 模型和思考强度是一组：之间用空格，不插竖线
    if (name === 'model' && order[i + 1] === 'effort') {
      const m = SEGMENT_FNS.model(data);
      const e = SEGMENT_FNS.effort(data);
      const merged = [m, e].filter(Boolean).join(' ');
      if (merged) segs.push(merged);
      i++;
      continue;
    }
    const fn = SEGMENT_FNS[name];
    if (!fn) continue;
    const out = fn(data);
    if (out) segs.push(out);
  }

  if (segs.length) process.stdout.write(segs.join(SEP));
}

function printHelp() {
  console.log(`cc-go-statusline —— Claude Code 状态栏（专注 OpenCode Go）

用法：在 ~/.claude/settings.json 配置
  { "statusLine": { "type": "command", "command": "cc-go-statusline" } }

零安装：{ "statusLine": { "type": "command", "command": "npx cc-go-statusline@latest" } }

字段（默认顺序，可用 config.segments 重排/删减）：
  dir · model · effort · context · quota · branch

token 优先级（从高到低）：
  1. 环境变量 OPENCODE_GO_API_KEY / ANTHROPIC_AUTH_TOKEN
  2. 配置文件 ~/.config/cc-go-statusline/config.json 的 token
  3. ~/.claude/settings.json 的 env.ANTHROPIC_AUTH_TOKEN

配置文件（可选）：
  { "token": "oc_sk_xxx", "segments": ["dir","model","effort","context","quota","branch"] }
`);
}

if (args.includes('--refresh-go')) {
  refreshGoUsage().then(() => process.exit(0), () => process.exit(0));
} else {
  main().catch(() => { try { process.stdout.write(''); } catch (e) { /* ignore */ } });
}
