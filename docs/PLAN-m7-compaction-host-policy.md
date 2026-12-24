---
类型: 实施方案
状态: 已废弃（2026-12-24 跟随上游 d10ee09 回退 m7）
创建: 2026-12-10
更新: 2026-12-24
适用: m7 压缩 host 策略簇嫁接（上游 4cda980 / 6fb7fc9 / 1145c7a）
---

# m7 压缩 host 策略簇嫁接方案（已废弃）

> **废弃说明（2026-12-24）**：上游 2026-12-01 的 `d10ee09` 已回退这套设计（恢复 SDK 原生压缩）；本方 D2 评估后于 2026-12-24 选择跟随回退：删除暂停状态机 / `CompactionPauseNote` / `onResult` / `describeError` / `retry` / `session_before_compact` 有界 hook，SDK 补丁只保留自研 `message-control`。本文仅作历史记录，勿再按此实施；回退详情见 `docs/PLAN-upstream-sync-r2-sdk-1.10.md` D2 更新。

> 上游同步清单（`docs/PLAN-upstream-sync-inventory.md`）§1 立项移植三条的落地设计。
> 本文所有判断均来自 2026-12-10 的实证核验（`git show` / `diff` 同源比对 / 实装包接口 grep），不含推测。

## 一、结论先行

1. **执行顺序必须是 `4cda980` → `6fb7fc9` → `1145c7a`**。`6fb7fc9` 只改 `request-policy.ts` 里一行重试参数，而该文件由 `4cda980` 引入；单独落地价值为零。
2. **清单对 m7 的原判断有误**。原记「请求时 host 策略替换 fork `agent_settled` 守卫，需专项迁移」——实测 fork 的守卫三件与上游 `4cda980^` **逐字相同**，fork 就是上游改动前的版本，不存在「替换」成本。
3. **SDK 侧零成本**。1.7.0 实装包已具备全部接口，SDK 补丁一行不用改。
4. **真实嫁接量远小于文件差异**。`pi-backend.ts` 与上游总体差 1981 行，但 `4cda980` 本身只动 **9 个 hunk**；`composer-input.ts` 差 474 行，`4cda980` 只动 2 处；`use-composer-send.ts` 差 1034 行，`4cda980` 只动 **1 个 hunk**（且门禁部分保留 fork 版，见 D3）。
5. **`trigger-marker.ts` 可以安全删除**。SDK 1.7.0 原生给 `reason: "threshold"`（`agent-session.js:526/844/926/3155`），fork 的 D8 改写机制已冗余。

## 二、可行性实证

| 前提 | 结论 | 证据 |
|---|---|---|
| `CompactionRequestPolicy` 接口 | 已导出 | `pi-coding-agent/dist/index.d.ts:3` |
| 策略注入入口 | `session.setCompactionPolicy(policy)` | `core/agent-session.d.ts:249` |
| 暂停状态 | `session.compactionPause: CompactionPause \| null` | `core/agent-session.d.ts:251` |
| 待发送队列 | `session.getFollowUpMessages(): readonly string[]` | `core/agent-session.d.ts:715` |
| 重试参数位 | `retry.maxRetries` / `maxAgentDelayMs` 已在接口内 | `core/agent-session.d.ts:240` |
| SDK 补丁 `maxRetries: 5` | 已随 1.7.0 补丁到位 | 实装包 `settings-defaults.js:19` 为 `5` |
| fork 守卫三件同源性 | `config.ts` / `extension.ts`（380 行）/ `index.ts` 与 `4cda980^` 零差异 | `diff` 逐文件核验 |
| i18n 文案 | `compaction.paused.*` / `compaction.retrying` **已存在**且无消费方 | `i18n/zh.ts:197-211` |
| `reason.threshold` 文案 | 上游未删（`4cda980` 对 `zh.ts` 只新增 10 行、零删除） | `git show 4cda980 -- i18n/zh.ts` |

## 三、文件处置清单（四类）

### A. 可干净取（5 个，零冲突）

| 文件 | 说明 |
|---|---|
| `backend/src/tools/compaction-guard/config.ts` | 与上游同源，`4cda980` 改 3 行 |
| `backend/src/tools/compaction-guard/extension.ts` | 与上游同源，`4cda980` 净删 231 行（移出主动触发逻辑） |
| `backend/src/tools/compaction-guard/index.ts` | 与上游同源，改导出 |
| `backend/test/lan-sanitize.test.ts` | 与上游同源 |
| `desktop/src/renderer/src/lib/error-retry.ts` | 与上游同源 |

