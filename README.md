# cc-go-statusline

Claude Code CLI 状态栏，**专注 OpenCode Go** 场景 —— 三层配色（预设风格 / 整行渐变 / 自定义字段色），显示你真正关心的信息。

![可视化配置器](docs/screenshot.png)

```
omaha-system-fronted-vue-app │ deepseek-v4.1-flash │ low │ 37% │ 5h 2% · 7d 9% · 30d 4% │ ⎇ master
```

- 字段：目录 · 模型 · 思考强度 · 上下文百分比 · Go 额度（5h/7d/30d）· git 分支 —— 配色支持预设风格、整行渐变、自定义字段色（见「配色」）

> 🖥️ 浏览器打开 [docs/preview.html](docs/preview.html) 看真实终端渲染效果（含颜色）。
> 🎛️ 想自己选配，打开 [docs/configurator.html](docs/configurator.html) —— 可视化勾选字段、拖排序、选配色，生成一句命令直接落地。

> 为什么是它？市面上 ccstatusline / ccsp / bouob 都是围绕 Claude 官方订阅做的（官方 rate limit、官方 cost），
> **没有一个支持 OpenCode Go 的额度**。这个包直接用官方接口拉 Go 的 5h / 周 / 月额度，和
> opencode.ai 控制台同源数据。

## 功能特性

- 实时读 Claude Code 会话 JSON（stdin），零依赖、零 token 消耗
- OpenCode Go 额度走官方接口 `GET /inference/go/v1/usage`，60s 缓存 + 后台子进程刷新，渲染不卡网络
- git 分支实时读取，非 git 目录自动隐藏
- token 自动从环境变量 / 配置文件 / Claude Code settings.json 三级获取
- 字段顺序、删减可用配置文件一行搞定
- 三层配色：预设风格（默认灰/整行渐变/多彩）+ palette 命名色覆盖 + 真·逐字符渐变 / darken / lighten
- 整行渐变内置彩虹/紫蓝/黄昏/极光四套预设，支持自定义起止色

## 安装

```bash
npm install -g cc-go-statusline
```

安装时会自动把 `statusLine` 接入 `~/.claude/settings.json`（默认带 `refreshInterval: 10`，每 10 秒定时刷新），重启 Claude Code 即生效，无需手动改配置。

## 快速开始

安装后直接进入配置：

```bash
cc-go-statusline config
```

如果想把刷新间隔改长/改短（`refreshInterval`，Claude Code 2.1.97+）或自定义 `command`，可手动改 `~/.claude/settings.json`：

```json
{
  "statusLine": {
    "type": "command",
    "command": "cc-go-statusline",
    "refreshInterval": 10
  }
}
```

`refreshInterval` 让状态栏每 10 秒定时刷新：改了配置后**老会话也能很快生效**，Go 额度这类动态数据也更实时。不设的话，状态栏只在「会话启动 / 新消息」等事件时刷新，空闲的老会话不会自动更新（自动接入时已默认带上，已手动设过的值会保留）。

不想全局安装，也可以零安装跑：

```json
{ "statusLine": { "type": "command", "command": "npx cc-go-statusline@latest", "refreshInterval": 10 } }
```

## 配置

### 可视化配置器（推荐）

装好后直接跑：

```bash
cc-go-statusline config
```

自动打开浏览器配置器：点选字段、拖排序、选配色（含整行渐变），改完点「**一键生效**」直接写入配置并自动接入 `~/.claude/settings.json` 的 `statusLine`，重启 Claude Code 生效。

不起服务的话，也可以直接浏览器打开 `docs/configurator.html`，用「复制到终端执行」方式落地。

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

### 配色

配色分三层，从简单到进阶：

**1. 预设风格 `style`** —— 一套默认色：

| 值 | 效果 |
| --- | --- |
| `default`（默认） | 默认灰（主文字跟随 Claude Code 主题色，分隔符取输入框边线色） |
| `gradient` | 整行渐变（从左到右逐字符渐变） |
| `colorful` | 多彩（目录青 / 模型紫 / 额度粉 / 分支绿） |

> 旧配置里的 `style: "mono"` 仍兼容（统一灰底、无彩色），但配置器不再提供该选项。

```json
{ "style": "gradient" }
```

**2. 整行渐变 `gradient`** —— 仅 `style=gradient` 时生效，支持预设名或自定义起止色：

```json
{ "style": "gradient", "gradient": "rainbow" }
```

```json
{ "style": "gradient", "gradient": ["#ff3b30", "#5856d6"] }
```

预设名：`rainbow`（彩虹）、`violet`（紫蓝）、`sunset`（黄昏）、`aurora`（极光）。

**3. 命名色 `palette`** —— 覆盖预设里单个字段色，值支持 hex / 渐变 / 明暗函数：

```json
{
  "palette": {
    "dir": "#5fd7ff",
    "model": { "gradient": ["#af5fd7", "#87afff"] },
    "branch": "darken(#af5fd7, 20)"
  }
}
```

可覆盖字段：`dir` `model` `quota` `branch` `sep`，状态色 `context_low/mid/high`、`effort_low/medium/high/xhigh/max`。颜色值写法：

- `"#hex"` 纯色
- `{ "gradient": ["#a", "#b"] }` 或 `"linear-gradient(#a, #b)"` 逐字符渐变
- `"darken(#hex, 20)"` / `"lighten(#hex, 20)"` 明暗派生（HSL 空间）

## 卸载

两步，清理干净本包引入的所有痕迹：

```bash
cc-go-statusline uninstall          # 移除 settings.json 的 statusLine + 配置目录
npm uninstall -g cc-go-statusline   # 删除命令本身
```

`cc-go-statusline uninstall` 会自动清理：

- `~/.claude/settings.json` 里的 `statusLine`（仅当 command 指向本包；若安装前原本有别的 statusLine，会自动还原）
- `~/.config/cc-go-statusline/`（配置 + 额度缓存）

## 项目结构

```
cc-go-statusline/
├── bin/cc-go-statusline.js   # CLI 入口（全部逻辑）
├── package.json
├── LICENSE
└── README.md
```

## 更新日志

- **0.2.0** — 配色系统重构：预设风格（default/gradient/colorful，默认灰 = 终端默认色 + dim）、整行逐字符渐变（4 套预设 + 自定义起止色）、palette 命名色覆盖、darken/lighten 明暗派生；可视化配置器支持配色选择。
- **0.1.0** — 首个版本：目录/模型/思考强度/上下文/Go 额度/git 分支，蓝紫配色，额度 60s 缓存。
