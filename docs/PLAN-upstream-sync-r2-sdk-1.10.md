---
类型: 实施方案
状态: 阶段 0–5 已执行（待 Git 收口）
创建: 2026-12-23
更新: 2026-12-23
适用: Percho 上游同步第二轮（Jaxton07/percho main `d7558f1` → 32sny/percho）
---

# 上游同步第二轮 + SDK 1.10.0：先升 SDK 基线，再落小修批，四个大特性各自立项

> **创建日期**：2026-12-23
> **状态**：阶段 0–5 已执行（2026-12-23）；遗留验证子项 1.7 / 1.8 / 2.4 已于 2026-12-24 补齐（见各勾选注记）
> **关联版本**：本方 `main` @ `7ac381b`（0.7.13，SDK 1.7.0）；上游 `main` @ `d7558f1`（2026-12-22，SDK 1.10.0）
> **任务真源**：用户 2026-12-23 对话指令「看看源作者更新了什么、还有哪些没对齐、要不要升 SDK 1.10.0」；上一轮真源 `docs/PLAN-upstream-sync-inventory.md`

## 一、目标与阶段边界

### 核心目标

1. **SDK 基线对齐**：`@earendil-works/pi-ai` / `pi-coding-agent` / `pi-mcp` 从 `1.7.0` 精确固定到 `1.10.0`，与上游 main 同一基线；三份补丁由工具重新生成并可幂等应用。
2. **补丁策略**：以上游 1.10.0 两份补丁为底，把本方独有改动重放上去。压缩行为**不变**（本方的暂停提示、宿主重试、摘要输入上限原样保留）。
3. **小修批**：落 8 条上游已修、本方仍缺的修复（见第五节 B 组）。
4. **清单更正与登记**：更正上一轮清单关于 `d10ee09` 的错误记录，完整登记上游基线 `83f4282` 之后的 37 条提交及历史漏记/空窗期补充条目（见附录）。
5. **大特性立项**：长期记忆、媒体预览与 Windows 链接、会话目标 `/goal`、定时任务四个方向，本期**只登记与定顺序**，每个方向实施前各出一份细化方案并单独获批。

### 交付契约

- 开工当天先跑一次全量，作为回归基线；升级与小修批完成后同一套命令全绿。
- `npx patch-package @earendil-works/pi-coding-agent` 与 `@earendil-works/pi-agent-core` 在删 `node_modules` 重装后仍可成功应用。
- 压缩暂停的两条实机分支（无可压缩内容、摘要失败）在 1.10.0 上复验通过。（注：2026-12-24 已随 D2 回退移除，保留记录）

### 非目标（Out of Scope）

- 不跟上游回退压缩为 SDK 原生（决策 D2，升级完成后单独评估）。→ **2026-12-24 已评估并改判：跟随上游 `d10ee09` 回退本方 m7，恢复 SDK 原生压缩**（见 D2 更新）。
- 不迁数据目录。既有裁决（`docs/PLAN-percho-feature-catalog.md` 决策 D1）是**跟随上游迁到 `~/.percho/agent`**，只因迁移不可逆而归入 P8 高风险项，须单独立项、单独批准；本期不执行，也不代表改判为不迁。
- 不接入 SSH 远程环境、桌宠、上游 CI 工作流。
- 不把联网搜索从 Tavily 换成上游的 DeepSeek Search。
- 不并行引入上游的自定义模型思考开关编辑器（`887005c`）。
- 不升 1.11.0。
- 未经用户明确要求不 commit / push / tag。

## 二、现有实现定位

### 2.1 可复用能力

| 能力 | 位置 | 说明 |
|---|---|---|
| SDK 升级阶段门 P0–P6、分片 S1–S4、测试四分类 | `docs/SDK-UPGRADE-PLAYBOOK.md` §4–§5 | 上两次升级已验证，本次直接套用 |
| SDK 安装冒烟 | `scripts/smoke-sdk.mts` | 第 1、28 行断言 `1.7.0`，改口径即可复用 |
| SDK 兼容回归 | `packages/backend/test/sdk-upgrade-compat.test.ts` | 上游 1.9.0 / 1.10.0 各改过一次，可对照补断言 |
| 压缩暂停实机夹具 | `.local/tmp/compaction-pause/`（`launch.cjs`、`mock-llm.mjs`、`verify.mjs`、截图） | 升级后复验用；若缺文件按原记录重建 |
| 消息控制宿主适配 | `packages/backend/src/session/message-control.ts` | 补丁独有面的本方接点 |
| Git 报错归一化 | `packages/desktop/src/main/git.ts:756-763`、`git-parse.test.ts` | 已覆盖上游 `ec9280d` / `cf6240e` 的主要文案 |
| UI 插件契约与构建链 | `packages/desktop/resources/ui-plugins/SPEC.md`、`percho-ui.d.ts`、`packages/desktop/src/renderer/src/plugins/host-api.ts`、`PluginBoundary.tsx`、`packages/desktop/src/main/ui-plugins/build.ts` | 新增接口按「SPEC + percho-ui.d.ts + host-api + build.ts SHIMS」同步扩展；插件身份鉴权依赖 `PluginBoundary` Context |
| `/` 与 `@` 菜单 | `packages/desktop/src/renderer/src/components/composer/use-slash-menu.ts`、`use-at-completion.ts` | 与上游同名，可移植方向键环绕 |
| ask_user 卡片 | `packages/desktop/src/renderer/src/components/session/AskUserCard.tsx` | 第 169、179 行直接截断且第 248 行选项说明缺截断；可移植上游 `942ed26` 限高与真截断提示方案 |
| Mermaid 渲染 | `packages/desktop/src/renderer/src/components/chat/MermaidBlock.tsx` | 已开启 `showFullscreenButton: true`（原生放大预览已存在）；缺明暗主题切换重绘、放大窗属性透传与流程图主题样式 |

