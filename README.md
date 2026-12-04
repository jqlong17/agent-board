# Agent Board

**[中文](README.md) | [English](README.en.md)**

> **零外部依赖、Git 原生、Token 友好的多 AI Agent 协作看板与实时监控台**
> 不绑定任何厂商 SDK / MCP / 框架——让 **Antigravity (Gemini)、Cursor、Claude Code、Codex、Aider** 等不同 AI 编程助手在同一个 Git 仓库里零冲突并行协作。

---

## 实时监控页面预览（Mock 示例数据）

### 1. 任务列表与实时热更新（`agent-board serve`）
顶部展示总体目标进度条与 **当日正在运行 / 当日待审查 / 可领取 / 待前置 / 当日已完成** 5 张实时 KPI 卡。`READY` 里前置还没 `DONE` 的行只计入「待前置」，不计入「可领取」。下方分页展示每条任务的编号、短名称、目标、执行 Agent、状态、领取/完成时间与实时耗时（基于 SSE + `fs.watch`，无需手动刷新）：

![任务列表实时监控页](docs/screenshots/dashboard-tasks.png)

### 2. 多维度目标与进度对比（可选 `PROGRESS.json`）
在「目标与进度对比」Tab 中，清晰列出技术架构、UI 视觉、交互体验、数据与契约等各方向的完成百分比、目标定义、当前现状与剩余偏差（若仓库未配置 `PROGRESS.json`，总进度条与该 Tab 自动隐藏，零侵入）：

![目标与进度对比页](docs/screenshots/dashboard-progress.png)

---

## 它解决什么问题？

当你尝试同时开 2~4 个 AI Coding Agent 加速开发时，通常会遇到这些痛点：

1. **并行改同一文件 → 频繁合并冲突**：多个 Agent 不知道彼此改了哪里。
   - **解法**：每条任务声明 `Allowed Files`（文件白名单），派单前用 `agent-board conflict` 自动拦截重叠路径，配合 `git worktree` 物理隔离。
2. **多 Worker 同时领单 → TOCTOU 撞单**：大家各自读 `BOARD.md` 再改写，容易抢到同一条 `READY`。
   - **解法**：`agent-board claim` 用 OS 内核级原子锁（`fs.openSync(..., 'wx')` / `O_CREAT|O_EXCL`）串行化抢单，临界区内核对看板 + `git worktree list` + 单任务租约，再原子改写为 `CLAIMED` 并写入 `events.jsonl`。
3. **主 AI 反复读大文件/满屏日志 → Token 爆炸**：主 AI 每轮巡检都在浪费大量上下文。
   - **解法**：`agent-board check` 输出极简紧凑摘要（~100 tokens 替代整张看板 + 反馈簿），把机械活交给本地 CLI。
4. **黑盒执行，不知道进度和卡点**：任务谁在跑、跑了多久、卡在哪全靠人工翻聊天记录。
   - **解法**：`agent-board serve` 启动本地实时热更新 Web 监控页；Worker 踩坑统一写入 `FEEDBACK.md`，主 AI 每轮合入时闭环优化流程。
5. **不同 AI 工具互不兼容**：想混用最强推理模型做架构 + 高性价比模型写代码，但各自生态封闭。
   - **解法**：只依赖 **Git + Markdown + Node 内置模块**，任何能读写文件和跑命令的 AI 都能直接接入。
6. **任务有先后依赖，却一股脑标成 READY**：Worker 凭人话备注抢到未就绪的下游卡，或与进行中任务白名单撞车。
   - **解法**：备注写机器可解析的 `depends:A+B`；`agent-board ready` 派生可领队列（`CLAIMABLE` / `BLOCKED` / `WAVE0..N`）；`claim` 在前置未 `DONE` 时返回 `WAITING_ON`，与已 `CLAIMED` 白名单重叠时返回 `FILE_OVERLAP`。就绪态由依赖算出，不另存第二套状态。

---

## 作者最佳实践：Antigravity (Gemini) + Cursor 混编工作流

这套工具沉淀自作者真实的多语言客户端项目（单日稳定合入 35+ 任务、0 合并冲突、100% 通过自动化总门禁），最顺手的组合如下：