### B. 纯新建（7 个）

| 文件 | 行数 | 说明 |
|---|---|---|
| `backend/src/tools/compaction-guard/request-policy.ts` | 50 | 策略工厂 + `describeCompactionError` |
| `backend/src/tools/compaction-guard/request-trigger.ts` | 17 | `decideRequestCompaction` 纯函数 |
| `backend/test/compaction-request-core.test.ts` | 85 | 触发器单测 |
| `backend/test/compaction-request.test.ts` | 1120 | 请求边界全链路测试，**嫁接成本最大项** |
| `desktop/.../chat/CompactionPauseNote.tsx` | 30 | 暂停提示组件 |
| `desktop/.../chat/CompactionPauseNote.test.tsx` | 43 | 组件测试 |
| `desktop/.../stores/compaction-state.test.ts` | — | 状态测试 |

### C. 需逐 hunk 调和（8 个）

| 文件 | 上游改的量 | 风险 |
|---|---|---|
| `backend/src/pi-backend.ts` | **9 hunk**（非全量） | 中：含删 `guardTriggerMarkers` 4 处引用 |
| `backend/src/session/composer-input.ts` | 2 处（抽出 `normalizeComposerMessage`） | 低 |
| `desktop/.../chat/MessageList.tsx` | 见上游 diff | 中：挂载暂停提示 |
| `desktop/.../stores/sessions.ts` | 见上游 diff | 中：baseline 新字段 |
| `desktop/.../composer/use-composer-send.ts` | **1 hunk**（排队上限加 `agentActive`） | 低：门禁保留 fork 版，只补 1 个条件（见 D3） |
| `shared/src/transcript/reducer.ts` | 见上游 diff | **高**：影响历史回放契约 |
| `shared/src/transcript/types.ts` | 见上游 diff | 高：同上 |
| `desktop/.../composer/Composer.tsx` + `QueueBar.tsx` | 见上游 diff | 中 |

### D. 骑缺席架构，需剥离（5 个）

上游 `4cda980` 顺带改了 SSH/remote 面，fork 无此架构，**一律不取**：

- `shared/src/remote-runtime.ts`（fork 不存在）
- `scripts/build-remote-runtime.mjs`、`scripts/verify-remote-runtime-artifact.mjs`
- `patches/@earendil-works+pi-{agent-core,coding-agent}+1.4.0.patch`
- `backend/test/runtime-ssh.test.ts`

## 四、三个关键决策点（D1 / D2 待拍板，D3 已定论）

### D1：`trigger-marker.ts` 删还是留 —— 已定论：保留文件与导出，只停用调用（与上游一致）

- **上游做法**：`pi-backend.ts` 删掉 `guardTriggerMarkers` 字段与 4 处引用，压缩事件直接 `emitEvent`；`trigger-marker.ts` 文件与 `index.ts` 导出**均保留**（上游也保留，不是 fork 独有）。
- **fork 现状**：`trigger-marker.ts`（4029 字节）+ 专属测试 `compaction-guard-marker.test.ts`（108 行）。
- **判据**：SDK 1.7.0 在 request-policy 触发路径上调用 `_runAutoCompaction("threshold", ...)`，`compaction_start` 事件自带 `reason: "threshold"`。fork 的 marker 原本是为了把 SDK 标的 `"manual"` 改写成 `"threshold"`，现在源头已正确，改写层冗余。
- **落地选择（2026-12-10）**：只停用调用，不删文件与导出。理由：与上游保持一致；若实测发现文案退化，恢复成本低；`compaction-guard-marker.test.ts` 11 例仍绿，保持纯函数覆盖。
- **风险（待实测）**：若某条触发路径 SDK 仍标 `manual`，UI 会退化成「手动」。**验收时必须实测压缩卡片文案**，不能只看单测。

### D2：暂停提示的 UI 承接

- `CompactionPauseNote` 依赖 `CompactionPause` 从 `@percho/shared` 导出，fork 的 `shared` **当前完全没有该类型**，需在 `shared/src/session.ts` 补：
  - `export type { CompactionPause } from "@earendil-works/pi-coding-agent"`
  - `LoadedSessionSummary` 增 `compactionPause?: CompactionPause | null`