### 2.2 不能直接复用 / 需重构的部分

| 问题 | 事实 | 影响 |
|---|---|---|
| 本方 SDK 落后三个次版本 | 三份 `package.json` 与实装均为 `1.7.0`；上游为 `1.10.0` | 上游 1.9.0 / 1.10.0 带的补丁能力本方都没有 |
| 补丁分叉 | 本方 coding-agent 补丁改 25 个文件，上游 1.10.0 版改 22 个；`agent-session.js` 本方 72 处、上游 68 处改动块 | 升级的主要成本，必须逐块重放 |
| 本方独有补丁文件 | `core/message-control.js`（约 643 行）与 `.d.ts` 只在本方补丁里 | 上游补丁不含，需手工迁到 1.10.0 基座 |
| 压缩接口分叉 | 本方补丁在 `CompactionRequestPolicy` 上多出 `describeError` / `onResult` / `retry`；SDK 1.10.0 原生类型里没有这三个字段 | 本次保留，但它是每次升级都要重放的固定成本 |
| 上游独有补丁面 | 上游 1.10.0 补丁多出：`core/sdk.js` 上下文不克隆优化（无 `context` 扩展时不克隆消息数组，源自 `7bed319`）、`setModel(..., { preserveThinkingLevel })`（源自 `6c42dbb`）、`prompt` 的 `onPendingInput`、`enqueuePreparedFollowUp`、待决命名空间 | 后三项与原生 `agent_before_settle` 边界守卫是 `/goal` 与定时任务的前置条件；前两项分别服务性能与小修批 `6c42dbb` |
| 上一轮清单的错误记录 | `PLAN-upstream-sync-inventory.md` §7 写「恢复原生压缩只在 side 分支、未并入 main」；实际上游 main 的 `d10ee09`（2026-12-01）已回退，且该提交从未被清单登记 | 本方 m7 跟随的是上游已放弃的设计，需更正记录 |
| 上游引用与本地未跟踪文件 | 编写初稿时本地 `upstream/main` 曾停在 `da480fb`，现已更新至 `d7558f1`；另工作区存在未提交的 `packages/backend/vitest.config.ts`、`packages/shared/vitest.config.ts` | 阶段 0 需先 `git fetch upstream` 确认无更新提交，并拍板两份未跟踪 `vitest.config.ts` 去留再开始基线冻结 |
| 媒体与链接基线缺席 | 本方 `markdown-link.ts` 只有 external / file / anchor / unsupported 四类，无盘符与 UNC 分类；没有上游的 `markdown-images.ts`、`media-file.ts`、`media-store.ts` | 上游媒体提交不能直接移植，要先补基线 |
| 后端模块缺席 | 本方没有 `backend/memory/`、`backend/schedule/`、`session/goal*.ts`、`agent-docs/` | 四个大特性都要新建模块 |

## 三、架构决策

### D1　SDK 目标版本：1.10.0（精确固定）

- 理由：与上游同一基线，上游 1.10.0 补丁可直接作为移植参照；1.11.0 没有上游补丁可参照，约 70 处改动块要自己移植。
- 范围：`packages/backend`（pi-ai、pi-coding-agent、pi-mcp）、`packages/desktop`（pi-ai、pi-coding-agent）、`packages/shared`（pi-coding-agent）三处声明同步到 `1.10.0`，`package-lock.json` 随之更新。依赖声明只写在 workspace 内，不动根 `package.json`。
- 1.11.0 作为后续独立升级，等上游先升并给出补丁参照后再做。

### D2　压缩路线：升级时原样保留本方 m7（2026-12-24 已改判：跟随上游回退）

- ~~理由：一次改动只换 SDK、不换行为，才能把回归归因到升级本身；本方暂停提示与宿主重试已实机验证。~~
- ~~保留内容：`CompactionRequestPolicy` 的 `describeError` / `onResult` / `retry`、`components/chat/CompactionPauseNote.tsx`、`composer/compaction-gate.ts`、`compaction-guard/` 全部模块、`docs/sdk.md` 的压缩口径。~~
- **2026-12-24 评估结论：选方案 1（跟随上游 `d10ee09` 完全回退 m7）**。理由：
  - 上游 12-01 已放弃该方向（`d10ee09`）；回退后 SDK 补丁与上游 1.10.0 补丁的差异只剩自研 `message-control`（agent-session.js 差 110 行 / d.ts 7 行 / index.d.ts 1 行 + 2 文件），未来升级几乎零冲突；
  - 回退前 m7 占 agent-session.js 补丁约 66%（15 hunk / ~694 行），1.10.0 升级的 46 个冲突大部分来自这里；
  - 保留的阈值提前压缩策略（`CompactionRequestPolicy.enabled/evaluate/normalizeMessage`，thresholdPct 80%）上游仍在用；失去的仅是有界摘要输入与暂停恢复 UI。
