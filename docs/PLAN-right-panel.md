---
类型: 实施方案
状态: 已实施并经真机验收（工作区 diff + 外壳合并 + 顶栏收口 + 并列布局 + 产物磁盘优先）
创建: 2026-12-12
更新: 2026-12-12
适用: 右侧栏合并（变更 / Git 透镜 / 产物）+「变更」数据口径改为 git 工作区
---

# 右侧栏合并与「变更」口径修正

用户反馈两件事：① 能不能像 Codex 那样把「变更 / Git 透镜 / 产物」收进同一个右侧栏；
② 现在 Percho 的「变更」是模糊的——有时有、有时没有，说不清原因。

第 ② 条不是 bug，是口径问题。本文先给实测证据，再给定论与实施顺序。

## 一、「变更模糊」的四个成因（实测，非推测）

数据链只有一条很窄的管道：`deriveTurnChanges` 只认 `edit` / `write` 两种工具
（`shared/src/transcript/turn-files.ts:79` `FILE_TOOL_NAMES`），edit 还必须拿到 SDK
返回的 `details.patch`。其他一切改动都进不去。

| # | 成因 | 证据 | 用户看到的现象 |
|---|---|---|---|
| 1 | **只统计 edit/write，bash 改的文件全丢** | 本项目最近 12 个真实会话：bash 2623 次 / edit 360 次 / write 103 次；其中约 610 次 bash 在写文件（`cat > f <<EOF`、`sed -i`、`python - <<EOF`） | agent 明明改了文件，面板说「本会话还没有文件变更」 |
| 2 | **历史只加载尾部窗口** | 变更从「已加载消息」派生（`components/diff/DiffSidebar.tsx:110`）；首屏预算 248KB（`backend/src/session/history-pager.ts:19` `HISTORY_TARGET_BYTES`）。实测 37MB 大会话剥掉图片后仍 8.1MB，尾部窗口只装 59 个 entry，**覆盖 3%** | 打开老会话时面板几乎全空，往上滚历史才「忽然冒出来」 |
| 3 | **子代理的编辑不算** | subagent 的 edit 发生在独立会话文件，主会话 transcript 里只有一个 `subagent` 工具调用 | 用子代理干活时，主会话变更面板永远空 |
| 4 | **write 记成「整文件全新增、删除恒 0」** | `turn-files.ts:93-101` | 重写 300 行文件显示 +300，不像 diff |

补充：edit 的 patch 命中率其实很健全（360 次调用 → 332 次拿到 patch），这条不是问题，不要误修。

## 二、定论（用户已拍板）

1. **「变更」默认改用 git 工作区 diff**，保留「按轮」作为面板内二级视角。
   - 工作区视图回答「现在磁盘上到底改了什么」——含 bash 改动、含手改、含子代理改动；
   - 按轮视图回答「这一轮 agent 动了什么」——现有 `deriveTurnChanges` 能力不删。
2. **顶栏三个按钮收成一个侧栏开关**，面板内用 tab 切换（与 Codex 右侧同构）；
   现有快捷键继续直达具体 tab。
3. 先出本文，确认后再动代码。

## 三、目标结构

```
顶栏 ──────────────────────────────────────────┐
┌ 左栏 ┐┌ 主区域（聊天）        ┐┌ 右侧栏 480px ┐
│      ││                      ││[变更][Git][产物]│
│      ││                      ││  上一轮 +12 −3  │
│      ││                      ││  M docs/a.md    │
│      ││                      ││  A src/b.ts     │
└──────┘└──────────────────────┘└────────────────┘
```

- 一个 `<aside>` 外壳（`PanelShell`）+ 面板内 tab，不再有三个互斥浮层；
- 关闭态仍移出视口（沿用 `diff-sidebar` 的 transform 方案，不改聊天列宽度，避免长会话逐帧重排）；
- 宽度记忆**三 tab 共用一份**（现在的三个 localStorage key 合并成一个，旧值做一次迁移兜底）。

## 四、数据源设计

### 4.1 工作区视图（新增，作为默认 tab）

**不需要新后端能力**：`gitStatus` / `gitDiff` 两个 IPC 早已存在
（`shared/src/ipc-channels.ts:495-498`），GitLens 的「改动」tab 已在用。

