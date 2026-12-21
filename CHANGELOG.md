# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/) 规范，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 修复
- **Go 额度不显示**：`getToken()` 兼容常见 token 变量名——`OPENCODE_GO_API_KEY` / `OPENCODE_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`，环境变量与 `~/.claude/settings.json` 的 `env` 都认（此前只认 `ANTHROPIC_AUTH_TOKEN`，用 `ANTHROPIC_API_KEY` 接入时额度段消失）

### 新增
- **配置器 token 输入**：底部新增「OpenCode Go token」输入框，点「一键生效」写入 `config.json` 的 `token`；`/config` 只回 `hasToken` 不回明文；支持一键「清除」
- **`cache` 缓存字段**：读 stdin 的 `prompt_cache`——`caching_observed` 为 true 才显示；`warm` 时显示命中率 + 过期时间（本地 HH:MM），否则 `cache:cold`；可在配置器开关/排序，自由搭配色 `palette.cache`（默认沿用时间色）
- **目录段精简**：子目录 ≤2 层完整显示，>2 层只留最后两层（`~/a/b/c/d/e/f` → `~/e/f`）；单个名字超 24 字符从头部精简保留尾部（`very-long-project-name` → `…long-project-name`）

## [0.3.0] - 2026-12-21

### 新增
- **安装自动接入**：`npm install -g` 时 `postinstall` 自动写入 `~/.claude/settings.json` 的 `statusLine`（node + 脚本绝对路径，默认带 `refreshInterval: 10`）；`set` 与配置器「一键生效」同步接入
- **卸载还原**：覆盖前备份原 `statusLine`，`uninstall` 时还原（原本没有则删除）并清理配置目录
- **四种配色风格**：`default` 预设默认、`solid` 纯色、`gradient` 渐变、`custom` 自由搭配（`palette` 支持 `dark`/`light` 分主题与 `time` 独立配色；旧 `colorful`/`mono` 与扁平 `palette` 兼容）
- **上下文状态圆点**：百分比前加 `●`，<50% 绿、50–79% 橙、≥80% 红（暗/亮主题各一套色）
- **配置器调色器**：离线打包 Pickr（`docs/vendor`），支持色板/色相条/HEX 输入/预设色块/实时预览
- **配置器布局**：右栏按内容高度定高，左栏两终端等分并底部对齐，「一键生效」吸底，自由搭配状态色默认折叠

### 修复
- WSL/首次安装后配置已写入但状态栏不生效（未接入 `settings.json` 的 `statusLine`）
- 默认灰 SGR dim 与 Claude Code 主题色叠加导致终端显示过暗；改为继承主题色 + 输入框边线色
- `openBrowser` 跨平台处理（非 Windows 不经 shell，命令缺失时提示 URL）
- 配置器打开时回填现有配置（新增 `/config` 路由）

### 变更
- 配置器不再提供 `mono` / `colorful` 风格（后端兼容旧配置）
- README 按当前流程重写

## [0.2.0] - 2026-12-13

### 新增
- **三层配色**：预设风格（default / gradient / colorful，默认 default = 终端默认色+dim，与 Claude Code 默认状态栏一致）+ 整行逐字符渐变（4 套预设 + 自定义起止色）+ palette 命名色
- **可视化配置器**：双栏（左 dark/light 终端预览、右配置），字段开关与顺序排序分区、拖拽排序
- **`config` 子命令**：启动本地服务并自动开浏览器，点「一键生效」直接写入配置
- **`uninstall` 子命令**：清理 settings.json 的 statusLine 与配置目录
- **功能增强**：git 状态（分支 + ↑↓领先落后 + `*` 未提交）、时间字段、目录智能截断、额度三档（5h/7d/30d）
- **换行点真·多行**：`segments` 支持 `\n` 断行，状态栏多行输出，配置器可插入/拖拽/删除换行点
- 字段可开关、可排序（字段开关区 + 顺序区）

### 修复
- buildConfig 保留换行点（此前换行点被过滤导致多行不生效）

### 变更
- 字符纯文本化（去图标/刷新时间），避免终端字体缺字
- 额度去掉 `go` 前缀（接口不返回套餐类型，写死会误导 Go Plus/Teams 用户）
- 额度接口更新到官方最新路径 `/inference/go/v1/usage`
- 配置器输出实时生成（移除「生成配置」按钮）

## [0.1.0] - 2026-12-13

### 新增
- 初始版本：Claude Code 状态栏（专注 OpenCode Go）
- 字段：目录 · 模型 · 思考强度 · 上下文百分比 · Go 额度 · git 分支
- token 三级获取（环境变量 / 配置文件 / Claude Code settings.json）
- Go 额度 60s 缓存 + 后台子进程刷新