- **回退落地（2026-12-24）**：
  - SDK 补丁：`agent-session.js/.d.ts`、`index.d.ts` 对齐上游 1.10.0 + 仅重放 message-control 接线（`enableMessageControl` / `_messageControl` / `_startRunPrepared` 等）；`message-control.js` 的暂停判定改用 `_hostAwaitingUser`；删除 `CompactionPause` / `compaction_pause` / `onResult` / `describeError` / `retry` / `_hostPause` 等全部 m7 hunk。
  - 后端：`tools/compaction-guard/` 取上游版本（`extension.ts` 去掉 `session_before_compact` 有界摘要 hook，`request-policy.ts` 只留 `enabled/evaluate/normalizeMessage`，恢复 `guard.ts` 的 `decideTrigger`/冷却与 `trigger-marker.ts`）；`pi-backend.ts` 扩展创建去掉 `agentDir`；`session/registry.ts` 不再投影 `compactionPause`。
  - 共享/渲染：`shared/session.ts` 改用 `LegacyCompactionPause` + `readLegacyCompactionPause`（仅兼容旧会话快照/旧事件）；`task-notifications.ts`、`transcript/reducer.ts`、`transcript/types.ts` 同步；删除 `CompactionPauseNote.tsx` 及测试、`MessageList` 暂停提示渲染、`transcript.setCompactionPause`、`session-loading` 的暂停恢复；`SessionMeta` 去掉 `compactionPause`。
  - 测试：移植上游 `compaction-guard-extension/config/guard/marker`、`compaction-request`、`native-compaction-lifecycle/early-compaction/five-retries/request-validity/summary-input`、`retry-policy`、`compaction-bound/image`（适配本方 `dispose()` 与 helper shim 的 `pendingMessages/phase/agentActive`）；删除 `compaction-guard-cap.test.ts`、`CompactionPauseNote.test.tsx`、`message-control-sdk-g5.test.ts`；从 `message-control-sdk-compaction.test.ts` 删除 `host request policy and message control (P1-6-S3)` 整块与 host-pause 专用 helper，`message-control-sdk-retry.test.ts` 删 `retry-host-pause`；未移植上游 `context-output-retention.test.ts`（其断言已停止 context evaporation，而本方保留该独立功能）。
- 后续待议：是否移植上游统一错误卡 `ErrorCard` → **2026-12-24 已移植**：新增 `chat/ErrorCard.tsx`（与上游一致），`ErrorNote` / `SendErrorBar` / `ApprovalDock` / `InteractionDock` 统一改用 `ErrorCard`（`truncateDetail` 从 `@percho/shared` 导出，`ApprovalDock`/`InteractionDock` 失败显示可展开/可复制的 `ErrorCard`，`details`/`button` 键盘守卫，i18n 补 `interaction.responseFailed`，删旧 `.send-error` 样式，`typography.test.ts` 白名单加入重试标题行高，新增 `InteractionErrors.test.tsx` 4 例）。

### D3　补丁移植策略：上游为底 + 本方重放

1. 取上游 `d7558f1` 的 `patches/@earendil-works+pi-coding-agent+1.10.0.patch` 与 `@earendil-works+pi-agent-core+1.10.0.patch` 作为起点，在 1.10.0 的 `node_modules` 源码上应用。
2. 逐块重放本方独有改动，顺序固定：
   - `core/message-control.js` 与 `.d.ts` 两个新文件整体迁入；
   - `agent-session.js` 与 `agent-session.d.ts` 中的 `_hostPause`、`_hostAwaitingUser`、`_messageControl` 接线；
   - `CompactionRequestPolicy` 的三个扩展字段及其调用点。
3. 上游 1.10.0 补丁里本方没有的部分（`core/sdk.js` 无扩展监听时不克隆上下文、`setModel` 的 `preserveThinkingLevel` 选项、`onPendingInput`、`enqueuePreparedFollowUp`、待决命名空间）**一并带上**，不裁剪。
4. `patches/thinking-orbs+0.3.1.patch` 先原样应用；应用失败则对该包重新生成。
5. 两份补丁必须成对；类型声明与运行时同步修改。

错误处理：任何改动块在 1.10.0 源码中找不到等价落点时停手，写明缺失的符号与位置，不用 stub 绕过，不手改 `.patch` 文本。

### D4　执行顺序

```
阶段 0  基线（全量测试 + 快照）
  → 阶段 1  SDK 1.10.0 固定依赖 + 补丁移植（P1）
  → 阶段 2  SDK 基底验收（P2）与分片复验（P3–P4）
  → 阶段 3  压缩暂停实机复验（P5）
  → 阶段 4  小修批（8 条）
  → 阶段 5  清单更正与登记、文档同步
  → 停手，等 Git 收口指令
```

大特性的建议顺序（每个开工前另出细化方案）：

1. **媒体预览与 Windows 链接**：不依赖 SSH 与 SDK 新接口，且能关掉本方已登记的「Windows 本地链接无响应」缺陷。
2. **会话目标 `/goal`**：SDK 升级后前置接口齐备。
3. **定时任务**：与 `/goal` 共用受理、审批与复核流程，排在它之后。
4. **长期记忆**：需要先定存储方案，独立于其他三项。

### D5　大特性的已知前置条件（细化方案必须先核实）

| 方向 | 上游提交 | 前置条件 | 立项门槛 |
|---|---|---|---|
| 媒体预览与 Windows 链接 | `4c05dc2`、`ed9ceec`、`1f7aa3f`、`42a249a`、`de22c9c`（仅 UNC 确认）、`9fd67ea`（Mermaid） | 本方需先建图片与媒体读取基线 | **安全边界**：上游 `1f7aa3f` 放开了工作区外绝对路径媒体的读取。本方默认**不放开**：工作区外路径须用户确认后读取，未经确认按失败处理（fail-closed） |
| 会话目标 `/goal` | `d7558f1` | 补丁提供 `prompt(text, { onPendingInput })` 与 `agent_before_settle` 边界守卫，加上游独立核验模型（`goal-model.ts` 调用 `completeSimple`） | 相关接口在升级后的本方补丁与模型调用层逐一核实可用 |
| 定时任务 | `36c8b0e`、`3694a0c` | 补丁提供 `enqueuePreparedFollowUp`；本方需有会话排队与审批流程的复用点 | 核实该接口与排队复用点；结果不确定时暂停待查 |
| 长期记忆 | `098ecb9`、`49be287` | 上游后端模块 `memory/` 共 9 个文件（`service.ts` 约 20 KB 为核心） | **存储方案未核实**：上游提交说明提到 SQLite，本方没有 SQLite 依赖，现有持久化为文件式（`json-store.ts`、频道 `MESSAGES.md`）。细化方案须先读上游 `repository.ts` 确认存储介质，再定本方用文件式还是引入 SQLite |