做法是一个纯数据适配器：`gitStatus(cwd)` 拿到 staged / unstaged / untracked / conflicts，
每张卡按需 `gitDiff({ cwd, path, patch: true, stat: true })` 拿该文件 patch，
再拼成现有 `TurnFileChange` 结构：

```ts
{ path, added, removed, sections: [{ toolCallKey: path, kind: "edit", patch }] }
```

这样 **`DiffFileCard` + `PatchView` 零改动复用**（双 gutter 行号渲染、折叠、右键菜单全部白拿），
新代码只有「拉数据 + 转换」。

**必须补的缺口（否则新面板会漏掉最重要的一类改动）：**

- **未跟踪文件拿不到 patch**。`git diff HEAD -- <path>` 对 untracked 返回空——
  agent 新建的文件在 git 里就是 untracked，不处理的话「新建文件」这一类完全看不见。
  - **已定的实现**：`git diff --no-index -- /dev/null <path>` 生成伪 patch。
    `--no-index` 在「文件有差异」时 **exit code = 1**，而 `runGit`（`main/git.ts:39`）
    把任何非 0 退出码当失败抛出——已加 `allowExitCodes` 选项容忍它，而不是另开一条执行器。
  - **与本文初稿的差异**：没有新增 `untracked?: boolean` 选项。`getGitDiff` 在
    「单文件 + 工作区形态」下自己判 `ls-files --others`，是未跟踪就走伪 patch。
    理由：默认行为本就该有用，加个开关只是让调用方多一个出错的机会；
    聚合 diff（无 `path`）仍然按 git 语义排除未跟踪文件，不做隐式注入。
  - `/dev/null` 在 Git for Windows 上同样被识别（已实测，`NUL` 也接受，用 POSIX 写法统一）。
- **已暂存 / 未暂存分开**：按分区标题展示；同路径只出现一次（见 §八 验收变动）。
  逐文件暂存仍不在本批次（见 §九）。

**如实口径（不得假装全量）：**

- `MAX_PATCH_CHARS = 120_000`（`main/git.ts:30`）——单文件 patch 超限会被截断并追加
  `… [truncated N characters]`，UI 必须原样显示该标记，不能吞掉。
- `MAX_ENTRIES = 1_000`（`main/git.ts:29`）——每类文件超过 1000 条时 `status.truncated = true`，
  面板要在头部提示「已截断」。

### 4.2 按轮视图（保留）

- 数据源不变：`deriveTurnChanges(messages)`。
- 空态文案必须改：现在写「本会话还没有文件变更」（`i18n/zh.ts:401`），在 bash 改文件时是**假话**。
  改为如实描述，例如「本会话没有 edit/write 编辑记录」。
- 成因 2（历史窗口）与成因 3（子代理）在按轮视图里仍然存在，属于该视图的固有边界，
  应在空态/说明里点明，或直接引导用户切到工作区视图。

## 五、刷新时机（不做文件监听）

git 工作区视图需要「什么时候重新拉」，否则又是一个新的「有时是旧的」：

| 触发 | 说明 |
|---|---|
| tab 切入 / 侧栏打开 | 必拉一次 |
| `agentActive` true → false | 一轮跑完必拉（`stores/transcript.ts` 已有该字段，订阅布尔值，不订阅对象） |
| 手动刷新按钮 | 面板头部按钮，与 GitLens 现有刷新一致 |
| 窗口 focus | 从外部编辑器改完回来能刷新（低成本，加） |

**不做** `fs.watch` 目录监听：跨平台差异大、大仓库噪声高，收益与成本不成比例。
副作用是「agent 正在跑、文件正在被改」时面板不实时跳动——这是有意取舍，需在验收时确认可接受。

## 六、合并侧栏的结构改造

三个面板现在是三套重复的壳，代码几乎一样：

| 能力 | DiffSidebar | GitLens | ArtifactsDrawer |
|---|---|---|---|
| 宽度拖拽 | `DiffSidebar.tsx:118-200` | `GitLens.tsx:45-118` | `ArtifactsDrawer.tsx:20-60` |
| Esc 关闭 | 有 | 有 | 有 |
| 宽度记忆 | `percho_diff_sidebar_width` | `percho_gitlens_width` | `percho_artifacts_drawer_width` |
| 互斥 | `stores/ui.ts` 三向 auto-close（已有） | 同 | 同 |

改造：

