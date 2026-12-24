# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/) 规范，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.3.1] - 2026-12-24

### 修复
- 无 `config.json` 时默认字段补上 `time`（`dir · model · effort · time · context · cache · quota · branch`），与 README / `--help` / 配置器默认一致
- `--help` 的 `set` 用法补 `<base64>`；README 补 `--refresh-go` 子命令与 `usage-cache.lock` 说明

## [0.3.0] - 2026-12-24

### 新增
- **安装自动接入**：`npm install -g` 时 `postinstall` 自动写入 `~/.claude/settings.json` 的 `statusLine`（node + 脚本绝对路径，默认带 `refreshInterval: 10`）；`set` 与配置器「一键生效」同步接入
- **卸载还原**：覆盖前备份原 `statusLine`，`uninstall` 时还原（原本没有则删除）并清理配置目录
- **四种配色风格**：`default` 预设默认、`solid` 纯色、`gradient` 渐变、`custom` 自由搭配（`palette` 支持 `dark`/`light` 分主题与 `time` 独立配色；旧 `colorful`/`mono` 与扁平 `palette` 兼容）
- **上下文状态圆点**：百分比前加 `●`，<50% 绿、50–79% 橙、≥80% 红（暗/亮主题各一套色）
- **`cache` 缓存字段**：读 stdin 的 `prompt_cache`——`caching_observed` 为 true 才显示；`warm` 时显示命中率 + 过期时间（本地 HH:MM），否则 `cache:cold`；可在配置器开关/排序（默认勾选），自由搭配色 `palette.cache`（默认沿用时间色）
- **渐变预设**：`tokyo`（东京夜）/ `catppuccin`（粉彩）/ `rosepine`（玫瑰松）/ `gruvbox`（暖焰）/ `aurora`（极光）；旧 `rainbow/violet/sunset/dracula` 后端仍兼容但配置器不再显示
- **目录段规则**：工作区根（`current_dir == project_dir`）显示工作区目录名（如 `featxxx`）；工作区子目录显示 `~/相对工作区路径`（`~` = 工作区根，如 `~/android`，随 `current_dir` 实时变化）；工作区外回退当前目录名；完整显示不截断
- **配置器调色器**：离线打包 Pickr（`docs/vendor`），支持色板/色相条/HEX 输入/预设色块/实时预览
- **配置器字段与顺序合并**：单一纵向列表（中文名 + 示例值 + 显隐开关 + 拖动/↑↓ 排序），隐藏字段留在原位灰显，换行点作为列表行
- **配置器布局**：顶部「字段与顺序 / 配色风格」两个 Tab，切换不改变两栏高度；右栏按内容高度定高，左栏两终端等分并底部对齐，「一键生效」吸底，自由搭配状态色默认折叠
- **自动化冒烟测试**：`test/smoke.js` + `npm test`，临时 HOME 覆盖 CLI、安装/卸载还原、权限、配色、字段规则、百分比防闪跳、配置器 `/config` `/vendor` `/apply`

### 修复
- WSL/首次安装后配置已写入但状态栏不生效（未接入 `settings.json` 的 `statusLine`）
- 默认灰 SGR dim 与 Claude Code 主题色叠加导致终端显示过暗；改为继承主题色 + 输入框边线色
- **WSL `/mnt` 大仓库分支不显示**：分支改用 `git rev-parse --abbrev-ref HEAD` 快取；`/mnt` 跨盘跳过 `git status`（原生磁盘仍补 `↑↓` 和 `*`），避免 1.5s 超时被杀；兼容 Windows 版 git 创建的 worktree（`.git` 内 `D:/...` 自动转 `/mnt/d/...` 后用 `--git-dir/--work-tree` 读取）
- **模型名去掉 `[1m]` 后缀**：Claude Code 在 `display_name` / `id` 末尾追加的 `[...]` 上下文变体标记不再显示
- **Go 额度不显示**：`getToken()` 兼容常见 token 变量名——`OPENCODE_GO_API_KEY` / `OPENCODE_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`，环境变量与 `~/.claude/settings.json` 的 `env` 都认
- **上下文/缓存百分比闪跳 0%**：同一会话上次有效值 2 分钟内遇到 0/空/极低瞬态值沿用上次值，避免 99% → 0% → 98%；同时修正 `hit_ratio: 0` 被误判为 null 的问题
- `openBrowser` 跨平台处理（非 Windows 不经 shell，命令缺失时提示 URL）
- 配置器打开时回填现有配置（新增 `/config` 路由）

### 变更
- 配置器不再提供 `mono` / `colorful` 风格（后端兼容旧配置）
- 配置器字段列表移除目录示例「切换」（实际路径完全由 `current_dir` / `project_dir` 决定），只保留思考强度示例切换
- 一键生效后持续提示「配置已写入，最多 N 秒内自动刷新生效」（N 读取实际 `refreshInterval`，默认 10），避免误以为未生效
- 配置器精简：移除顶部 logo 胶囊、底部提示与说明小字（必要信息改 tooltip）；输出预览/手动命令在本地一键生效模式下隐藏（静态打开仍保留展开兜底）；删除过期 `docs/preview.html`
- 配色风格区：风格胶囊与渐变方案加色样预览；自由搭配改为「亮暗共用」开关 + 条件显示的「编辑暗色/亮色」切换；未覆盖字段的默认按钮弱化为无边框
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