### D6　本期明确不做

SSH 远程系列（`e22404d`、`53d002a`、`e6b0c8c`、`f0dd23a`、`7b49af9`、`bc02c97`）、桌宠相关（`cdaa0d0`、`487a53e`、`42a249a` 的桌宠部分）、上游 CI（`8476c65`、`0559966`、`1bfddf7`）、README 截图（`6cf88e7`）、社区包目录离线快照（`027682e`，低优先，可日后独立立项）、按环境开关 Skills / MCP（`f8f3b67`，依赖 SSH 环境概念）。

## 四、执行状态机 / 核心时序

```
[阶段 0] 基线
  只读盘点 → 旧版本全量 typecheck / test / lint → 记录基线数字与证据路径
  失败：基线本身不绿 → 停手，先修基线

[阶段 1] 固定依赖 + 补丁移植
  三处 package.json 精确固定 1.10.0 → npm ci → 在 node_modules 应用上游 1.10.0 补丁
  → 重放本方独有改动块 → patch-package 显式包名重新生成 → typecheck
  失败：改动块无等价落点 → 停手，记录缺失符号
  校验：删 node_modules 重装 → patch-package 仍成功

[阶段 2] 基底验收与分片
  scripts/smoke-sdk.mts（断言改 1.10.0）→ backend 冷启动建会话、收发一轮
  → S1 核心路由 / S2 取消结算 / S3 双暂停 / S4 重试恢复
  → 对照上游 1.9.0、1.10.0 新增的兼容测试补本方断言
  失败：核心事件形状断裂 → 停手；单个测试失败按四分类归因

[阶段 3] 压缩暂停实机复验
  隔离 Electron + 本地 mock 模型
  → 分支一：无可压缩内容 → 暂停提示渲染、排队保留、后续请求被拦
  → 分支二：摘要失败 → 退避重试后提示带错误详情
  失败：任一断言不过 → 停手，不得改压缩行为来迁就升级

[阶段 4] 小修批
  逐条：先写失败测试（RED）→ 最小改动 → 定向测试通过 → 记入证据
  每条独立可回退；某条受阻则记录并跳过，不阻塞其余

[阶段 5] 文档同步
  更正 PLAN-upstream-sync-inventory.md → 登记 83f4282..d7558f1 的 37 条与历史补记条目 → 同步 docs/sdk.md、HANDOVER 断点

[收口] 全量复跑，与阶段 0 基线对比 → 停手等指令
```

## 五、受影响文件与变更策略

### A 组：SDK 升级

| 模块 | 目标文件 | 变更类型 | 核心策略 |
|---|---|---|---|
| 依赖声明 | `packages/backend/package.json`、`packages/desktop/package.json`、`packages/shared/package.json`、`package-lock.json` | 修改 | 精确固定 `1.10.0`，三处同步 |
| 补丁 | `patches/@earendil-works+pi-coding-agent+1.7.0.patch` → `…+1.10.0.patch` | 弃用旧 / 新增新 | 上游为底 + 本方重放（D3） |
| 补丁 | `patches/@earendil-works+pi-agent-core+1.7.0.patch` → `…+1.10.0.patch` | 弃用旧 / 新增新 | 同上 |
| 补丁 | `patches/thinking-orbs+0.3.1.patch` | 修改（仅在应用失败时） | 对该包重新生成 |
| 冒烟 | `scripts/smoke-sdk.mts` | 修改 | 第 1、28 行版本口径改 1.10.0 |
| 兼容测试 | `packages/backend/test/sdk-upgrade-compat.test.ts`、`test/helpers/subagent-workflow.ts` | 修改 | 对照上游 1.9.0 / 1.10.0 的改动补断言；不照搬依赖 SSH 的用例 |
| 类型适配 | `packages/backend/src/session/extension-dialog-host.ts`、`session/registry.ts` | 修改（仅当类型不兼容时） | 两处含 `1.7.0` 字样注释，按 1.10.0 类型核对 |
| 文档 | `docs/sdk.md` | 修改 | 版本号改 1.10.0；压缩口径保持本方版本 |

### B 组：小修批（8 条）

> 注：下表桌面渲染层简写路径均位于 `packages/desktop/src/renderer/src/` 下；`76769c0` 与 `7bed319` 因双端组件结构差异较大，开工前先核实本方真实落点再动手。