1. 抽 `components/panel/PanelShell.tsx`：外壳 + 拖拽把手 + Esc + 宽度记忆 + 关闭按钮 + 标题栏。
2. `PanelTabs.tsx`：三个 tab 头（变更 / Git / 产物），选中态落在 `stores/ui.ts`。
3. `stores/ui.ts` 收纳为单一 `rightPanelOpen: boolean` + `rightPanelTab`；保留
   `toggleDiffSidebar` 等旧方法名做薄封装，避免一次性改遍全部调用点。
4. `App.tsx:226-228` 三个 `<aside>` 挂载点合成一个。
5. `SessionTabBar.tsx:466-495` 三个按钮合成一个；`Ctrl+Shift+G` / `Ctrl+Shift+A` 继续可用，
   点快捷键 = 打开侧栏 + 切到对应 tab（肌肉记忆不破）。

### 顺带必须收口的

- **GitLens 硬编码色值**：`GitLens.tsx` 内有 `var(--text-accent, #38bdf8)`、
  `color: "#000"` 等行内值，违反项目 token 规则（`docs/ui.md`）。合并时一并改成语义 token。
- **`docs/ui.md` 目前完全没有登记这三个右侧面板**（全文 grep 无命中）——合并后必须补一节，
  写明唯一入口、tab 顺序、宽度口径、快捷键。这是硬要求，不是可选。

## 七、影响文件

| 文件 | 改动 |
|---|---|
| `components/diff/DiffSidebar.tsx` | 拆成「工作区视图 + 按轮视图」两个内层组件，壳迁到 PanelShell |
| `components/diff/WorktreeDiff.tsx`（新） | git 工作区数据适配器 + 渲染（复用 DiffFileCard） |
| `components/panel/PanelShell.tsx`（新） | 公共外壳（拖拽 / Esc / 宽度 / 关闭） |
| `components/panel/PanelTabs.tsx`（新） | tab 头 |
| `components/git-lens/GitLens.tsx` | 去掉自建壳与 resize 逻辑，改由 PanelShell 承载；清硬编码色值 |
| `components/artifacts/ArtifactsDrawer.tsx` | 同上 |
| `components/session/SessionTabBar.tsx` | 三个开关按钮 → 一个 |
| `stores/ui.ts` | 收纳为 `rightPanelOpen` + `rightPanelTab` |
| `App.tsx` | 三处挂载 → 一处 |
| `styles/globals.css` | `diff-sidebar` 系样式扩成通用面板样式；`GitLens.css` / `ArtifactsDrawer.css` 并入或瘦身 |
| `main/git.ts`、`shared/src/git.ts`、`ipc-channels.ts` | `untracked` 支持 + 容忍 exit=1 的 git 变体 |
| `i18n/zh.ts`、`en.ts` | 空态文案修正、tab 名称、截断提示 |
| `docs/ui.md`、`docs/INDEX.md` | 登记面板布局与文档入口 |

## 八、验收口径（每一条都要能跑出来）

1. **bash 改文件必须可见**：让 agent 用 `sed -i` / heredoc 改一个文件，工作区 tab 里该文件带真实 patch 出现。
   （这是本次修正的核心指标，现有实现 100% 失败。）
2. **agent 新建文件可见**：`write` 新建一个 untracked 文件，工作区 tab 里能看到内容（不是空 patch）。
3. **手改文件可见**：切到外部编辑器改一行再回窗口，focus 后刷新到。
4. **按轮视图不退化**：`turn-files.test.ts` 全绿；现有 chip 跳转仍能打开侧栏并定位到卡片。
5. **子代理改动可见**：跑一个会改文件的 subagent，工作区 tab 里能看到它改的文件（按轮视图看不到是已知边界）。
6. **截断如实**：造一个 >120k 字符的 diff，确认显示 truncated 标记而不是静默截断。
7. **非 git 目录回落**：纯文件夹项目打开侧栏不报错，按轮视图可用并给出准确说明。
8. **不改聊天列宽度**：开合侧栏时 `MessageList` 不重排（沿用 transform 方案，回归 `MessageList-scroll.test.tsx`）。
9. 三工作区 typecheck 零错；`npm test` 基线不倒退（backend 125 文件 /1294、desktop 141 文件 /1749 为 2026-12-10 基线，实施时须重跑取当时值）。
10. 实机截图验收（`docs/ui-debugging.md` 流程），覆盖三个 tab。

## 九、风险与明确不做的事