- i18n 已就绪（`compaction.paused.*` 五条 key 存在但无消费方），本步零文案成本。

### D3：fork 自有 `composer/compaction-gate.ts` 与上游策略的关系 —— 已定论：不合并，保留 fork 版

2026-12-10 实证核验结果：

- **上游 `4cda980` 对 `use-composer-send.ts` 只改 1 个 hunk**：排队上限判断加 `agentActive &&`（上游第 238 行），语义是「暂停/停止后的人工新消息必须能携带旧队列恢复」。
- **上游的压缩发送门禁是一刀切**：`if (compacting) { showFeedback; return }`（上游第 228 行），不分 manual/auto，压缩中一律拦。
- **fork 的门禁更精细**：`resolveCompactionSendPolicy` 区分 manual（拦）与 auto（放行并排队），且注释明确写了「自动压缩放行时仍要显示压缩中」。

**结论**：两者位置相同（发送前置检查）但 fork 版本是上游那一刀切的升级版，**不得用上游版覆盖**。阶段 D 对 `use-composer-send.ts` 的调和只有一处：

| 位置 | 改法 |
|---|---|
| fork 第 646 行 `if (!controlApi() && followUpQueue.length >= 1 && !content.startsWith("/"))` | 插入 `agentActive` 条件，对齐上游「暂停后允许携带旧队列」语义 |

上游第 228 行的 `if (compacting) return` **不取**——fork 第 630 行的 `sendCompaction.blocked` 已覆盖且更准确。

## 五、实施顺序与阶段验收

> 每阶段结束跑该阶段验收，全绿才进下一阶段。基线：backend 1290 / desktop 1742 / shared 37。

| 阶段 | 内容 | 验收 |
|---|---|---|
| A | ✅ **已完成（2026-12-10）**：建 `request-policy.ts` / `request-trigger.ts` / `compaction-request-core.test.ts`；`composer-input.ts` 新增 `normalizeComposerMessage`（适配 fork 的 `decoded.before` 字段，非上游 `decoded.text`）；`config.ts` / `index.ts` 同步上游注释 | ✅ typecheck 零错；core 测试 5/5；受影响面 6 文件 68/68 |
| B | ✅ **已完成（2026-12-10）**：`extension.ts` 取上游精简版（380→179 行，移出主动触发）；`pi-backend.ts` 6 处接线（import / 删 marker 字段 / factories 去 mark / `setCompactionPolicy` 注入 / emit 去 rewrite / 删 clear）；适配 3 个测试文件（extension 测试 11/11、open-session-idempotency、session-dispose-resources） | ✅ typecheck 三工作区零错；backend 125 文件 / 1294 全绿；desktop 1742 全绿 |
| C | ✅ **全部完成（2026-12-10）**：组件渲染 + 重连恢复通道。`shared/src/session.ts` re-export `CompactionPause` 并在 `SessionMeta` 加 `compactionPause?` 字段；`registry.toMeta` 填活跃会话的值；desktop `transcript.ts` 加 `setCompactionPause`，`session-loading.ts` 在 `loadSessionBundle` 后调用。**不使用独立 IPC**：挂 `SessionMeta` 少一条契约，且该结构不落盘（`ui-state` 只存 lastUsedModel/thinkingLevel） | ✅ typecheck 零错；desktop 141 / 1751、backend 125 / 1269、shared 37 全绿 |
| D | ✅ **已完成（2026-12-10，已提交 `777d2f6`）**：排查上游 `4cda980` 渲染层全部改动后只补两处——① `reducer` 的 `compaction_pause` 同时清 `compacting`/`phase`/`agentActive`/`retrying`（否则暂停后输入区一直显运行中）；② `use-composer-send.ts` 排队上限加 `agentActive` 前置（暂停后新消息可携带旧队列解锁）。**不取**：`QueueBar` 多条展示、`summarizationRetry` 三事件（均与暂停链路无关的独立特性）；**未做**：重连/切会话恢复（上游靠 `SessionBaseline.compactionPause`，fork 无此结构） | ✅ typecheck 零错；desktop 141 文件 / 1750 全绿；shared 37 |
| E | 取 `compaction-request.test.ts`（1120 行），剥离 SSH/remote 依赖 | backend 全量绿 |
| F | ✅ **已完成（2026-12-10）**：`request-policy` 的 `maxRetries: 3→5`、`maxAgentDelayMs: 8000→32000`；新增 `test/retry-policy.test.ts`（两套策略各断言 5 次重试 + 2/4/8/16/32 退避 + 共 6 次调用）；`docs/sdk.md` 同步重试与压缩原因口径（含删除旧标记层描述） | ✅ typecheck 零错；backend 125 文件 / 1267 全绿（串行） |
| G | ✅ **已完成（2026-12-10，已提交 `c84ae5e`）**：排查发现**实现早已就位**——SDK 侧 `_hostUsageRoute` + `estimateProjectedContextTokens(…, model)` 已随 1.7.0 补丁（`79babfb`）落地，应用侧 pending 先进先出认领已随 `214bc71` 入库。本轮补上**缺失的回归保护**：两例测试分别验证「换 provider/id 后不沿用旧 usage」与「同路由仅改窗口仍保留 usage」，并同步 `pending-user.ts` 的认领口径注释 | ✅ typecheck 零错；backend 125 文件 / 1271 全绿（串行） |