- **主架构师 AI — Antigravity (Gemini)**：
  - 负责 **原型设计、交互规范、技术架构**；拆 `READY` 任务卡时按 `docs/ARCHITECT-SKILL.md`（一张卡一件事、白名单互斥、先 `conflict` 再派单）；
  - Spec 是拆任务的可选前置：仓库已有自己的规范就沿用；没有则按 `docs/SPEC-TEMPLATE.md` 写，也可以不写 Spec 直接拆 `READY`。写了的话，合入后只追加验收记录；
  - 把控各维度目标与现状偏差（维护 `PROGRESS.json`），每攒一批 `IN_REVIEW` 统一审查合入并处理 `FEEDBACK.md`；拆完可跑 `agent-board ready` 核对波次。
- **并行执行 Worker — Cursor（可开 2~4 个窗口）**：
  - 每个窗口用 `agent-board claim --agent <唯一名>` 原子抢下一单可领任务 → 在独立 `git worktree` 中先红后绿写代码 → 跑通仓库总门禁 → 提交并回填 `IN_REVIEW` → 再 `claim` 领下一单。

```text
Antigravity (Gemini) 拆单 (READY) ─▶ Cursor Workers 用 claim 原子抢单 + worktree 隔离执行
         ▲                                                │
         └── 批量审查合入 + 读 FEEDBACK 优化流程 ◀── 跑通门禁交单 (IN_REVIEW) + 记录踩坑
```

---

## 1 分钟快速上手

需要 Node.js ≥ 18（**零第三方依赖**，无需 `npm install`）：

```bash
# 1. 初始化看板、反馈簿、Worker / 主架构师规程，以及可选的 Spec 模版
npx agent-board init

# 2. 启动实时热更新监控页（默认 http://127.0.0.1:4310）
npx agent-board serve --port 4310
```

> **自动拉起机制（幂等防重复）**：无需每次手动起服务——任意 Worker 首次执行 `agent-board claim --agent <name>` 领取任务时，CLI 会自动探测 `127.0.0.1:4310` 是否已在运行：
> - **未运行**：以原子锁在后台拉起监控服务并自动打开浏览器页面一次；
> - **已运行**：直接复用现有服务，**绝不重复启动进程或循环弹窗**（无头服务器/CI 可传 `--no-open` 或 `AGENT_BOARD_NO_AUTO_OPEN=1` 关闭自动开浏览器）。

如果你克隆了本仓库本地使用：

```bash
node bin/agent-board.mjs init --dir /path/to/your-repo
node bin/agent-board.mjs serve --board /path/to/your-repo/spec/tasks/BOARD.md --port 4310
```

---

## 如何让你的 AI 直接用起来？（可直接复制的提示词）

### 给「主架构师 AI」（如 Antigravity / Claude / GPT）
> 你是本项目的总架构师。先阅读 `ARCHITECT-SKILL.md` 并按它拆任务、合入（`agent-board init` 只在该文件缺失时放一份；原文在 agent-board 的 `docs/ARCHITECT-SKILL.md`）。你负责 `spec/tasks/BOARD.md`、`spec/tasks/FEEDBACK.md`、`spec/tasks/PROGRESS.json`，以及在需要时维护父 Spec。Worker 不写 Spec。
> 1. Spec 是拆任务的可选前置，不是门禁。仓库已有自己的 Spec 规范就沿用。没有规范时，可以按 `SPEC-TEMPLATE.md` 写成 `spec/YYYY-MM-DD-HHMM-*.md`，状态至少 `In Review` 再派单。你也可以不写 Spec，直接拆 `READY` 任务。
> 2. 拆解任务时，一张卡只做一件事，`Allowed Files` 互不重叠。先运行 `agent-board conflict --files <候选文件列表>`，通过后再写入 `BOARD.md`（状态 `READY`）并建好分支。必须等另一张卡合入后再做的，在备注写**机器可解析**的 `depends:FIX-09` / `depends:A+B+C`（短 id 仅唯一后缀可解析）。人话「建议先合」无效。拆完跑 `agent-board ready` 核对 WAVE。状态仍是 `READY`；`claim` 在前置都 `DONE` 前输出 `WAITING_ON`；与 `CLAIMED` 白名单撞车输出 `FILE_OVERLAP`。
> 3. 每轮巡检运行 `agent-board check`（含 ready 摘要）获取紧凑摘要，批量审查合入 `IN_REVIEW` 分支、关闭 `OPEN` 反馈，并更新 `PROGRESS.json`。若本轮有父 Spec，合入后把 Commit SHA、实际改动范围和未完成项追加到验收记录；已写过的记录只追加、不改写。

