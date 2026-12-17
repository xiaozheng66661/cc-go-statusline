# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/) 规范，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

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