### 阶段 C 通道选型（2026-12-10 已定论：复用 SDK 原生 `compaction_pause` 事件）

上游 `4cda980` 把 `compactionPause` / `followUpQueue` 挂在 `getSessionBaseline()` 上，但 **fork 没有这个方法**（全仓 grep `LoadedSessionSummary` / `getSessionBaseline` 零命中）。fork 走 `openSession(): Promise<SessionMeta>` + 事件推送。

**选型结论：不需要新增任何订阅机制——SDK 本来就发这个事件，fork 也本来就在转发它。**

证据链（逐环实证）：

| 环节 | 现状 | 证据 |
|---|---|---|
| SDK 发事件 | ✅ 已有 `compaction_pause`，在 `_setHostPause()` 里无条件发 | `agent-session.js:389` |
| SDK 类型 | ✅ 已是 `AgentSessionEvent` 成员 | `agent-session.d.ts:60` |
| shared 事件类型 | ✅ `SessionEvent` 直接继承 SDK 事件，自动包含 | `shared/src/session.ts:650` |
| 后端转发 | ✅ `session.subscribe` → `emitEvent` → IPC，无过滤 | `pi-backend.ts:1146` |
| reducer 处理 | ❌ **唯一缺口**：不在 `REDUCED_EVENT_TYPES`，落到 `default: return state` 被丢弃 | `reducer.ts:350-365` |

所以阶段 C 只需四步，**后端零改动**：

1. `shared/src/session.ts`：`export type { CompactionPause }`（re-export SDK 类型）。
2. `shared/src/transcript/types.ts`：`SessionTranscriptState` 加 `compactionPause: CompactionPause | null`（与 `control` 字段同模式）。
3. `shared/src/transcript/reducer.ts`：`REDUCED_EVENT_TYPES` 加 `"compaction_pause"`，加 case 写入 `pause`。
4. renderer：挂 `CompactionPauseNote`（组件直接取上游版，i18n 已就绪）。

**唯一缺口——重连/重载恢复**：事件已过则拿不到当前值。解决方式与 `control` 字段一致（已有先例）：`openSession` 后主动查一次。

- 参考实现：`types.ts:210` 注释「load 时 getMessageControl 显式替换」——`getMessageControl` 是独立 IPC，阶段 C 可同法加 `session:getCompactionPause`，或直接复用 `getMessageControl` 返回值带上。
- 取舍：单加一个 IPC 改动面小、语义清楚；塞进 `ControlSnapshot` 则零新通道但污染语义。**推荐前者**。

**`followUpQueue` 不需要新通道**：reducer 已有 `followUpQueue` 字段（`queue_update` 事件驱动），已就绪。

## 六、风险与回滚

| 风险 | 影响 | 应对 |
|---|---|---|
| R1 `compaction-request.test.ts` 1120 行依赖上游 remote-runtime 夹具 | 阶段 E 可能大面积改测试 | 先 `grep remote-runtime` 确认依赖面；若深，改为按 fork 夹具重写而非照搬 |
| R2 reducer/types 契约变更 | 历史回放压缩卡显示异常 | 阶段 D 前后各跑一次历史回放相关测试（`chat-rows` / `transcript`） |
| R3 删 marker 后文案退化 | 用户看到「手动」而非「自动（上下文阈值）」 | D1 验收要求实测，不通过则保留 marker 只改接线 |
| R4 ~~与 fork `compaction-gate.ts` 职责冲突~~ | **已排除**（D3 定论） | 上游只改 1 hunk，fork 门禁更细，保留 fork 版 |

