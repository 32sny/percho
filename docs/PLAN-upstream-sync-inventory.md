# 上游同步清单（Jaxton07/percho → 32sny/percho）

> 创建：2026-12-08。基线：本地 main = v0.7.8 + SDK 1.7.0 迁移（79babfb/72e983d）；上游 upstream/main = 83f4282。
> 差距：本地领先 92，上游领先 146（已归类）。side 分支 `chore/general-optimizations` 有 7 个未并入 main 的提交。
> 裁决规则：每条目状态 ∈ {待评估 / 采纳 / 保留本方 / 合并调和 / 放弃 / 已落地}，裁决后登记到"决策记录"。

## 0. SDK 迁移基线对齐（先行件）

- **cac1fb9** `chore: upgrade Pi SDK to 1.7.0 (#201)` —— 上游 1.7.0 迁移。**状态：进行中**
  - 补丁面对比（实证）：
    - pi-agent-core：两边补丁几乎等价（同 4 文件/18 hunk，lease×45-46、abort×3）——收敛，基本无痛
    - pi-coding-agent：上游补丁**零 `_hostPause`、零 message-control**——host 暂停/恢复与消息控制层为 fork 独有，**合并时必须保留本方版本**
    - 上游多覆盖 extensions/cache-warmer/session-manager 重叠区——逐 hunk 调和
  - 上游新增资产：`sdk-upgrade-compat.test.ts`（141 行）、`sdk-model-diagnostics.test.ts`、model-diagnostics 设置链路、`pi-1.5.1-session.jsonl` fixture、MessageList/sessions store 改动
  - 冲突预判文件：`packages/backend/src/pi-backend.ts`、`execution-handlers.ts`、`runtime/release.ts`、`session/registry.ts`、`settings/settings.ts`、renderer `sessions.ts`、`MessageList.tsx`、三份 package.json、lockfile、两份 pi 补丁

## 1. 修复簇（26+，多数低风险）

| 提交 | 摘要 | 状态 |
|---|---|---|
| e118d4f | fix(ui): preserve failure boundaries and scoped catalog recovery | 待评估 |
| cce3a4d | fix(chat): hide recovered retry failures in history | 待评估 |
| 0511afc | fix(ui): polish chat controls and session catalog status | 待评估 |
| 0b9c6dc | fix(chat): live status animating across window focus (#186) | 待评估 |
| 6fb7fc9 | fix: request retries to five with exponential backoff | 待评估 |
| 4428e79 | fix: 首次启动迁移容错 (#183) | 待评估 |
| 92163a9 | fix(mcp): 运行状态与重连+精简设置界面 (#182) | 待评估 |
| 96a6b58 | fix(desktop): register background protocol before startup (#180) | 待评估 |
| 78c02ed | fix: stabilize message collapse + per-turn token speed (#173) | 待评估 |
| b4bd233 | fix: missing replies / stuck Thinking after GC reopen (#166) | 待评估 |
| 31516fb | fix: platform file manager in path menu (#160) | 待评估 |
| afcf429 | fix: streaming fences degrading to bare pre (#159) | 待评估 |
| 1145c7a | fix: don't reuse another model's context usage after switch (#167) | 待评估 |
| 6c0607f | fix: code block copy button on single-line blocks (#162) | 待评估 |
| 526da85 | fix: collapse user messages with references (#155) | 待评估 |
| a97da74 | fix: clear retry hint on resumed output + reconnect UI | 待评估 |
| 75b2036 | fix: persist device ID for OpenAI subscription login (#150) | 待评估 |
| a94df83 | fix: stream subagent events only while viewing (#148) | 待评估 |
| 1781acc | fix: 输入框粘贴文件走原生路径 (#123) | 待评估 |
| ee93957 | fix: Markdown 表格优化+代码块空行 (#137) | 待评估 |
| 4cda980 | fix: 模型请求前检查压缩并安全暂停恢复 (#136) | 待评估（与 fork compaction 面重叠，细查） |
| 3506396 | fix: cached remote sessions while SSH offline (#129) | 待评估（依赖 SSH 特性） |
| f1a0585 | fix: download Electron binary in postinstall (#115) | 待评估（本轮已手动补过同类问题） |

## 2. 特性簇（44，按建议优先级）

### 2.1 SSH 远程开发系列（先收）
- **fe8f06d** feat: experimental SSH remote development (#128) —— 待评估
- **53d002a** feat(remote): 桌面登录 SSH 远端模型订阅 (#226) —— 待评估
- **a7a2b84** feat: auto-update SSH runtimes + subagent UI polish (#202) —— 待评估
- side 分支附加：a01485c / 4a95f38（SSH 身份加固）—— 待评估

### 2.2 高价值独立特性
- **ab181ba** feat(ask-user): 内置 ask_user 提问工具+卡片+回执 (#219) —— 待评估
- **7ff0783** feat(settings): 联网搜索独立凭据进模型页、子代理/工具卡片化 (#217) —— 待评估
- **50ebd70** feat(sessions): 安全归档+分页目录 (#118)(#169) —— 待评估
- **e1f7d24** feat(charts): 聊天内安全渲染 ECharts —— 待评估
- **c0af925** feat(search): 会话搜索对话框 —— 待评估
- **c5c64d9** feat: npm 扩展更新支持+空回复边界 (#210) —— 待评估
- **64c6310** feat(extensions): 显示已装版本与可用更新 (#146) —— 待评估
- **749b216** feat: Windows 默认启用 PowerShell (#199) —— 待评估
- **a2771da** feat(windows): 关闭工作台到系统托盘 —— 待评估
- **6936b42** feat(projects): 移除项目时保留会话 —— 待评估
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