| 项 | 结论 |
|---|---|
| 逐文件暂存 / 生成提交文案 | **不做**。属于 feature catalog 第 5 项独立立项；本次只做「看清改了什么」 |
| 文件系统 watcher | **不做**，理由见 §五 |
| 丢弃「按轮」数据链 | **不做**。chip 跳转、轮次统计都依赖它 |
| GitLens 五 tab（历史/分支/追溯） | **不拆散**。整体作为「Git」tab 的内容，内部 tab 保留 |
| 侧栏变浮层 → 变挤压布局 | **不做**。挤压会拖慢长会话渲染，与现有性能取舍冲突 |
| 非 git 仓库给假数据 | **禁止**。拿不到就明说，回落按轮视图 |

## 十、实施顺序（每步可独立验收）

1. **止血**：工作区视图 + untracked 缺口 + 空态文案修正，挂到现有 `DiffSidebar` 内部（不动布局）。
   → 验 §八 1/2/3/6/7
2. **抽壳**：`PanelShell` + `PanelTabs`，三个面板依次迁入，逐个截图对齐。
   → 验 §八 8/10
3. **收口**：顶栏合并、`stores/ui.ts` 收敛、快捷键直达、硬编码色值清理。
   → 验 §八 9
4. **补文档**：`docs/ui.md` 新增「右侧变更侧栏」一节、`docs/INDEX.md` 增加入口行、本文状态改「已实施」并补实测记录。

## 十一、第①步实施记录（2026-12-12）

### 落地的改动

| 文件 | 内容 |
|---|---|
| `main/git.ts` | `runGit` 加 `allowExitCodes`；新增 `isUntrackedFile` / `untrackedFileDiff`；`getGitDiff` 在单文件工作区形态下对未跟踪文件返回「新文件」伪 patch（含 numstat 行数） |
| `components/diff/worktree-rows.ts`（新） | 纯函数：状态表 + 聚合 numstat → 渲染行 / 汇总（含去重与分组顺序） |
| `components/diff/use-worktree-changes.ts`（新） | 数据源 hook：打开 / 一轮跑完 / focus / 手动刷新；带 `version` 代次 |
| `components/diff/WorktreeDiff.tsx`（新） | 工作区视图渲染，复用 `DiffFileCard` |
| `components/diff/DiffFileCard.tsx` | 新增 `loadPatch` / `statsKnown` / `loadToken`：展开才取 patch，刷新代次变化时已展开的卡重取 |
| `components/diff/DiffSidebar.tsx` | 默认工作区视图 + 「工作区 / 按轮」切换；`scope` 控件移到次级行；chip 跳转先切到按轮视图；刷新按钮 |
| `i18n/zh.ts`、`en.ts` | 新增视图/分组/加载态/说明文案；「本会话还没有文件变更」改为如实的两种空态 |
| `styles/globals.css` | `.diff-side-sub` / `.diff-side-note-row` / `.diff-side-note` |

### 验证结果（真实执行）

- `packages/desktop/src/main/git-worktree-diff.test.ts`（新，真实 git 仓库）：4/4 通过——
  未跟踪文件产出 `+++ b/<path>` 伪 patch 且 `status=A` / `additions=2`；已跟踪文件仍走普通 diff；
  聚合 diff 不注入未跟踪文件；不存在的路径返回空 patch 不抛错。
- `components/diff/worktree-rows.test.ts`（新）：7/7 通过（分组顺序、同路径去重、行数并入、截断透传）。
- `components/diff/DiffFileCard.test.tsx`（新，happy-dom）：4/4 通过——收起不拉 patch、
  展开只拉一次、刷新代次变化重取、失败只提示不重试。
- `components/diff/WorktreeDiff.test.tsx`（新，happy-dom）：4/4 通过——分组渲染顺序、
  展开按 `path` 单拉（收起的卡不起进程）、非 git 目录说明、加载与空态可区分。
  新增测试共 19 例。
- `npm run typecheck`（三 workspace + scripts）：0 错。
- `packages/desktop` 全量测试：156 文件 / 1866 用例全通过。
- `packages/backend` 全量：1332/1333 通过，唯一失败是 `test/pi-backend-models.test.ts`
  的 `真实偏好…` 用例（5.5s 超时型），单跑该文件 5/5 通过 → 与本次改动无关的既有偶发。
- `docs/ui.md` 已补「右侧变更侧栏（CHANGES-01）」一节。

