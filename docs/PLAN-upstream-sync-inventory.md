# 上游同步清单（Jaxton07/percho → 32sny/percho）

> 创建：2026-12-08。基线：本地 main = v0.7.8 + SDK 1.7.0 迁移（79babfb/72e983d）；上游 upstream/main = 83f4282。
> 差距：本地领先 92，上游领先 146（已归类）。side 分支 `chore/general-optimizations` 有 7 个未并入 main 的提交。
> 裁决规则：每条目状态 ∈ {待评估 / 采纳 / 保留本方 / 合并调和 / 放弃 / 已落地}，裁决后登记到"决策记录"。

## 0. SDK 迁移基线对齐（先行件）

- **cac1fb9** `chore: upgrade Pi SDK to 1.7.0 (#201)` —— 上游 1.7.0 迁移。**状态：已落地**（本地 `d6367d1`，36 文件调和入库，810+/41-；补丁面对比见下）
  - 补丁面对比（实证）：
    - pi-agent-core：两边补丁几乎等价（同 4 文件/18 hunk，lease×45-46、abort×3）——收敛，基本无痛
    - pi-coding-agent：上游补丁**零 `_hostPause`、零 message-control**——host 暂停/恢复与消息控制层为 fork 独有，**合并时必须保留本方版本**
    - 上游多覆盖 extensions/cache-warmer/session-manager 重叠区——逐 hunk 调和
  - 上游新增资产：`sdk-upgrade-compat.test.ts`（141 行）、`sdk-model-diagnostics.test.ts`、model-diagnostics 设置链路、`pi-1.5.1-session.jsonl` fixture、MessageList/sessions store 改动
  - 冲突预判文件：`packages/backend/src/pi-backend.ts`、`execution-handlers.ts`、`runtime/release.ts`、`session/registry.ts`、`settings/settings.ts`、renderer `sessions.ts`、`MessageList.tsx`、三份 package.json、lockfile、两份 pi 补丁

## 1. 修复簇（表格列示 23 条，逐条可核验；同簇另有并入 §2/§4 的修复提交，不重复列示）