| 上游提交 | 目标文件 | 变更类型 | 核心策略 |
|---|---|---|---|
| `942ed26` ask_user 卡片限高 | `packages/desktop/src/renderer/src/components/session/AskUserCard.tsx`（第 169、179 行直接截断；第 248 行 `option.description` 缺截断）及测试 | 修改 | 卡片最高 60% 窗口高度，顶部与底部行固定，中间滚动；标签与说明（两行）超长省略，仅在真实溢出截断时显示全文提示 |
| `f32cdc1` 回放保留错误字段 | `packages/backend/src/session/messages.ts`（第 463-471 行尾片）及测试 | 修改 | 拆分带工具的回复轮时，尾片带上 `stopReason` / `errorOmitted` / `errorMessage`；与 `e86ff95` 的省略集预扫调和（不改 `assignEntryIds`） |
| `6c42dbb` 切模型保留思考档位 | `packages/backend/src/pi-backend.ts`（约第 1915 行 `setModel`）、`packages/desktop/src/renderer/src/stores/sessions.ts`、`packages/shared/src/ipc-channels.ts` 及测试 | 修改 | 直接复用阶段 1 补丁带入的 `setModel(model, { preserveThinkingLevel: true })`；在 `pi-backend.ts` 补 `modelSettingWrites` 串行写锁并返回 `{ thinkingLevel }` 给前端 store 同步 |
| `de5b576` 菜单方向键环绕 | `packages/desktop/src/renderer/src/components/composer/use-slash-menu.ts`、`use-at-completion.ts` 及测试 | 修改 | 上箭头在首项时移到末项，下箭头在末项时移到首项 |
| `b58028d` UI 插件状态持久化 | `packages/desktop/resources/ui-plugins/SPEC.md`、`percho-ui.d.ts`、`packages/desktop/src/main/ui-plugins/build.ts`（`SHIMS`）与新增 `plugin-state.ts`、`packages/desktop/src/main/index.ts`、`packages/desktop/src/main/ipc/ui-plugins.ts`、`packages/desktop/src/renderer/src/plugins/host-api.ts`、`PluginBoundary.tsx`、新增 `plugin-state.ts`、`packages/shared/src/ipc-channels.ts` 与 `ui-plugins.ts` | 新增 / 修改 | 通过 `@percho/plugin-api` 与 `window.PerchoUI.hooks` 暴露 `usePluginState(key, fallback)`；插件名由 `PluginBoundary` Context 注入（防跨插件读写），受启用与信任门控；按插件分片落盘 `userData/ui-plugin-state/<名>.json`，限 64 键、64 KiB、300 ms 防抖合批与退出前刷盘；同步契约与 `SHIMS` |
| `9fd67ea` Mermaid 主题与放大修正 | `packages/desktop/src/renderer/src/components/chat/MermaidBlock.tsx`、`packages/desktop/src/renderer/src/styles/globals.css` 及测试 | 修改 | 保留已有 `showFullscreenButton: true` 放大预览；移植 `key={props.isDark ? "dark" : "light"}` 切换重绘、`onOpenModal` 透传 `data-mermaid-authored-config` 与流程图样式（颜色只用 `docs/ui.md` token，不新增 UI 形态） |
| `76769c0` 状态文案 | 核实本方 `MetaGroup.tsx` / `ToolCallCard.tsx` / `tool-label.ts` 及 `packages/desktop/src/renderer/src/i18n/`（**不改 `use-shown-working.ts`**，该 hook 仅为 1500ms 信号防抖） | 修改 | 上游改的是本方不存在的 `ActivityStatusRow` 体系；先核实本方工具摘要链路，仅移植 Bash 常见命令细分动作文案，Code Mode 嵌套工具实时状态若需改动 `shared` 事件流则另行评估并记录边界 |
| `7bed319` 长正文渲染性能 | `packages/desktop/src/renderer/src/components/chat/MessageList.tsx`、`Markdown.tsx`（或拆出纯文本段落辅助函数）、`globals.css` | 修改 | 只取渲染部分：`followingRef` 状态去重、`railTick` 仅在可见轮次变化时更新，以及超长纯文本段落按句分段渲染（本方无 `plain-paragraph.ts`，实施前先核实纯文本渲染链路）；`core/sdk.js` 上下文不克隆优化已随阶段 1 补丁带入 |

### C 组：文档

| 模块 | 目标文件 | 变更类型 | 核心策略 |
|---|---|---|---|
| 清单更正 | `docs/PLAN-upstream-sync-inventory.md` | 修改 | §7 更正 `d10ee09` 记录；新增 §8 登记 `83f4282..d7558f1` 全部 37 条与历史补记条目裁决 |
| 简报对齐 | `docs/RESEARCH-upstream-feature-gap-2026-12.md` | 修改 / 重命名 | 补全 YAML frontmatter、去 `PLAN-` 前缀并声明以本方案为唯一执行真源 |
| 交接 | `HANDOVER.md` | 修改 | 写入新断点 |

## 六、测试设计与验证

### 最窄验证命令

```powershell
npm run typecheck
npm test -w @percho/backend -- <单个测试文件>     # 定向
npx vitest run --no-file-parallelism              # 在 packages/backend 目录跑全量（并行会超时抖动）
npm test -w @percho/desktop                       # 桌面全量
npx vitest run                                    # 在 packages/shared 目录跑
npx patch-package @earendil-works/pi-coding-agent --error-on-fail
npx patch-package @earendil-works/pi-agent-core --error-on-fail
npm run lint
```

### 基线

上一轮记录的参考数字：backend 126 文件 / 1289 项、desktop 141 文件 / 1752 项、shared 5 文件 / 37 项。之后本方又有约 20 条提交，**这些数字已过期**，以阶段 0 当天实跑结果为准。

### RED 阶段预期失败断言（小修批）

| 条目 | 预期失败断言 |
|---|---|
| `942ed26` | 长问题列表渲染后卡片高度不超过窗口高度的 60%，且中间区域可滚动 |
| `f32cdc1` | 一条含可见正文与工具调用、带 `stopReason: "error"` 的历史回复，回放后尾片带错误字段 |
| `6c42dbb` | 会话思考档位为 `high` 时切换模型，切换后档位仍为 `high` |
| `de5b576` | 菜单首项按上箭头，高亮移到末项 |
| `b58028d` | 插件写入状态 → 模拟重启重新加载宿主 → 读回同值；超过限额的写入被拒绝 |
| `9fd67ea` | 切换明暗主题时 Mermaid 图表重绘且样式跟随，放大弹窗保留 `data-mermaid-authored-config` 属性 |
| `76769c0` | 本方工具状态摘要（`MetaGroup` / `ToolCallCard`）对常见 Bash 命令显示对应细分动作文案（中英文各一），而非通用「正在执行命令」 |
| `7bed319` | `following` 未变化或可见轮次未变时滚动不触发多余状态刷新，且超长单段纯文本分片渲染可降低单节点排版体积 |