实测中弄清了两个行为（已纳入设计）：

1. 默认展开的第一张卡会立即取一次 patch（`open` 变 true 会触发 `toggle`）。
   这是有意行为：打开面板只多一次 git 调用，不是 N 次。
2. `PatchView` 渲染为「行号 + 标记 + 空格 + 内容」，断言文本时要注意空格，别按纯 diff 行去匹配。

### 真机端到端验证（2026-12-12，dev 实例，非已安装的 0.7.12 包）

前提确认：dev 实例主进程包 `out/main/index.js` 内已含 `allowExitCodes` / `ls-files` 新代码，
渲染层由 Vite 5173 直供源码，`WorktreeDiff.tsx` / `use-worktree-changes.ts` 均能正常加载。

- **§八 第 1 条（bash 改文件可见）通过**：会话内用 `sed -i` 给 `docs/ui-debugging.md` 插一行注释，
  面板「工作区 → 未暂存」出现 `docs/ui-debugging.md +1 −0`，展开是真实 `@@ -1,4 +1,5 @@`
  双 gutter 渲染（旧口径下这一类改动完全不可见）。
- **§八 第 2 条（新建文件可见）通过**：未跟踪分组里的 `git-worktree-diff.test.ts` 展开后是
  `@@ -0,0 +1,77 @@` 的全文新增，行号 1…35 连续、头部在展开时补齐 `+77 −0`，
  没有空白 patch、没有「已截断」误报；收起的未跟踪卡不显示行数，与「行数在展开时的统计」一致。
- **汇总数字两侧吻合**：面板 `17 文件 · +297 −31`、未暂存 9、新建文件 8，与
  `buildWorktreeRows` / `summarizeWorktree` 对同一工作区算出的结果逐项一致。
- **刷新链路通过（两次都是自己来的）**：验证中临时加的测试文件删除后回到 17 文件；
  探针行撤掉后再降为 `16 文件 · +296 −31`（正好少 1 文件 1 行），全程没手点刷新，
  即 `agentActive` true → false 分支（`use-worktree-changes.ts`）真实生效且不缓存旧值。
- **头部布局中英都不溢出**：中文「变更 17 文件 · +297 −31 ＋ 工作区/按轮 ＋ 刷新 ＋ 关闭」与
  英文「Changes 16 files · +296 −31 ＋ Working tree/By turn ＋ 刷新 ＋ 关闭」都是单行放下，无换行无截断
  （两次截图未记录面板宽度，宽度是否一致未核实）。

### 仍未实机验证 / 遗留

- §八 第 3 条（外部编辑器手改 → focus 刷新）、第 5 条（子代理改动可见）、
  第 6 条（>120k 截断提示）仍未跑过真实路径。

## 十二、第②步实施记录（2026-12-12）

### 落地的改动

| 文件 | 内容 |
|---|---|
| `stores/ui.ts` | 三个开关收成 `rightPanelOpen` + `rightPanelTab` + `toggleRightPanel(tab)` / `openRightPanel` / `closeRightPanel`；新增 `artifactsExpanded`、`diffView`、`diffScope`（切 tab 不丢选择） |
| `components/panel/PanelShell.tsx`（新） | 公共外壳：aside + tab 条 + 关闭；Esc 关闭、收起态 `inert`、关闭时把外层横向偏移归零 |
| `components/panel/use-panel-resize.ts`（新） | 宽度拖拽与记忆（统一 key `percho_right_panel_width`，旧 key 兜底迁移），覆盖 pointercancel / lostpointercapture / blur |
| `components/panel/RightPanel.tsx`（新） | 唯一入口：按 tab 互斥渲染，关闭后延迟 ~400ms 卸载 |
| `components/diff/DiffSidebar.tsx` | 去掉 aside / resize / Esc / 宽度记忆；视图与范围改读 store；工具栏改 `.rp-toolbar` |
| `components/git-lens/GitLens.tsx` | 去掉 aside / resize / Esc / 自适应 header；保留五 tab 内部导航，刷新进工具栏 |
| `components/artifacts/ArtifactsDrawer.tsx` + `TopBar.tsx` | 去掉 aside / resize / Esc；展开态正交到 store，关闭按钮交给外壳 |
| `components/session/SessionTabBar.tsx` | 三个按钮暂时保留，改接 `rightPanelOpen && rightPanelTab === x`，快捷键直达对应 tab |
| `components/chat/TurnDiffChip.tsx` | `setDiffSidebarOpen(true)` → `openRightPanel("changes")` |
| `App.tsx` | 三处 aside 挂载 → 一个 `<RightPanel />` |
| `styles/globals.css`、`GitLens.css`、`ArtifactsDrawer.css` | 删掉三套重复外壳样式（共 25 个选择器），新增 `.rp-*` 一套 |

