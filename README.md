# cc-go-statusline

[![npm version](https://img.shields.io/npm/v/cc-go-statusline.svg)](https://www.npmjs.com/package/cc-go-statusline)
[![license](https://img.shields.io/npm/l/cc-go-statusline.svg)](LICENSE)
[![node](https://img.shields.io/node/v/cc-go-statusline.svg)](package.json)
![platform](https://img.shields.io/badge/platform-Windows%20%7C%20WSL%20%7C%20Linux-0078d4)
![OpenCode Go](https://img.shields.io/badge/OpenCode%20Go-quota%205h%C2%B77d%C2%B730d-10b981)

**专为 OpenCode Go 做的 Claude Code 状态栏：直接显示 5h / 7d / 30d 额度**，带可视化配置器。

目录 / 模型 / 思考强度 / 时间 / 上下文 / 缓存 / Go 额度（5h·7d·30d）/ git 分支。

![可视化配置器](docs/screenshot.png)

![配置器演示：切换配色并一键生效](docs/configurator.gif)

```
project │ deepseek-v4.1-flash high │ 14:23 │ ● 37% │ cache 92% · 15:10 │ 5h 2% · 7d 9% · 30d 4% │ master↑1*
```

> 市面上多数状态栏工具围绕 Claude 官方订阅的 rate limit / cost 做，不支持 OpenCode Go 的额度。
> 本包直接调用官方 `GET /inference/go/v1/usage` 接口，与控制台同源，显示 5h / 周 / 月三档额度。

## 特性

- 实时读取 Claude Code 会话 JSON（stdin），零依赖
- OpenCode Go 额度 60s 缓存 + 后台子进程刷新，不卡渲染
- 上下文百分比前带状态圆点 `●`：<50% 绿、50–79% 橙、≥80% 红
- git 分支实时读取（原生磁盘含 ↑↓ 领先落后、`*` 未提交；WSL `/mnt` 跨盘只取分支名），非 git 目录自动隐藏
- 四套配色风格：预设默认（跟随 Claude Code 主题色）、纯色、渐变（东京夜/粉彩/玫瑰松/暖焰/极光/自定义）、自由搭配（逐字段配色，暗/亮可分开）
- 可视化配置器：字段与顺序单一列表（开关/拖动/↑↓/换行点）、配色风格与 Pickr 调色器、底部一键生效（提示生效倒计时），改完无需重启

## 安装

```bash
npm install -g cc-go-statusline
```

安装（`postinstall`）会自动把 `statusLine` 接入 `~/.claude/settings.json`：

- `command` 写成 `"node 绝对路径" "脚本绝对路径"`，不依赖 shell PATH
- 默认带 `refreshInterval: 10`（每 10 秒定时刷新，Claude Code 2.1.97+），改配置后旧会话也能很快更新
- 保留 `settings.json` 其他字段；若原来有别的 `statusLine`，覆盖前备份到 `~/.config/cc-go-statusline/prev-statusline.json`
- 本地 `npm install`（非 `-g`）不会改全局 `settings.json`

重启 Claude Code 即生效。

## 快速开始

```bash
cc-go-statusline config
```

会启动本地服务并打开浏览器配置器：

1. 顶部切到「字段与顺序」：用开关控制显隐、拖动或 ↑/↓ 排序，点「+ ⏎ 换行」插入换行点
2. 切到「配色风格」：选择预设默认 / 纯色 / 渐变 / 自由搭配并调整颜色（展开的配置会自动滚入视野）
3. 点「**一键生效**」——写入 `~/.config/cc-go-statusline/config.json`，并同步确保 `statusLine` 已接入；按钮上方会提示「最多 N 秒内自动刷新生效」（N = `settings.json` 的 `refreshInterval`，默认 10）

有 `refreshInterval: 10` 时最多 10 秒自动刷新（无需重启）；没有就重启 Claude Code。

不想开浏览器，也可以命令行直接写配置（合并写入，不覆盖 `token`/`theme` 等已有字段）：

```bash
cc-go-statusline set '{"segments":["dir","model","context","quota","branch"],"style":"gradient","gradient":"tokyo"}'
```

也可以直接打开 `docs/configurator.html`，用页面下方「复制到终端执行」拿到 `set` 命令。

零安装（手动配 `~/.claude/settings.json`，不享受自动接入/卸载还原）：

```json
{ "statusLine": { "type": "command", "command": "npx cc-go-statusline@latest", "refreshInterval": 10 } }
```

## 配置

配置文件：`~/.config/cc-go-statusline/config.json`

### 字段 `segments`

```json
{
  "segments": ["dir", "model", "effort", "time", "context", "cache", "quota", "branch"]
}
```

| 字段 | 说明 |
| --- | --- |
| `dir` | 目录：在 `project_dir`（工作区根）时显示工作区目录名（如 `featxxx`）；在工作区子目录时显示 `~/相对工作区路径`（`~` = 工作区根，如 `~/android`、`~/android/app/src`，随 `current_dir` 实时变化）；工作区外显示当前目录名；完整显示不截断 |
| `model` | 模型名（自动去掉 Claude Code 追加的尾部 `[...]` 变体后缀，如 `[1m]`） |
| `effort` | 思考强度（low/medium/high/xhigh/max） |
| `time` | 当前时间 HH:MM |
| `context` | 上下文占用百分比，前带状态圆点 `●`：<50% 绿、50–79% 橙、≥80% 红；刷新瞬态报 0/缺失时沿用同会话上次有效值防闪跳 |
| `cache` | 提示缓存状态（读 stdin 的 `prompt_cache`）：`caching_observed` 为 true 才显示；`warm` 时显示命中率 + 过期时间（本地 HH:MM，如 `cache 92% · 15:10`），否则 `cache:cold`；刷新瞬间短暂报 0/空时沿用同会话上次有效值防闪跳；默认勾选（老配置在配置器里也默认勾上） |
| `quota` | OpenCode Go 额度（5h / 7d / 30d） |
| `branch` | git 当前分支（原生磁盘附带 ↑↓ 领先落后和 `*` 未提交；WSL `/mnt` 跨盘只显示分支名；Windows 版 git 创建的 worktree `.git` 里 `D:/...` 路径会自动转 `/mnt/d/...` 读取） |

`segments` 里可插入 `"\n"` 实现多行；配置器里就是「+ ⏎ 换行点」。

### 配色

四种风格 `style`：

| 值 | 名称 | 效果 | 配套字段 |
| --- | --- | --- | --- |
| `default`（默认） | 预设默认 | 主文字继承 Claude Code 状态栏主题色（暗/亮/auto 自动跟随），分隔符取输入框边线色 | — |
| `solid` | 纯色 | 整行统一一个颜色（圆点 `●` 仍保持绿/橙/红状态色） | `color` |
| `gradient` | 渐变 | 整行逐字符渐变（忽略各字段色） | `gradient` |
| `custom` | 自由搭配 | 逐字段自定义；没配的字段回退到预设默认 | `palette` |

> 旧配置里的 `colorful` / `mono` 和扁平 `palette` 仍兼容，但配置器不再提供这两个风格。

**纯色 `solid`**

```json
{ "style": "solid", "color": "#5fd7ff" }
```

配置器里提供预设色块 + 自定义取色；不填或非法时回退预设默认。

**渐变 `gradient`**

```json
{ "style": "gradient", "gradient": "tokyo" }
```

预设名：`tokyo`（东京夜）、`catppuccin`（粉彩）、`rosepine`（玫瑰松）、`gruvbox`（暖焰）、`aurora`（极光）；旧名 `rainbow` / `violet` / `sunset` / `dracula` 仍可手动配置兼容，配置器不再显示。自定义起止色：

```json
{ "style": "gradient", "gradient": ["#ff3b30", "#5856d6"] }
```

**自由搭配 `custom`**

`palette` 支持分主题 `dark` / `light` 两套，也兼容扁平写法（暗/亮共用；同时存在时分主题优先）：

```json
{
  "style": "custom",
  "palette": {
    "dark":  { "dir": "#5fd7ff", "model": "#af5fd7", "time": "#8a8a8a", "sep": "#585858" },
    "light": { "dir": "#005faf", "model": "#5f00af", "time": "#777777", "sep": "#6c6c6c" }
  }
}
```

可覆盖：`dir` `model` `time` `cache` `branch` `quota`（额度标签）`sep`、`context_low/mid/high`（百分比低/中/高）、`effort_low/medium/high/xhigh/max`。值支持：

- `"#hex"` 纯色（配置器取色器用这种）
- `{ "gradient": ["#a", "#b"] }` 或 `"linear-gradient(#a, #b)"` 逐字符渐变
- `"darken(#hex, 20)"` / `"lighten(#hex, 20)"` HSL 明暗派生（高级写法手改 config.json）

**主题 `theme`**（可选）：`"dark"` 或 `"light"` 覆盖自动识别；不设则读 `~/.claude/settings.json` 的 `theme`（`auto` 时渐变/自由搭配按暗色处理；预设默认由 Claude Code 直接渲染主题色）。

### 上下文圆点颜色

| 占用率 | 颜色 | 暗色主题 | 亮色主题 |
| --- | --- | --- | --- |
| < 50% | 绿 | `#5fd700` | `#005f00` |
| 50% ~ 79% | 橙 | `#ff8700` | `#af5f00` |
| ≥ 80% | 红 | `#ff0000` | `#af0000` |

### Token（Go 额度接口）

优先级从高到低：

1. 环境变量 `OPENCODE_GO_API_KEY` / `OPENCODE_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`
2. 配置文件 `~/.config/cc-go-statusline/config.json` 的 `token`
3. `~/.claude/settings.json` 的 `env`（同上几个 key 任一）

一般不用额外配：用 OpenCode Go 接入 Claude Code 时，环境变量或 `~/.claude/settings.json` 的 `env` 里已经有 key。需要单独指定时可在 `~/.config/cc-go-statusline/config.json` 手动加 `"token": "oc_sk_..."`（配置器不会显示或回传 token）。

## 子命令

| 命令 | 作用 |
| --- | --- |
| `cc-go-statusline config` | 启动配置器并打开浏览器 |
| `cc-go-statusline set '<json/base64>'` | 合并写入配置并自动接入 `statusLine` |
| `cc-go-statusline install` | 手动执行接入（`npm -g` 安装时已自动调用） |
| `cc-go-statusline uninstall` | 还原/移除 `settings.json` 的 `statusLine` 并删除配置目录 |
| `cc-go-statusline --refresh-go` | 立即刷新 Go 额度缓存（不等 60s 过期） |
| `cc-go-statusline --version` / `--help` | 版本 / 帮助 |

## 使用说明

### 可视化配置器怎么用

1. `cc-go-statusline config` → 启动本地服务并打开浏览器（**已有配置自动回填**）
2. 左栏实时预览暗色/亮色终端效果
3. 右栏顶部两个 Tab，切换不会让左栏高度跳动：
   - **字段与顺序**：单一纵向列表；每行有中文名 + 示例值、`↑/↓` 微调、拖动排序、显示开关；隐藏字段原地灰显；点「+ ⏎ 换行」添加换行点（可拖动/删除）
   - **配色风格**：四种风格（预设默认 / 纯色 / 渐变 / 自由搭配）；渐变含色样预览；自由搭配支持亮暗共用开关、按暗/亮分别编辑、逐字段 Pickr 取色器与重置；展开的配置会自动滚入右栏可见区域
4. 点底部「**一键生效**」→ 写入 `config.json` 并确保 `statusLine` 已接入；按钮上方提示「最多 N 秒内自动刷新生效」
5. 本地一键生效模式不显示「配置预览/手动命令」输出区；直接打开 `docs/configurator.html` 时才显示并可复制命令兜底

### 多行状态栏

配置文件 `segments` 里插 `"\n"` 即换行：

```json
{
  "segments": ["dir", "model", "effort", "\n", "context", "quota", "\n", "branch"]
}
```

（配置器里拖 `⏎` 换行点就是生成这个。）

### 跨平台

- 需要 **Node.js ≥ 18**（包零依赖）
- Windows / macOS / Linux
- 配置器自动开浏览器：Windows `start`、macOS `open`、Linux `xdg-open`（没有时提示手动打开 URL）
- 配置统一在 `~/.config/cc-go-statusline/`
- 目录显示按 `workspace.current_dir` 相对 `workspace.project_dir`：工作区根显示目录名，子目录显示 `~/相对路径`
- **Windows + WSL 共用 worktree**：建议两边的 git 都执行 `git config --global worktree.useRelativePaths true`（Git ≥ 2.48），已有 worktree 可 `git worktree repair <路径>` 或手工改成相对 `gitdir:`；否则 Windows 版 git 写的 `D:/...` 路径在 WSL 里会报 `not a git repository`（状态栏已内置盘符转换兜底）
- WSL `/mnt` 跨盘仓库的 `git status` 很慢，分支段只显示分支名（不显示 `↑↓/*`），原生磁盘仍保留状态装饰

## 卸载

```bash
cc-go-statusline uninstall          # 清理 settings.json 的 statusLine + 配置目录
npm uninstall -g cc-go-statusline   # 删除命令本身
```

`cc-go-statusline uninstall` 会：

- 若 `settings.json` 的 `statusLine` 指向本工具：安装前有原 `statusLine` 就还原，没有就删除
- 删除 `~/.config/cc-go-statusline/`（配置、额度缓存、原 statusLine 备份）
- 如果 `statusLine` 已被你改成别的工具，跳过不动

## 文件位置

| 路径 | 说明 |
| --- | --- |
| `~/.config/cc-go-statusline/config.json` | 用户配置 |
| `~/.config/cc-go-statusline/usage-cache.json` | Go 额度缓存 |
| `~/.config/cc-go-statusline/usage-cache.lock` | 额度后台刷新锁（15 秒过期） |
| `~/.config/cc-go-statusline/display-state.json` | 上下文/缓存百分比防闪跳状态（按会话） |
| `~/.config/cc-go-statusline/prev-statusline.json` | 覆盖前的原 `statusLine` 备份 |
| `~/.claude/settings.json` | 写入/还原 `statusLine` |

## 项目结构

```
cc-go-statusline/
├── bin/cc-go-statusline.js   # CLI 入口（状态栏渲染 + 配置器服务）
├── docs/
│   ├── configurator.html     # 可视化配置器
│   ├── vendor/               # 离线 Pickr 调色器
│   ├── configurator.gif      # 配置器演示动图
│   └── screenshot.png        # README 截图
├── test/smoke.js             # 冒烟测试（临时 HOME，不碰真实配置）
├── package.json
├── LICENSE
└── README.md
```

## 开发与测试

```bash
npm test   # 跑 test/smoke.js：CLI、安装/卸载还原、配色与字段规则、配置器服务
```

测试全部使用临时目录作为 HOME，不会读写你真实的 `~/.claude` / `~/.config`。

更新记录见 [CHANGELOG.md](CHANGELOG.md)。