| 提交 | 摘要 | 状态 |
|---|---|---|
| e118d4f | fix(ui): preserve failure boundaries and scoped catalog recovery | 放弃（载体三面缺席：live-transcript/catalog-status/session-catalog，骑上游 live transcript 架构） |
| cce3a4d | fix(chat): hide recovered retry failures in history | 已落地（e86ff95 手工嫁接：context_edit(null) 省略集预扫 → errorOmitted 标记 → mapping recovered 反扫门控；弃上游 historyId/live-transcript 载体） |
| 0511afc | fix(ui): polish chat controls and session catalog status | 放弃（转§3复核：catalog-worker/session-catalog fork 缺席，骑上游 catalog 架构） |
| 0b9c6dc | fix(chat): live status animating across window focus (#186) | 放弃（fork 无 ActivityStatusRow 组件，实质全在缺席面） |
| 6fb7fc9 | fix: request retries to five with exponential backoff | 立项移植（m7 压缩 host 策略簇） |
| 4428e79 | fix: 首次启动迁移容错 (#183) | 放弃（runtime/environment 专属架构面已弃） |
| 92163a9 | fix(mcp): 运行状态与重连+精简设置界面 (#182) | 放弃（转§3复核：execution-handlers 缺席、两家 MCP 谱系不同） |
| 96a6b58 | fix(desktop): register background protocol before startup (#180) | 放弃（fork 已在启动窗前注册 pi-bg；其余为上游专属启动逻辑） |
| 78c02ed | fix: stabilize message collapse + per-turn token speed (#173) | 已落地（a7939bb 调和：摘 generation 统计/空回复保留/失败轮 entry 配对，弃 scripts/remote-runtime 与上游 historyId 架构） |
| b4bd233 | fix: missing replies / stuck Thinking after GC reopen (#166) | 放弃（fork GC 重开自愈路径平行覆盖） |
| 31516fb | fix: platform file manager in path menu (#160) | 已落地（239f2c1 调和：保留 fork resolvePath API + 平台文案） |
| afcf429 | fix: streaming fences degrading to bare pre (#159) | 已落地（03e0438 调和：fork JSX runtime 注释 + markstream inline） |
| 1145c7a | fix: don't reuse another model's context usage after switch (#167) | 立项移植（m7）；reducer 尾段最早 pending 认领修复单独摘出入库 214bc71 |
| 6c0607f | fix: code block copy button on single-line blocks (#162) | 已落地（fee39ee） |
| 526da85 | fix: collapse user messages with references (#155) | 放弃（fork UserMessageText 已实现引用内联折叠） |
| a97da74 | fix: clear retry hint on resumed output + reconnect UI | 已落地（f61775d 调和：弃上游 summary/delay props） |
| 75b2036 | fix: persist device ID for OpenAI subscription login (#150) | 已落地 |
| a94df83 | fix: stream subagent events only while viewing (#148) | 放弃（fork 平行实现已覆盖：emitSubagentEvent forward 门 + renderer 焦点订阅） |
| 1781acc | fix: 输入框粘贴文件走原生路径 (#123) | 放弃（转§3复核：composer 分解不同，771 行需专项调和） |
| ee93957 | fix: Markdown 表格优化+代码块空行 (#137) | 已落地（调和：保 fork Markdown 结构+parseOptions，弃 FilePathMenu 分支） |
| 4cda980 | fix: 模型请求前检查压缩并安全暂停恢复 (#136) | 立项移植（m7：请求时 host 策略替换 fork agent_settled 守卫，需专项迁移） |
| 3506396 | fix: cached remote sessions while SSH offline (#129) | 放弃（依赖 SSH 特性，fork 无） |
| f1a0585 | fix: download Electron binary in postinstall (#115) | 放弃（本轮已手动补同类问题） |

## 2. 特性簇（44，按建议优先级）

### 2.1 SSH 远程开发系列（先收）
- **fe8f06d** feat: experimental SSH remote development (#128) —— 待评估
- **53d002a** feat(remote): 桌面登录 SSH 远端模型订阅 (#226) —— 待评估
- **a7a2b84** feat: auto-update SSH runtimes + subagent UI polish (#202) —— 待评估
- side 分支附加：a01485c / 4a95f38（SSH 身份加固）—— 待评估

### 2.2 高价值独立特性
- **ab181ba** feat(ask-user): 内置 ask_user 提问工具+卡片+回执 (#219) —— 选择性嫁接落地（剥离遥测/交互重载恢复，见决策记录 2026-12-09）
- **7ff0783** feat(settings): 联网搜索独立凭据进模型页、子代理/工具卡片化 (#217) —— 待评估
- **50ebd70** feat(sessions): 安全归档+分页目录 (#118)(#169) —— 待评估
- **e1f7d24** feat(charts): 聊天内安全渲染 ECharts —— 待评估
- **c0af925** feat(search): 会话搜索对话框 —— 待评估
- **c5c64d9** feat: npm 扩展更新支持+空回复边界 (#210) —— 待评估
- **64c6310** feat(extensions): 显示已装版本与可用更新 (#146) —— 放弃（骑 execution-handlers + remote-runtime 打包体系双面缺席架构，1992 行；核心价值「版本提示」性价比低）
- **749b216** feat: Windows 默认启用 PowerShell (#199) —— 已落地（7cbbfbf 嫁接：fork PiBackend tools 链路+权限注解层本已就绪，仅补构造传参 2 行）
- **a2771da** feat(windows): 关闭工作台到系统托盘 —— 待评估
- **6936b42** feat(projects): 移除项目时保留会话 —— 放弃（骑 environment-ui-state/SSH 环境谱系缺席架构，31 文件 +1382；「移除项目保留会话」需求可作 fork 原生立项另议）
- **d3e0a4e** feat(composer): 待发送消息三卡片堆+引导 (#216) —— 待评估
- **e3e682c** feat: 会话能量头像重做与扩展、侧栏优化 (#212) —— 待评估

### 2.3 次优先级特性
- ea4ad36 feat(ui): animated subagent identity avatars
- 59d4e1b feat(desktop): 模型名截断完整 tooltip (#176)
- aa538c8 feat(sidebar): 系统文件管理器打开项目目录 (#175)
- 4ac1dff feat: 会话切换/图片按需加载/历史分页 (#153)
- 915353a feat: Code Mode + 工具/缓存预热设置 (#152)
- d506a98 feat: 子代理开发能力升级+卡片精简 (#145)
- a688fd1 feat: 自定义 Provider 端点与模型能力 (#141)
- 7e198a9 feat: native composer menu + desktop 任务通知 (#140)
- c93b140 feat: 自定义 Provider 从上游自动获取模型 (#125)
- 997c145 feat: Lexical 输入框+行内 skill 引用 (#120)
- add4c12 feat: verified desktop artifacts + isolated dev mode
- 82a0337 feat: sync download mirror after stable releases
- 其余 feat 条目逐案评估

## 3. 平行实现区（高冲突，逐案裁决）

- **channels**：上游 76db39d / 6056692 / 827d50f / 2e9aa73 / 9442043 / 45615b7 / a255116 / e8c5e04（特性+重构簇）vs 本地 channel-watch 体系（测试全绿）——裁决：逐案语义比对
- **m4 转入**：92163a9（MCP 运行态/重连）、1781acc（composer 粘贴文件原生路径）、0511afc（会话目录状态）——均骑上游专属架构或分解不同，逐案语义比对
- **minimap/长会话渲染**：上游 ac5f545 vs 本地 MessageRail 导航——裁决：语义比对后 adopt/keep/merge
- **subagent 体系**：上游 859c318 / 63d1471 / 6e992ba / 6ba1721 / c82a0b5 / 073d1c5 / a10c072 / 52cec06 / 71d10ed / 0fd3905 / 6d0aa0b / 6ca5e3f vs 本地子代理体系——裁决：深度重叠，最后处理

## 4. 杂项

- **ci**：79758bd ci: workflow actions 迁移 Node 24 (#187)；3723f10 chore: merge main CI updates —— 待评估
- **perf**：f290515 子代理响应性+诊断资源上限 (#207)；8a4f43b 长会话渲染性能 (#154)—— 待评估
- **docs**：83f4282 / d841d16 微信群二维码；8d529b1 会话生命周期术语表；3e52244 agent skills 配置+本地 markdown issue 跟踪；fbc05c1 过时文档修正 (#88) —— 待评估
- **chore**：80c4a11 私密漏洞上报表单；a7cfb3c Merge PR #192 general-ui-optimizations —— 待评估
- **test**：3116142 / 841028a / c38cbe7 / 0d4a98f / 610381e —— 随对应特性裁决
- **未分类**：401f12b / cbc7caa / df1accc / 8603420 / b4ca180 / d83c2ee / 7b01c82 —— 待评估
- **87476fa** perf: Upgrade Pi SDK 1.5.1 (#177) —— 已被双方 1.7.0 超越，放弃

## 决策记录

| 日期 | 条目 | 裁决 | 备注 |
|---|---|---|---|
| 2026-12-08 | 清单建立 | —— | 146 提交归类完成；补丁收敛面确认 |
| 2026-12-09 | m4 低风险批 | 落 5 / 弃 3 | 落：ee93957、75b2036、a97da74(f61775d)、6c0607f(fee39ee)、31516fb(239f2c1)；弃：526da85、b4bd233、96a6b58（fork 平行/已覆盖）；typecheck 三工作区零错 |
| 2026-12-09 | 压缩三连 4cda980/1145c7a/6fb7fc9 | 立项移植（m7） | 请求时 host 策略属架构迁移非 cherry-pick；1145c7a 的 reducer 尾段最早 pending 认领修复独立摘出入库 214bc71。**2026-12-10 修正**：实测 fork 守卫三件（config.ts/extension.ts/index.ts）与上游 4cda980^ 逐字相同，「需替换 agent_settled 守卫」判断不成立；SDK 1.7.0 已具备 CompactionRequestPolicy/setCompactionPolicy/compactionPause/getFollowUpMessages，SDK 侧零成本；6fb7fc9 仅改 request-policy.ts 一行参数，必须排在 4cda980 之后。方案已落盘 docs/PLAN-m7-compaction-host-policy.md |
| 2026-12-09 | m4 中面簇 | 落 2 / 弃 2 / 转§3 3 | 落：afcf429(03e0438)、78c02ed(a7939bb 结构调和嫁接)；弃：0b9c6dc（组件缺席）、a94df83（fork 平行覆盖）；转复核：92163a9、1781acc、0511afc；验证：typecheck 零错 + desktop 1726/1726 绿 |
| 2026-12-09 | m4 修复簇收尾 cce3a4d/e118d4f | 落 1 / 弃 1，簇封版 | cce3a4d 嫁接入库 e86ff95（伴生：LoginService.dispose 补齐 75b2036 测试契约；replay/subagent-background 两测试断言适配 fork entryId 不配对设计与 78c02ed 空回复载体语义）；验证：typecheck 三工作区零错 + backend 1274/1274 绿；e118d4f 弃：载体三面缺席。§1 修复簇表格 23 条全部裁决完毕（口径修正：旧记“26 条”为初筛估数，上游 fix 类实为 60 条，其中多数已并入 §2/§4 或已在本地历史） |
| 2026-12-09 | m5 首评三小 | 落 1 / 弃 2 | 落：749b216(7cbbfbf 嫁接 2 行；typecheck 三工作区零错)；弃：6936b42（environment-ui-state/SSH 谱系缺席，31 文件 +1382）、64c6310（execution-handlers+remote-runtime 双面缺席，1992 行） |
| 2026-12-09 | §0 SDK 1.7.0 基线对齐 | 已落地 | 上游 `cac1fb9` 调和入库本地 `d6367d1`（36 文件 / 810+ / 41-）：含 `sdk-upgrade-compat.test.ts`、`sdk-model-diagnostics.test.ts`、model-diagnostics 设置链路、`pi-1.5.1-session.jsonl` fixture、MessageList/sessions store 改动；补丁 fork 独有面（host 暂停恢复 + message-control）保留本方版本。验证：`npm run typecheck` 三工作区零错、`npx patch-package` 三份补丁全 ✔、冲突标记零残留、工作区干净（2026-12-09 实跑）。**全量测试已实跑（2026-12-10）：backend 124 文件/1290 passed、desktop 140 文件/1742 passed、shared 5 文件/37 passed，全部 `EXIT=0`** |
| 2026-12-09 | m5 ab181ba ask_user | 选择性嫁接落地 | 三层落地：shared 契约+回执投影、backend 工具+宿主 questions 分支+子代理排除、renderer 提问卡片+MetaGroup 回执+工具摘要+i18n；剥离遥测(stats.percho.org/hb)与交互重载恢复；宿主非法应答对齐上游语义（抛错且保持 pending）；契约守卫三方对齐（UIToolCall.askUser 同步 SPEC.md/percho-ui.d.ts），displayName 运行时集补 ask_user。验证：typecheck 三包零错；新增测试 32/32 过（backend 16 + renderer 16）；shared 37/37、契约守卫 5/5；两包全量套件疑犯 6 例孤立串行全过（并行跑超时抖动定案） |

## 5. §4 收口结论（2026-12-10）

§4 杂项 23 条批量扫描后全部裁决，**无一条需要动手**。

| 提交 | 结论 | 依据 |
|---|---|---|
| ci `79758bd` `3723f10` | 不适用 | fork CI 自维护，上游 workflow 不落地 |
| docs `83f4282` `d841d16` `8d529b1` `3e52244` `fbc05c1` | 不适用 | 微信群二维码 / 术语表 / skills 配置；`fbc05c1` 前提不成立（见下） |
| chore `80c4a11` `a7cfb3c` | 不适用 | 私密漏洞上报表单、merge 壳 |
| merge `401f12b` `cbc7caa` `df1accc` | 无改动 | 0 文件 |
| perf `8a4f43b` 长会话渲染 | **已落地** | 核心随 minimap 同步（`virtual-window` / `row-positions` 等差异 0 行），剩余 3 同源文件是 `DiffFileCard` / `use-sweep-highlight` 边缘件 |
| perf `f290515` 子代理响应性 | **弃** | 81 文件 / 51 缺失，载体为上游子代理执行器架构 |
| `d83c2ee` 启动与迁移 | **已落地** | 13 文件同源（splash / updater / AboutPanel / session-workspace / typography） |
| `b4ca180` 启动呈现 | 不适用 | 上游 splash 用 6 张 PNG 贴图 + 生成脚本，fork 用 CSS |
| `7b01c82` 存储准备进度 | 不适用 | fork 无「存储准备」阶段（`localAgentStorage` 零命中） |
| `8603420` 异步协作验证 | 不适用 | 描述的是 fork 没有的「安全边界自动返回报告」行为 |
| test `3116142` `841028a` `c38cbe7` `0d4a98f` `610381e` | 随特性 | 对应特性均不在 fork |

### 三个必须先验前提再动手的案例

1. **`fbc05c1`（过时文案）**：上游把数据目录迁到 `~/.percho/agent` 后修正了 6 处文案。fork 的 `CONFIG_DIR_NAME=".pi"`，正式目录仍是 `~/.pi/agent`（`dev-agent-dir.ts:4` 注释明写「正式态与 CLI 共享 `~/.pi/agent`」）。照搬会把 6 处**正确**文案改成错误的，让用户去找不存在的目录。
2. **`b4ca180`（启动呈现）**：上游方案是 6 张 splash PNG + `generate-splash-textures.mjs`。fork 用 `styles/splash.css` 实现同类效果，没有贴图资产。
3. **`8a4f43b` / `d83c2ee`（大提交）**：分别 60 / 77 文件，按缺失数看像硬骨头；实际核心早已落地，剩余差异是 fork 自有改动。判断依据应为「核心新增文件是否已存在」，而非 `--stat` 的缺失/差异计数。

### 方法论

- `git show <commit>:<path>` 逐文件比对 > `--stat` 统计。
- 扫描脚本在 Windows 下须用 `~1` 而非 `^`：cmd 会把 `^` 当转义符，`ac5f545^:file` 实际执行成 `ac5f545:file`（读当前提交自身），导致同源判定全部失真。
- 判定顺序：先查「核心新增文件是否已存在」→ 再查同源/差异 → 最后才看冲突面规模。

## 6. 全清单收口状态（2026-12-10）

| 区块 | 结果 |
|---|---|
| §0 SDK 1.7.0 基线 | 已落地（`d6367d1` + 补丁重生成 `79babfb`） |
| §1 修复簇 23 条 | 落 8 / 弃 12 / 立项 3 |
| §2 特性簇 | 已落地或放弃 |
| §3 平行实现区（m6，24 提交） | 全部 keep |
| m7 压缩策略簇 | 三条立项闭环（`docs/PLAN-m7-compaction-host-policy.md`） |
| §4 杂项 23 条 | 全部不适用或已落地 |
| side 分支 `chore/general-optimizations` 7 提交 | 未处理（独立分支，非 main 谱系） |

## 7. side 分支 `chore/general-optimizations` 收口（2026-12-10）

`upstream/main..upstream/chore/general-optimizations` 共 **7 个独有提交**，逐个裁决完毕。

| 提交 | 内容 | 裁决 | 依据 |
|---|---|---|---|
| `6e78b38` | Git 不可用错误归一化 + 过滤 AbortError 弹窗 | ✅ **已落地（等价实现）** | 上游改的是 `backend/src/git.ts`（fork 无此文件）与 `desktop/src/main/index.ts`（分叉大）。按同样语义落在 fork 的 `desktop/src/main/git.ts`（`gitErrorMessage`）与 `main/index.ts`（`isAbortError`） |
| `049f0dc` | restore native SDK compaction | ❌ 弃 | **与 m7 方向相反**：它移除「上下文变化拒绝 / 摘要输入预算 / 失败冻结」，正是 m7 实现的三件事。且未合入 `upstream/main`，属上游未采纳的实验 |
| `c6b2e06` | 微信群二维码文档 | ❌ 弃 | §4 同类已弃 |
| `780e6d5` | 单色子代理 + 活动波纹 | ❌ 弃 | 主体是**删除** `ChannelWakePauseNote` 与改 `subagent-avatar/`（fork 两者皆无）；剩余为 `SubagentRunCard` / `globals.css` 小改，收益低于改造风险 |
| `a01485c` | SSH 连接身份 | ❌ 弃 | 5 文件 4 缺失，无 SSH 架构 |
| `4a95f38` | SSH 运行时升级校验 | ❌ 弃 | 14 文件 13 缺失 |
| `5a5d428` | SSH 自动升级运行时 | ❌ 弃 | 27 文件 21 缺失 |

### `6e78b38` 的落地差异（比上游更稳）

- 上游正则只匹配 `command not found.*git`（要求 git 在后），实际 shell 还有 `sh: git: command not found` 词序；
  落地版改为「含 git 且含 command not found / is not recognized」，覆盖两种词序。
- 增加反向约束：与 git 无关的 `command not found: node` **不**归一化，避免把无关错误吞成 `Git unavailable`。
- Xcode 命令行工具缺失的文案不含 "git"，单独命中即判定。

测试：`desktop/src/main/git-parse.test.ts` 新增 3 例（三种 shell 文案归一化、普通错误保留原文、无 stderr 回落）。

### 关于 `049f0dc` 的记录（重要，2026-12-23 更正）

上游在 11-30 试过把请求前压缩策略回退成 SDK 原生（移除暂停原因、摘要预算、失败冻结）。当时记录称「没有合入 `upstream/main`」，**该判断已过时**：

- 上游 `upstream/main` 的 **`d10ee09`**（2026-12-01，PR #204）已完成同样的回退：`request-policy.ts` 只保留 `enabled` / `evaluate` / `normalizeMessage`，`CompactionPauseNote.tsx` 已删除；`d10ee09` 与 `ec9280d` 此前未登记进本清单，已在 `PLAN-upstream-sync-r2-sdk-1.10.md` 附录补登。
- 本方 SDK 1.10.0 升级（2026-12-23）曾保留 m7 压缩暂停策略；**2026-12-24 D2 评估后已跟随上游 `d10ee09` 完全回退**：SDK 补丁不再含 `CompactionPause` / `compaction_pause` / `describeError` / `onResult` / `retry` / `_hostPause`（与上游 1.10.0 补丁的差异只剩自研 `message-control`）；`compaction-guard` 取上游版本（无 `session_before_compact` 有界 hook）；`CompactionPauseNote.tsx` 已删除；`LegacyCompactionPause` / `readLegacyCompactionPause` 仅用于旧快照/旧事件兼容；本方保留的 context evaporation 独立功能未动。

## 8. 上游 `83f4282..d7558f1` 与历史补记裁决（2026-12-23，SDK 1.10.0 升级轮）

完整 45 条逐条裁决表（基线后 37 条 + 历史漏记/空窗期补记 8 条）见 `docs/PLAN-upstream-sync-r2-sdk-1.10.md` 附录；本节仅记录落点摘要：

| 分区 | 数量 | 说明 |
|---|---|---|
| 已落地 | 3 | `7ff0783`（联网搜索凭据）、`df8ad70`（edit patch 保留 `--`/`++`）、`95e5d09`（渲染库移至 devDependencies） |
| 采纳（阶段 4 小修批） | 6（+2 历史补记） | `6c42dbb`、`9fd67ea`、`76769c0`、`7bed319`、`de5b576`、`b58028d`；补记 `942ed26`、`f32cdc1` 一并落入阶段 4 |
| 立项（各自细化方案） | 9 | 长期记忆、定时任务、`/goal`、媒体预览与 Windows 链接、待处理事项堆叠/UNC 确认 |
| 保留本方 | 2 | `887005c`（模型思考档位编辑器）、`3297ae9`（Provider/SSH 相关主体） |
| 低优先 / 待排期 | 4 | `70e8b95`、`027682e`、`6b9ef17`、`f8f3b67`（拆分：SSH 部分不适用，Skills/MCP 本地独立启停转待排期） |
| 放弃或不适用 | 13 | 上游 SDK 升级提交、SSH/CI/桌宠/品牌等不适用项 |
| 历史漏记 / 空窗补记 | 8 | `d10ee09`、`ec9280d`、`cf6240e`、`bf88b13`、`2a3b6e0`、`942ed26`、`f32cdc1`、`7e198a9`（任务通知） |

> 注：`d10ee09` 与 `ec9280d` 本次补登记；`6b9ef17` 已补入低优先/待排期；`f8f3b67` 拆分处置（SSH 按环境隔离不适用，本地 Skills/MCP 独立启停需求保留待排期）。`d10ee09` 已于 2026-12-24 跟随回退（m7 移除、SDK 原生压缩恢复）。