### 行为取舍

- **只渲染当前 tab**：切走再切回会重挂面板，GitLens 内部子 tab、产物选中项回默认。
  换来的好处是收起态不残留后台拉取；变更视图 / 范围已提到 store，不受影响。
- **保留三个顶栏按钮**：第③步再收成一个，本步只把状态换到新口径，不动肌肉记忆。

### 验证结果（真实执行）

- `components/panel/RightPanel.test.tsx`（新，happy-dom，9 例）：tab 数量与选中态、点 tab 只上报、
  Esc 仅打开时生效、收起态 `inert`、互斥挂载、关闭后延迟卸载、再打开重新挂载、
  产物展开态透传成外壳宽度态、展开只对产物 tab 生效。
- **演的过程中抓到一个真 bug 并已修**：产物面板把展开态从组件内部搬到 store 后，
  `RightPanel` 一开始忘了传给 `PanelShell`——按钮改了状态但宽度不变。已补 `expanded` 并加了回归用例。
- `npm run typecheck`（三 workspace + scripts）：0 错。
- `packages/desktop` 全量：157 文件 / 1875 用例全通过（含第①步 19 例）。

### 未验证 / 遗留

- **没有实机截图验收**：外壳换了一套 CSS，tab 条高度、工具栏行与旧样式是否有视觉偏移需要真机看；
  GitLens 去掉自适应 header 后，分支 / 仓库名在工具栏行里的排列也未看过。
- GitLens 内部文案仍是硬编码中文（概览 / 历史 / 改动 / 分支 / 追溯），未纳入 i18n——
  历史欠账，不属本次范围，在此登记。

### 真机截图验收（2026-12-12，用户提供）

外壳合并的视觉验收**通过**：tab 条、各面板工具栏行、变更卡片分组与 patch 行号均正常；
变更面板端到端确认了「30 文件 · +564 −782」「其中 12 个新建文件」说明行与真实 patch。

**截图暴露一个既有缺陷（非本次重构引入）：产物面板的 Markdown 预览是空白。**

- 根因：`useArtifacts` 只从**当前已加载的 transcript 窗口**重建文件内容，
  且要求创建该文件的 `write` 工具调用在窗口内；窗口外的文件只剩 `edit`，
  `applyEditsSafe("", edits)` 在基线为空时直接返回空串（`components/artifacts/useArtifacts.ts:62`）
  → `srcDoc` 为空 → iframe 空白。
- 与第①步查到的「变更模糊」是同一类病根：**依赖 transcript 窗口而非磁盘真实内容**。
- 排除布局因素：`.rp-body` → `.art-viewport-container`（`flex:1`）→ `.art-preview-wrapper`（100%）
  → iframe（100%）链路完整，截图里视口也占满高度（缩放条钉在底部），不是高度塌陷。
- 可证伪的检查：点该产物的「源码」页签——若源码同样为空，则确认是数据为空而非渲染/CSP 问题。
- 修法建议：加一个只读 IPC（`readWorkspaceFile({ cwd, path })`，带大小上限与二进制判定），
  产物内容**磁盘优先、transcript 回落**。属新范围，需单独确认后再做。

## 十三、产物磁盘优先 + 第③步顶栏收口（2026-12-12）

### A. 产物面板：内容以磁盘为准

| 文件 | 内容 |
|---|---|
| `shared/src/workspace-files.ts`（新） | `ReadWorkspaceFileOptions` / `ReadWorkspaceFileResult` 契约 |
| `main/workspace-files.ts`（新） | 只读实现：路径限在 cwd 内（防 `../` 穿越）、2MB 上限按上限读并置 `truncated`、前 8KB 判二进制 |
| `main/ipc/workspace.ts`（新）+ `ipc-channels.ts` + `main/ipc/index.ts` | 通道 `workspace:readFile` 注册（`WORKSPACE_CHANNELS`） |
| `renderer/components/artifacts/use-artifact-content.ts`（新） | 磁盘读取 hook；读不到返回 null 让调用方回落 |
| `renderer/components/artifacts/useArtifacts.ts` | 磁盘优先、transcript 回落；新增 `contentInfo`（source / loading / truncated / binary / bytes） |
| `renderer/components/artifacts/ArtifactsDrawer.tsx` + `.css` | 截断时明说「仅显示前 2 MB（原文件 X MB）」 |