### GREEN 阶段验收标准

- 上表断言全部通过，全量测试不低于阶段 0 基线。
- S1–S4 分片无「接口缺失」类遗留；如有，按四分类记录并停手。
- 压缩暂停两条实机分支复验通过，截图落盘。
- `npm run lint` 0 error；`scan-hardcoded.py` 在本次触及的界面文件上无新增命中。
- 测试结论按实际结果写，未跑的检查明说未跑。

### 未覆盖（不在本期承诺内）

- production build 与 Windows 安装包：阶段 1–P6 的跨平台构建与验包在 Git 收口、发版时另跑。
- 真实模型下的多轮长任务：压缩与分片复验使用本地模拟模型。

## 七、实施步骤与验收清单

### 阶段 0　基线

- [x] 0.1 获批后执行 `git fetch upstream` 确认 `upstream/main` 无 `d7558f1` 之后的新提交；并按 `SDK-UPGRADE-PLAYBOOK.md` §3.1 先与用户拍板当前工作区未跟踪文件（`packages/backend/vitest.config.ts`、`packages/shared/vitest.config.ts`）的去留（已确认 `upstream/main` = `d7558f1`；两份 `vitest.config.ts` 保留在未跟踪状态待收口）
- [x] 0.2 旧版本下实跑 typecheck、三包全量测试、lint，记录数字与证据路径到 `.local/tmp/sdk-1100/baseline/`
- [x] 0.3 按 `SDK-UPGRADE-PLAYBOOK.md` §2 盘点本方依赖的补丁私有接口，§3 做升级前快照

### 阶段 1　固定依赖与补丁移植

- [x] 1.1 三处 `package.json` 精确固定 `1.10.0`，`npm ci`，核对 `package-lock.json` 差异只含 pi 相关包
- [x] 1.2 取上游两份 1.10.0 补丁，在 `node_modules` 源码上应用
- [x] 1.3 迁入 `message-control.js` 与 `.d.ts`，重放 `_hostPause` / `_hostAwaitingUser` / `_messageControl` 接线
- [x] 1.4 重放 `CompactionRequestPolicy` 三个扩展字段及调用点
- [x] 1.5 应用 `thinking-orbs` 补丁，失败则重新生成（已应用，干跑确认已生效）
- [x] 1.6 `patch-package` 显式包名生成两份 1.10.0 补丁，删除旧的 1.7.0 补丁文件
- [x] 1.7 删 `node_modules` 重装，确认两份补丁可幂等应用；`npm run typecheck` 零错（2026-12-24 实跑：`rm -rf node_modules && npm ci` 24s 完成，`postinstall` 自动应用 3 份补丁；SDK 1.10.0 与 `retryLastFailedTurn` / `tryAcquireIdleLease` / `setCompactionPolicy` / `enableMessageControl` / `compactionPause` / `message-control.js` 均就位；三包 typecheck 0 错、`smoke-sdk` 通过）
- [x] 1.8 核对 Windows 下 MCP 启动（2026-12-24 实机验证 `.local/tmp/mcp-embedded-args/verify.mjs`）：`command`+`args` 拆分配置 PASS（连上并列出工具）；`command` 内嵌参数（引号/不加引号）均 FAIL（`MCP connection closed`，SDK 1.10.0 `StdioTransport` 直接 `crossSpawn(command, args)` 不拆分）。已在 `packages/backend/src/mcp/config-validation.ts` 增加校验错误：`command` 带空白且非完整引号路径/非真实文件时提示把参数拆到 `args`（Windows 上 `npx`/`pnpm` 用 `cmd` + `["/c", ...]`），并在 `mcp-config.test.ts` 加回归；用户现有 `~/.pi/agent/mcp.json` 已使用 `cmd /c npx ...` 写法不受影响

### 阶段 2　基底验收与分片

- [x] 2.1 改 `scripts/smoke-sdk.mts` 版本口径并运行通过
- [x] 2.2 backend 冷启动：创建会话、发送、收流式增量与完成事件、历史回放一致
- [x] 2.3 S2 取消结算、S3 双暂停、S4 重试恢复通过
- [x] 2.4 对照上游 1.9.0 / 1.10.0 的兼容测试改动，补本方适用的断言（2026-12-24 已移植并全绿：`compaction-request-core.test.ts` 上游 1.10.0 版 11 项；`sdk-upgrade-compat.test.ts` 补 1.9.0 新增会话目录归属测试与 1.10.0 强化断言；`sdk-model-diagnostics.test.ts` 改用 1.10.0 的旧 Radius balanced 回退测试；新增 `sdk-model-selection-compat.test.ts`（1.10.0）与 `packages/desktop/test/sdk-session-export-compat.test.ts`（1.10.0）。未移植的大体量新测试（mcp-pending/reconnect/stdio-startup、native-compaction、session-archive 等）依赖上游新架构（待处理 MCP 边界/SSH/会话归档），本方不适用。另在 `helpers/subagent-workflow.ts` 置空 `PI_PACKAGE_DIR`：在 Percho 自带的代理终端里该变量指向已安装应用的旧 `pi-package`，会让 SDK 导出模板读到旧版并误报统计差异）

### 阶段 3　压缩暂停实机复验

- [x] 3.1 分支一（无可压缩内容）8 项断言通过（`verify.mjs` 8/8）
- [x] 3.2 分支二（摘要失败）6 项断言通过，提示带错误详情（`verify-failed.mjs` 6/6，`summarization=6`）
- [x] 3.3 加一条断言：请求前压缩会计入刚受理、尚未发送的输入（`message-control-sdk-compaction.test.ts` `host-protected-pending`）
- [x] 3.4 截图与日志落盘，关闭隔离 Electron 与模拟模型进程并确认端口释放

