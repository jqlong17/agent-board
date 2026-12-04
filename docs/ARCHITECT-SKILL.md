# ARCHITECT-SKILL

> English: Procedure for the chief architect when splitting work. A spec is optional. One card does one thing, with disjoint `Allowed Files`. Run `agent-board conflict` before marking a row `READY`. Workers implement the card; they do not redesign the contract.
>
> 主架构师拆任务时按本文件执行。Worker 只执行任务卡，不改契约。

---

## 1. 一张卡只做一件事

- 每张卡大约 30–60 分钟，有一个可单独验收的结果。
- 写清**目标**和**非目标**。超出非目标的改动另开一张卡。
- 每张卡有独立分支：`worker/<task-id>-<slug>`。

## 2. 白名单必须互不重叠

- 每张卡声明 `Allowed Files`。并行的 `READY` / `CLAIMED` 任务不得共享这些路径。
- 目录前缀算重叠：`src/rpc` 与 `src/rpc/dispatch.mjs` 冲突。
- 派单前运行：

```bash
agent-board conflict --files <候选文件列表>
```

- 有重叠就改边界或等对方合入，不要把该行标成 `READY`。
- 通过后再写入 `BOARD.md`（状态 `READY`）并建好分支。
- 必须等另一张卡合入后再做的，备注写机器可解析依赖（状态仍是 `READY`）：
  - `depends:POCKET-10C` 或 `depends:POCKET-10A+POCKET-10B+POCKET-10C`
  - 短 id（如 `depends:10C`）仅在看板里**唯一后缀匹配**时生效
  - 人话「建议先合」**不算**依赖——`claim` 会照领
- 派单后跑 `agent-board ready`：看 `CLAIMABLE` / `BLOCKED` / `WAVE0..N`。白名单与正在 `CLAIMED` 的卡重叠时，后卡会被 `FILE_OVERLAP` 挡住。
- Prior art：`taskgraph` / `orbit` / `spool`（DAG ready 队列）；`obra/superpowers`（文件冲突则勿并行）。

## 3. 任务卡里要有的字段

- 任务目标与非目标
- `Allowed Files` 与明确禁区
- 验收命令（仓库的总门禁，或这一张卡的定向测试）
- 若本轮有父 Spec，填写「所属父 Spec」

仓库要求先红后绿时，红灯测试由主架构师预置在任务分支上。没有这条约定时，在任务卡里写明：Worker 先写失败测试，再写实现。

## 4. Spec 是可选前置

- 仓库已有自己的 Spec 规范：沿用，不要改用 agent-board 的模版。
- 没有规范：可以按 `SPEC-TEMPLATE.md` 写成 `spec/YYYY-MM-DD-HHMM-slug.md`，状态至少 `In Review` 再派单。
- 也可以不写 Spec，直接拆 `READY` 任务。
- Worker 不新建、不回写 Spec。契约要改时，Worker 停手，由主架构师改。

## 4.1 跨端 / 同步类任务：先更新真源矩阵

涉及 Mac UI ↔ runtime ↔ `dsh-pocket-ios`（或「用户以为已同步」）的能力，标 `READY` 前必须对照并按需更新：

[`docs/技术设计/domain-truth-matrix-v1.md`](../../../docs/技术设计/domain-truth-matrix-v1.md)

- 任务目标若写「同步桌面 / 看见 Mac 会话 / 双向实时」，矩阵对应行标签须已是 `real` 或可验证 `proxy`；仍为 `stub` / `divergent` / `absent` 时，改目标措辞或先开「真源闭合」卡。
- 验收不得只用「RPC 200 + 单测绿」代替矩阵中的身份对齐 / 副作用对齐句。

## 5. 每轮合入

```bash
agent-board check
```

- 审查并合入 `IN_REVIEW`，关闭已经处理的 `OPEN` 反馈，更新 `PROGRESS.json`（仓库有这份文件时）。
- 本轮有父 Spec 时，把 Commit SHA、实际范围和未完成项**追加**到验收记录。已有记录只追加，不改写。