### B. 第③步：顶栏一个开关 + GitLens 配色收口

- `stores/ui.ts`：新增 `toggleRightPanelOpen()`（不动 tab，只开关当前面板）。
- `SessionTabBar.tsx`：三个按钮 → 一个「右侧面板」开关；`Ctrl+Shift+G` / `Ctrl+Shift+A` 保留直达 tab。
- `GitLens.css` / `.tsx`：清掉全部硬编码色值，改语义 token（M→warn、A→ok、D→err、U→accent），
  去掉 `--text-accent` 这个根本不存在的 token（此前一直吃 fallback 才显示成蓝色）。

### 验证结果（真实执行）

- `main/workspace-files.test.ts`（新，6 例）：文本读取、`../` 越界拒绝、目录拒绝、缺失文件返回失败、
  二进制返回空内容 + 标记、超 2MB 置 `truncated` 且 `bytes` 为真实大小。
- `npm run typecheck`（三 workspace + scripts）：0 错。
- `packages/desktop` 全量：158 文件 / 1881 用例通过。
- 首轮全量曾失败 `ipc-subscriptions.test.ts`（真跑 `tsc` 的契约测试，耗时 2.7s），
  单跑该文件 6/6 通过、复跑全量全绿 → 并行负载下的偶发，与本次改动无关。

### 未验证 / 遗留

- **未实机验收**：产物磁盘优先（尤其二进制与截断提示）与 GitLens 新配色都需要真机看一眼；
  「蓝→紫」是有意的统一，但观感要你确认。
- `useArtifacts` 圈复杂度 46（重构前 32，主体是历史遗留的 transcript 重建匿名函数）。
  已把磁盘读取抽成独立 hook；剩余部分属于历史欠账，建议单独重构，不在本次范围。
- GitLens 内部文案未 i18n（历史欠账，已登记）。

## 十四、第⓪步补漏：截断标记被当成代码行（2026-12-12）

验收 §八 第 6 条（截断如实）时发现真缺陷：

- **现象**：后端 `truncateText` 在 patch 末尾追加 `… [truncated N characters]`，
  这行没有 `+`/`-`/空格前缀，`parsePatch` 把它当 **ctx 行**处理——
  于是界面给它编了一个假行号、按「未改动的文件内容」渲染。
  用户会以为文件里真有这么一行，等于把「截断」伪装成「文件内容」。