### 给「执行 Worker AI」（如 Cursor / Codex / Claude Code）
> 请阅读 `BOARD.md` 与 `WORKER-SKILL.md`，按顺序自主循环执行：
> 1. 可先 `agent-board ready` 看可领波次；再 `agent-board claim --agent <你的唯一名>` 原子抢单（勿手改 `BOARD.md`）。`CLAIMED` 开工；`WAITING_ON` / `FILE_OVERLAP` 换下一波或退出；`NO_READY_TASKS` 等待。可用 `--json`。
> 2. 在独立 `git worktree` 中仅修改任务卡规定的 `Allowed Files`，跑通仓库测试/门禁后提交，回填 `IN_REVIEW` 与 Commit SHA。
> 3. 若遇到流程或契约卡点，运行 `agent-board feedback --task <ID> --agent Cursor --cat <分类> --msg <描述>` 记录反馈。

---

## CLI 命令一览

| 命令 | 说明 |
| --- | --- |
| `agent-board init [--dir <path>] [--force]` | 初始化 `.agent-board/config.json`、`BOARD.md`、`FEEDBACK.md`、`WORKER-SKILL.md`、`ARCHITECT-SKILL.md`，并在缺失时放入可选的 `SPEC-TEMPLATE.md`（已有文件不覆盖） |
| `agent-board check [--board <path>] [--feedback <path>] [--json]` | 输出极简状态计数、`IN_REVIEW` 列表与 `OPEN` 反馈（省 Token） |
| `agent-board conflict --files <a,b> [--board <path>]` | 检测新任务白名单是否与活跃任务重叠（支持目录前缀与 `{a,b}` 展开） |
| `agent-board ready [--board <path>] [--json]` | 派生可领队列：`CLAIMABLE` / `BLOCKED(deps|files)` / `WAVE0..N`（参考 taskgraph/orbit：ready 由依赖算出，不另存状态） |
| `agent-board claim --agent <name> [--task <ID>] [--board <path>] [--json]` | **OS 级原子抢单**：只领 `READY` 且 `depends:` 前置皆 `DONE`、且 Allowed Files 不与 `CLAIMED` 重叠。否则 `WAITING_ON` / `FILE_OVERLAP`；无单 `NO_READY_TASKS` |
| `agent-board feedback --task <id> --agent <name> --cat <cat> --msg <msg>` | 向 `FEEDBACK.md` 追加一条 `OPEN` 闭环反馈 |
| `agent-board report --task <ID> --event <claimed/submitted/merged> [--agent <name>]` | 向 `.agent-board/events.jsonl` 追加精确生命周期事件（领取/交单/合入时间戳） |
| `agent-board serve [--port 4310] [--board <path>] [--host 127.0.0.1]` | 启动零依赖本地实时热更新监控页（SSE + `fs.watch`） |

并行 Worker 领单示例：

```bash
agent-board claim --agent Cursor-1
# CLAIMED FIX-02 branch=worker/fix-02-... card=[fix-02](...)
# 或: WAITING_ON FIX-09 task=FIX-11
# 或: NO_READY_TASKS

agent-board claim --agent Cursor-1 --json   # 便于脚本 / Agent 直接解析
```

---

## 可选：配置 `PROGRESS.json` 开启总进度条与多维对比

在 `BOARD.md` 同目录放置 `PROGRESS.json`（不放则自动隐藏）：

```json
{
  "project": "My Project",
  "goal": "交付 v1.0 核心版本",
  "tracks": [
    {
      "id": "architecture",
      "name": "技术架构",
      "weight": 0.35,
      "percent": 85,
      "target": "核心模块解耦，测试覆盖率 ≥ 85%",
      "current": "核心引擎与门禁已跑通",
      "gaps": "待补齐高并发压测",
      "sourceDoc": "docs/architecture.md"
    }
  ]
}
```

---

## 反馈与交流

欢迎任何建议、踩坑反馈或 PR：
- **GitHub Issues**：直接在本仓库提交 Issue
- **小红书**：搜索 **`ruskacoffee`** 联系作者交流多 AI 协作实践

## Changelog

见 [`CHANGELOG.md`](CHANGELOG.md)。

## License

[MIT](LICENSE)
