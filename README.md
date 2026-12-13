# cc-go-statusline

Claude Code CLI 状态栏，**专注 OpenCode Go** 场景 —— 单行蓝紫配色，显示你真正关心的信息。

```
omaha-system-fronted-vue-app │ deepseek-v4.1-flash │ low │ 37% │ go 5h 2% · 7d 9% · 30d 4% │ ⎇ master
```

- 🟦 目录 · 🟪 模型 · 🟨 思考强度 · 🟩 上下文百分比（绿/黄/红随占用变色）· 🟪 Go 额度（5h/7d/30d）· 🟩 git 分支

> 🖥️ 浏览器打开 [docs/preview.html](docs/preview.html) 看真实终端渲染效果（含颜色）。
> 🎛️ 想自己选配，打开 [docs/configurator.html](docs/configurator.html) —— 可视化勾选字段、拖排序、选配色，生成一句命令直接落地。

> 为什么是它？市面上 ccstatusline / ccsp / bouob 都是围绕 Claude 官方订阅做的（官方 rate limit、官方 cost），
> **没有一个支持 OpenCode Go 的额度**。这个包直接用官方接口拉 Go 的 5h / 周 / 月额度，和
> opencode.ai 控制台同源数据。

## 功能特性

- 实时读 Claude Code 会话 JSON（stdin），零依赖、零 token 消耗
- OpenCode Go 额度走官方接口 `GET /zen/go/v1/usage`，60s 缓存 + 后台子进程刷新，渲染不卡网络
- git 分支实时读取，非 git 目录自动隐藏
- token 自动从环境变量 / 配置文件 / Claude Code settings.json 三级获取
- 字段顺序、删减可用配置文件一行搞定

## 安装

```bash
npm install -g cc-go-statusline
```

## 快速开始

在 `~/.claude/settings.json` 加一行：

```json
{ "statusLine": { "type": "command", "command": "cc-go-statusline" } }
```

重启 Claude Code 即可。不想全局安装，也可以零安装跑：

```json
{ "statusLine": { "type": "command", "command": "npx cc-go-statusline@latest" } }
```

## 配置

### token（三级优先级，从高到低）

1. 环境变量 `OPENCODE_GO_API_KEY` 或 `ANTHROPIC_AUTH_TOKEN`
2. 配置文件 `~/.config/cc-go-statusline/config.json` 的 `token`
3. `~/.claude/settings.json` 的 `env.ANTHROPIC_AUTH_TOKEN`

大多数情况下**什么都不用配** —— 你已经在 Claude Code 里配了 Go 端点，包会直接从 settings.json 读 key。

### 字段顺序 / 删减

配置文件 `~/.config/cc-go-statusline/config.json`（可选）：

```json
{
  "segments": ["dir", "model", "effort", "context", "quota", "branch"]
}
```

| 键 | 含义 |
| --- | --- |
| `dir` | 当前目录名 |
| `model` | 模型名 |
| `effort` | 思考强度（low/medium/high/xhigh/max，模型不支持时不显示） |
| `context` | 上下文占用百分比（绿 <50%、黄 50–79%、红 ≥80%） |
| `quota` | OpenCode Go 额度（5h / 7d / 30d） |
| `branch` | git 当前分支 |

只留模型和额度：

```json
{ "segments": ["model", "quota"] }
```

## 项目结构

```
cc-go-statusline/
├── bin/cc-go-statusline.js   # CLI 入口（全部逻辑）
├── package.json
├── LICENSE
└── README.md
```

## 更新日志

- **0.1.0** — 首个版本：目录/模型/思考强度/上下文/Go 额度/git 分支，蓝紫配色，额度 60s 缓存。