### 阶段 4　小修批

- [x] 4.1 `942ed26` ask_user 卡片限高
- [x] 4.2 `f32cdc1` 回放保留错误字段
- [x] 4.3 `6c42dbb` 切模型保留思考档位
- [x] 4.4 `de5b576` 菜单方向键环绕
- [x] 4.5 `b58028d` UI 插件状态持久化（`@percho/plugin-api`、`PluginBoundary` 鉴权、IPC、退出刷盘）
- [x] 4.6 `9fd67ea` Mermaid 主题切换重绘与放大属性透传
- [x] 4.7 `76769c0` 运行状态文案（先核实本方 `MetaGroup` / `ToolCallCard` 落点，不改 `use-shown-working.ts`；落点为本方 `PreviewTicker.tsx` + `bash-activity.ts`）
- [x] 4.8 `7bed319` 长正文渲染性能

### 阶段 5　文档与收口

- [x] 5.1 更正 `PLAN-upstream-sync-inventory.md` §7，新增 §8 登记 `83f4282..d7558f1` 全部 37 条与历史补记条目裁决
- [x] 5.2 同步 `docs/sdk.md` 版本号与 `setModel({ preserveThinkingLevel })` 说明；检查 `docs/ui.md` 无需新增 Mermaid 放大形态（仅使用现有 token）
- [x] 5.3 写 `HANDOVER.md` 新断点（含压缩是否跟随上游回退的待评估项）
- [x] 5.4 全量复跑并与基线对比，报告实跑结果（typecheck 0 错；Vitest shared 54、backend 1,336、desktop 1,962 全绿；smoke-sdk 21/21；build 通过）
- [x] 5.5 停手，等用户 Git 收口指令

### 后续（本期不执行，各自出细化方案）

- [x] 评估压缩是否跟随上游 `d10ee09` 回退为 SDK 原生（2026-12-24 完成：选方案 1 完全回退，见 D2 更新；统一错误卡 `ErrorCard` 另行待议）
- [ ] 细化方案：媒体预览与 Windows 链接
- [ ] 细化方案：会话目标 `/goal`
- [ ] 细化方案：定时任务
- [ ] 细化方案：长期记忆（先核实存储介质）
- [ ] 上游升 1.11.0 并给出补丁后，评估跟进

---

## 附录　上游提交裁决登记（`83f4282..d7558f1` 共 37 条 + 历史补记 8 条，合计 45 条）

裁决口径沿用 `PLAN-upstream-sync-inventory.md`：已落地 / 采纳 / 部分采纳 / 保留本方 / 放弃 / 不适用 / 立项。每条提交仅归入一个主分区，不跨区重复计数（混合提交在备注中注明拆出或剔除项）。

### 一、基线 `83f4282` 之后的全部提交（37 条，100% 覆盖）

#### 1. 已落地（3 条）

| 提交 | 内容 | 本方对应 |
|---|---|---|
| `7ff0783` | 联网搜索独立凭据 | `a3b6593`、`fdbf0d2`（供应商为 Tavily） |
| `df8ad70` | edit patch 解析保留 `--` / `++` 行 | `e679b15` |
| `95e5d09` | 渲染层库移到 devDependencies | `cce4397` |

#### 2. 采纳（并入阶段 4 小修批，6 条）

`6c42dbb`（切模型保留思考档位）、`9fd67ea`（Mermaid 主题与放大修正）、`76769c0`（状态文案，仅移植适配部分）、`7bed319`（长正文渲染性能 + `sdk.js` 上下文不克隆）、`de5b576`（菜单方向键环绕）、`b58028d`（UI 插件状态持久化；内置桌宠部分不取）

#### 3. 立项（各出细化方案，9 条）

| 提交 | 内容 | 方向 | 剥离边界 |
|---|---|---|---|
| `098ecb9`、`49be287` | 本机长期记忆、跨会话召回、每日整理；记忆设置与评测 | 长期记忆 | 先核实 `repository.ts` 存储介质 |
| `36c8b0e`、`3694a0c` | 本机定时任务与确认反馈 | 定时任务 | 本机桌面调度 |
| `d7558f1` | 会话目标与自动续跑（`/goal`） | 会话目标 | 剥离「移除旧版 Q 版鲸鱼娘桌宠」部分 |
| `4c05dc2`、`ed9ceec`、`1f7aa3f` | 统一媒体预览、视频技能、Windows 盘符与工作区外本地图片 | 媒体预览与 Windows 链接 | 剥离 SSH 相关及桌宠部分；工作区外读取默认 fail-closed |
| `de22c9c` | 优化模型配置与待处理事项堆叠 | 待处理事项堆叠 / UNC 确认 | 仅作为媒体链接的 UNC 确认参考及定时任务后的待处理事项堆叠参考，混合部分不整体照搬 |

#### 4. 保留本方（2 条）

| 提交 | 内容 | 理由 |
|---|---|---|
| `887005c` | 自定义模型思考开关与档位映射编辑器 | 本方 `model-rows.ts` 已有另一形态，不并行两套 |
| `3297ae9` | Provider 设置、SSH 入口、失败重试体验 | 主体依赖 SSH；非 SSH 小改动保留现状、实施前做一次语义比对 |

#### 5. 低优先 / 待排期小项（4 条）

| 提交 | 内容 | 说明 |
|---|---|---|
| `70e8b95` | 随包分发的按需参考手册 | 独立小项，排在 `/goal` 之后，未排期 |
| `027682e` | 社区包目录离线搜索快照 | 低优先，未排期 |
| `6b9ef17` | 扩展预填草稿后保留来源提示 | 本方 `Composer.tsx` 仍用旧方案，待小修批之后独立处理 |
| `f8f3b67` | Skills 和 MCP 按环境独立开关（另含定时任务提示） | **拆分处置**：SSH 按环境隔离部分**不适用**；Skills/MCP 本地独立启停需求有价值，转入待排期立项评估（定时任务提示随定时任务方向） |