**回滚**：全部改动集中在 `compaction-guard/` 目录 + `pi-backend.ts` 9 hunk + renderer 若干文件，`git revert` 单笔提交即可回到当前状态。当前 HEAD `71ff3c6` 为干净基线，无需备份分支。

## 七、验收标准（全部满足才算完成）

1. `npm run typecheck` 三工作区零错。
2. `npm test`：backend ≥ 1290、desktop ≥ 1742，零失败。
3. `packages/shared` 单跑 37 绿。
4. **实测压缩卡片文案**：request-policy 触发时显示「自动（上下文阈值）」，`/compact` 显示「手动」。
5. **实测暂停链路**：制造压缩失败，UI 出现暂停提示且排队消息保留；发新消息可解锁。
   - ✅ **已实测通过（2026-12-10）**：隔离 Electron + 本地 mock-llm，`thresholdPct: 30`（20k 窗口 = 6000），两轮对话后第二轮请求前触发压缩，历史太小 → `nothing-to-compact`。
   - UI 实际显示：「任务已暂停：上下文已超过触发线，但没有可压缩的历史。」+ 恢复提示，位置在消息流末尾、输入框上方；排队区显示「待恢复 第二轮：继续」。
   - mock 日志：`chat=1`（第二轮请求确实被暂停拦住，未发出）、`summarization=0`（历史太小未发起摘要）。
   - 夹具：`.local/tmp/compaction-pause/`（`setup.mjs` / `mock-llm.mjs` / `launch.cjs` / `verify.mjs`），验收 **8/8 通过**，截图 `pause-note.png` / `pause-queued.png`。
   - ✅ **`failed` 分支已实测（2026-12-10，6/6 通过）**：预置 24 轮长历史（`SessionManager`），发消息触发压缩 → mock 对摘要请求返回 503 → 重试 6 次全失败 → UI 显示「任务已暂停：上下文压缩失败。」+ `Summarization failed: 503: {...}` + 恢复提示。脚本 `verify-failed.mjs`，截图 `pause-failed.png`。
   - ⚠️ **实机发现的 UX 冗余（未修，与上游一致）**：压缩失败时，上方「压缩失败」橙色错误行已显示完整错误体，下方暂停提示又重复一遍 `errorMessage`。同一错误看两遍。是否在暂停提示里省略 errorMessage（或反之）需产品拍板。
6. 无新增 `patches/` 变更（SDK 侧本方案不动）。

### 验证环境要求（2026-12-10 实测教训）

本机在高负载（Photoshop 7.8GB / 百度网盘 / 音乐播放器同时运行）时，**全量并行测试会稳定超时 1–2 例**（`pi-backend-models` 的 5000ms 用例单独跑只需 1275ms）。已用 A/B 验证确认：**完全干净的 HEAD 代码（改动全部移走）同样复现**，与改动无关。

口径：

- 改代码后先用**受影响面隔离跑**验收（如 `npx vitest run test/composer-input.test.ts test/compaction-*.test.ts`）；
- 要跑全量，先关闭高负载程序，否则超时不计入回归判断；
- 超时测试先单跑一次：单跑绿 + 全量超时 = 负载问题，不是代码问题。
- **串行模式可绕过（2026-12-10 验证）**：`npx vitest run --no-file-parallelism` 跑 backend 全量 **125 文件 / 1294 全绿**（240s）。已知敏感用例：`pi-backend-models.test.ts` 的「真实偏好」用例单跑 1.2s、无 timeout 设置，并行全量时稳定超 5000ms 上限；串行后全绿。该用例属既有稳定性问题，与本方案改动无关。
- **不要并发跑两个包的套件**：同时跑 backend + desktop 会互相抢 CPU，两边同时超时。
- **已证实（2026-12-10 同日）**：关闭 Photoshop 与百度网盘后，三包全量一次跑绿——backend 125 文件 / 1295、desktop 140 / 1742、shared 5 / 37，全部 `EXIT=0`。上述负载判断成立，阶段 A 无回归。

## 八、未纳入本方案

- `1145c7a` 的完整落地细节（阶段 G 另行评估，其 reducer 修复部分已入库）。
- m6 平行实现区（channels / minimap / subagent 体系）。
- 上游 side 分支 `chore/general-optimizations` 7 个提交。