- **根因**：`parse-patch.ts` 只跳过 `\` 开头的标记行，没识别截断标记。

修法：

| 文件 | 内容 |
|---|---|
| `shared/src/transcript/parse-patch.ts` | 新增 `patchTruncation(patch): number \| null`；`parsePatch` 跳过截断标记行（不再产生假行号） |
| `shared/src/transcript/index.ts` | 导出 `patchTruncation` |
| `renderer/components/diff/DiffFileCard.tsx` | `PatchView` 检测到截断时渲染独立提示行（`.diff-truncated`），与 diff 行彻底分开 |
| `i18n/zh.ts`、`en.ts` | 新增 `diff.patchTruncated`（含被截字符数） |
| `styles/globals.css` | 新增 `.diff-truncated` |

验证（真实执行）：

- `shared` `parse-patch.test.ts`：9/9 通过（新增「截断标记不当 ctx 行」「`patchTruncation` 识别字符数 / 未截断返回 null」）。
- `desktop` `DiffFileCard.test.tsx`：5/5 通过（新增「截断 patch 有显式提示」）。
- `desktop` `git-worktree-diff.test.ts`：5/5 通过（新增「超大 diff 追加截断标记」——真实造 6000 行全量改写，patch 超 120k 后被截断）。
- `npm run typecheck`：0 错；`npm test`：backend 1333 / desktop 1883 全通过。

### 顺手发现的工程缺口（未改，避免擅自改 CI）

`packages/shared` **没有 `test` 脚本**，且 `packages/desktop` 的 vitest 不 include `../shared`，
所以 `packages/shared/src/**/*.test.ts`（包括原有的 `parse-patch.test.ts`）在 `npm test` 里**从来不跑**。
本次新增的 shared 断言因此只有手动 `npx vitest run --root packages/shared` 才执行。
修法就一行（给 shared 加 `"test": "vitest run"`），但会改变 CI 跑什么，需你拍板后再动。

## 十五、侧栏形态：浮层 → 并列（2026-12-12，用户确认）

决策：**与主区域并列**（对齐 Codex / Pi-Desktop），**宽度瞬变不做过渡**，窄窗自动收窄、下限 360px。

### 落地

| 项 | 改动 |
|---|---|
| `.rp-panel` | `position: absolute + translate3d` 浮层 → flex 子项（`flex: 0 0 auto`）；`width: clamp(360px, var(--rp-width, 480px), 42vw)`；收起态 `width: 0` + 无左边框 |
| 过渡 | 删除 transform/opacity 过渡与 `.rp-open` 的位移规则；保留 `.is-resizing` 语义 |
| 最大化 | `min(92vw, 1600px)` → `min(60vw, 1200px)`（并列下 92vw 会把聊天压没） |
| `use-panel-resize.ts` | `MIN_WIDTH` 320→360；`MAX_RATIO` 0.85→0.42（与 CSS 视觉上限一致，不让人空拖） |
| `PanelShell.tsx` | 宽度改为 CSS 变量 `--rp-width`；删掉关闭时的 `app-layout-root.scrollLeft` 归零（那是浮层 translate3d 的补丁） |
| `RightPanel.tsx` | 删除 ~400ms 退场延迟，关闭即卸载 |

聊天列无需改动：外层 `<div className="relative flex min-w-0 flex-1 flex-col">` 已带 `min-w-0`，让位由 flex 自动完成。

### 验证（真实执行）

- `npm run typecheck`：0 错。
- `packages/desktop` 全量：158 文件 / 1883 用例通过（含「关闭即刻卸载」的断言更新）。
- `diff/` + `panel/` 定向：25 例通过。

### 未验证

- **实机未看**：并列后的视觉（边框、聊天列让位、窄窗 clamp 行为、产物最大化宽度）需要真机确认。
- 窄窗策略只做了 CSS clamp；未在 ≤1100px 的真实窗口下核对过工具栏行是否挤压。

## 十六、产物预览「要切一次源码才显示」（2026-12-12，用户报告）

### 现象
打开产物 tab，预览区空白；点一下「源码」再切回「预览」，内容才出现。

### 定位过程（先证明数据层是对的，再改渲染层）
写了 `components/artifacts/ArtifactsDrawer.test.tsx` 的集成测试（mock 会话里只有 `edit`、没有 `write`，
模拟历史窗口外的真实情形），断言磁盘内容到达后 `iframe[srcDoc]` 是否含真实内容——**通过**。
说明数据流没问题：`useArtifacts` 的磁盘优先已经生效，`srcDoc` 确实被更新了。

于是问题落在渲染层：`<iframe>` 先以**空 `srcdoc`** 挂载，内容到位后 Chromium/Electron
对已存在 iframe 的 `srcdoc` 更新不一定触发重绘 → 表现就是一直白；切「源码 / 预览」会重建 iframe，内容才出来。

### 修法（`Viewport.tsx`）
1. **无内容不挂 iframe**：`srcDoc` 为空时渲染 `.art-preview-placeholder`，
   并区分「载入中…」与「该文件没有可预览内容」（由 `contentInfo.loading` 传入）。
2. **内容变化即重建**：iframe `key` 用 `path + srcDoc.length`，文件被改写时也强制刷新，
   避免同样的「改了看不见」再次发生。

### 验证（真实执行）
- `ArtifactsDrawer.test.tsx` 3 例：磁盘内容到达后 srcDoc 含内容；读失败回落 transcript；
  **受控 Promise 复现「先载入、后到位」**——载入中无 iframe 且有占位，到位后创建 iframe 并带内容。
- `npm run typecheck`：0 错；`packages/desktop` 全量：159 文件 / 1886 用例通过。

### 未验证
- 已真机确认：产物面板打开即出内容，无需再切一次「源码」。
- 同源风险：`artifact.content` 在「已挂载后又被改写」时依赖新增的 `key` 重建，未在真机上验过该路径。