#### 6. 放弃或不适用（13 条）

| 提交 | 内容 | 原因 |
|---|---|---|
| `dce2b0b`、`da480fb` | 上游 SDK 1.9.0 / 1.10.0 升级提交 | 本方按 D1、D3 自行升级，不直接合并这两个提交 |
| `e6b0c8c`、`f0dd23a`、`7b49af9` | SSH 安装专用 Node、离线暂停卸载、多主机并连与阅读位置 | 主体依赖 SSH 体系（`7b49af9` 的本地阅读位置恢复可日后独立评估，未排期） |
| `8476c65`、`0559966`、`1bfddf7` | 上游 CI 工作流 | 本方 CI 自维护 |
| `bc02c97` | 固定侧栏项目加入顺序 | 依赖上游环境界面状态结构 |
| `6cf88e7` | README 截图与社群二维码 | 本方品牌 |
| `38f8e28` | 流式 Markdown 链接渲染修复 | 修复对象（媒体消息组件）本方不存在；在媒体立项时核对并验证本方是否存在同类崩溃 |
| `cdaa0d0`、`487a53e` | Windows 桌宠拖动、桌宠编译器按架构打包 | 本方无桌宠体系（`487a53e` 的 esbuild 打包思路可作参考，未核实） |
| `42a249a` | 升级 UI 插件和桌宠、优化定时任务 | 混合提交；含桌宠与上游插件架构调整，不整体移植（其中 `usePluginFeed` 可日后单独小项评估） |

> 区间核验：3（已落地）+ 6（采纳）+ 9（立项）+ 2（保留本方）+ 4（低优先/待排期）+ 13（放弃/不适用）= **37 条**，与 `git log 83f4282..d7558f1` 精确一致。

---

### 二、历史漏记与 `83f4282` 之前空窗期补记（8 条）

| 提交 | 日期 | 内容 | 裁决 | 备注 |
|---|---|---|---|---|
| `d10ee09` | 12-01 | 恢复原生 SDK 压缩与统一错误卡（PR #204） | 采纳（2026-12-24 回退 m7 + 移植 ErrorCard） | **漏记补登**：D2 评估后已于 2026-12-24 回退本方 m7（恢复 SDK 原生压缩），并移植统一错误卡 `ErrorCard` |
| `ec9280d` | 12-01 | Git 缺失报错归一化 | 保留本方 | **漏记补登**：本方 `desktop/src/main/git.ts` 已等价覆盖主要文案 |
| `cf6240e` | 12-07 | Git helper 强制 C locale 并避免误报 missing cwd | 保留本方 | 属 `83f4282` 之前空窗条目；`spawn ENOENT` 保留原文为本方既有测试选择 |
| `bf88b13` | 12-07 | 无 Git 时允许正常新建和打开会话 | 保留本方 | 属 `83f4282` 之前空窗条目；上游改 `backend/src/git.ts`（本方无），如需此能力按本方架构另议 |
| `2a3b6e0` | 12-08 | 工作台异步状态归属与大正文重开 | 放弃 | 属 `83f4282` 之前空窗条目；主体依赖本方没有的会话目录架构（非目录部分若需可再核对） |
| `942ed26` | 12-06 | ask_user 卡片限高与中间滚动 | 采纳（阶段 4） | 属 `83f4282` 之前遗留小修，补入本轮小修批 |
| `f32cdc1` | 12-07 | 回放保留拆分错误轮字段 | 采纳（阶段 4） | 同上，补入本轮小修批 |
| `7e198a9`（任务通知部分） | 10-29 | 桌面任务通知 | 已落地 | 本方对应 `e2a3fe5`；旧清单 §2.3 未标注落地状态，此补闭环 |

### 对上一轮清单的更正

- `PLAN-upstream-sync-inventory.md` §7「关于 `049f0dc` 的记录」称恢复原生压缩未并入 `upstream/main`。**更正**：上游 main 的 `d10ee09`（2026-12-01，PR #204）已完成同样的回退，`request-policy.ts` 只保留 `enabled` / `evaluate` / `normalizeMessage`，`CompactionPauseNote.tsx` 已删除。
- `d10ee09` 与 `ec9280d` 两条漏记提交本次补登；`8c0b2f1`（Windows 默认 PowerShell）本方已在旧清单以 `749b216` 对应 `7cbbfbf`、`c42cb23` 落地，不再重复占额。

## 未核实事项（实施时先核实）

1. 本方工具运行状态摘要（`MetaGroup.tsx` / `ToolCallCard.tsx` / `tool-label.ts`）如何承接 `76769c0` 的 Bash 命令动作细分，以及 Code Mode 嵌套子工具实时状态是否具备 `shared` 事件支持；`lan-web/.../use-shown-working.ts` 已核实仅为信号防抖 hook，无需修改。
2. 本方 UI 插件在打包态如何处理 esbuild（参考上游 `487a53e` 时需要）。
3. 上游长期记忆的存储介质（`repository.ts`）。
4. 上游 `3297ae9` 中非 SSH 小改动的逐行差异。
5. 阶段 0 的测试基线数字（上一轮数字已过期）以及工作区未跟踪 `vitest.config.ts` 的去留。
6. 本方是否存在「段首未写完的 Markdown 链接导致整窗报错」的隐患（上游 v0.7.13 `38f8e28` 修复，本方用同一渲染库但没有被修的组件）；见 `docs/PLAN-upstream-release-gap-v0.7.10-v0.7.16.md` 第六节。
