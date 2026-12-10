---
类型: 实施方案
状态: 已实施
创建: 2026-12-10
更新: 2026-12-10
适用: 协作频道视图（侧栏入口 + 主区域留言、三档过滤、人类发帖、新建频道）
---

# 协作频道视图

把 `channel-watch` 的频道能力从「只有 AI 用工具操作、用户旁观」变成「用户能看、能发、能建」。
本文记录**定论**与**踩过的坑**，避免下次做同类界面重走一遍。

## 一、最终布局（定论）

```
侧栏（260px）                    主区域
┌──────────────────────┐  ┌───────────────────────────────┐
│ ✏ 新会话              │  │ ← 返回会话                     │
│ 🔍 搜索会话           │  │ #demo-channel          [已关闭]│
│ 🔔 协作频道        5  ＋│  │ 项目 · Percho · 5 条           │
│   [频道][已归档][全部] │  │                               │
│   🔔 composer-…  11/17│  │  👤 01a152c1  10-20 09:30     │
│     项目·Percho·10条  │  │     会话A 验收通过…            │
│   🔔 demo-channel 16:17│  │                               │
│     项目·Percho·5条   │  │            我  15:44:54       │
│   …（6 条后：显示更多）│  │            ┌─────────┐        │
│ 💬 日常聊天           │  │            │ 在?     │        │
├──────────────────────┤  │            └─────────┘        │
│ ⚙ 设置               │  │  ┌─────────────────────────┐  │
└──────────────────────┘  │  │ 发消息…              ↑  │  │
                          │  └─────────────────────────┘  │
                          └───────────────────────────────┘
```

- **两栏，不是三栏**：三档过滤与频道列表都在**侧栏内**（点「协作频道」展开），主区域只放留言。
  曾误做成「侧栏 | 目录栏 | 留言」三栏，用户明确纠正为两栏。
- **入口常驻**：频道为空也保留「协作频道」行。空数据显示不了入口 → 点不了进不去 → 不进入就不拉数据，
  会形成死锁（详见坑 2）。

## 二、架构决策

| 决策 | 结论 | 理由 |
|---|---|---|
| 存储 | **项目级文件** `<cwd>/.local/agent-work/channel/<topic>/MESSAGES.md` | fork 既有事实源；上游用全局 SQLite，搬过来要连带 `execution-handlers` + worker 线程，等于重做 |
| 视图数据 | backend 解析 MESSAGES.md → IPC（`channel:listAll` / `channel:messages`） | renderer 不重复实现解析；解析规则单点可测 |
| 跨项目 | 一次拉所有已知项目的频道，按项目分组返回 | 频道按项目隔离，但用户期望「一个地方看到全部」；cwd 列表 = `allSessions` 的 cwd ∪ `addedProjects` |
| 实时刷新 | **页面级 2s 轮询**，只在频道视图激活时跑 | watcher 的生命周期服务于「唤醒会话」，为 UI 刷新去动它风险不对等 |
| 人类发帖 | 写 MESSAGES.md，`sessionId: "human"`，**不调 `markSelfWrite`** | 自写抑制的语义是「防 AI 自己写触发自己」；人类发帖所有订阅方都该被唤醒（见坑 5） |
| 新建频道 | `channel:create` → 校验 → `mkdir -p` → 落空 MESSAGES.md | `listChannels` 以 MESSAGES.md 作为「这是频道」的判据，只有目录不算 |

## 三、复用清单（不要另造）

| 复用对象 | 来源 | 用途 |
|---|---|---|
| `ChannelBell.tsx` | 上游 `Jaxton07/percho` 原版 | 频道图标（铃铛），侧栏与列表项共用 |
| `ChannelAvatar.tsx` + `channel-avatars.ts` | 上游原版 | 消息头像，`[environment, sender]` FNV-1a 哈希→确定性 SVG，换会话/重启后同一张脸 |
| `visibleSessions` / `hasMoreSessions` | `lib/sidebar-visible-count.ts` | 「6 条 + 每次 16 条」分页，与项目分组**同一套纯函数**，不另写一份 |
| `Composer` 配方 | `components/composer/Composer.tsx` | 输入框：`rounded-[20px] border-[0.5px] border-border bg-surface shadow-soft` + `h-8 w-8 rounded-full bg-ink` 发送钮 |
| 回到底部按钮 | `components/chat/MessageList.tsx` | 浮层样式与「离底 > 1/3 才出现」的阈值 |

上游对应文件：`ChannelView.tsx`（头部）、`ChannelDirectory.tsx`（目录）、`ChannelMessageList.tsx`（留言布局）、`ChannelAvatar.tsx`、`ChannelBell.tsx`。

## 四、视觉与交互细节

- **消息**：会话发言带头像靠左；人类发言右对齐气泡（`rounded-2xl rounded-br-md bg-user-bubble px-4 py-2.5 text-ui-15 leading-[1.7] shadow-soft`），
  上方右对齐显示「我 + 时间」。间距 `mb-6`。
- **列表项**：`铃铛 + 话题 + 右侧活动时间`，副标题 `项目 · <项目> · N 条` 用 `pl-6` 对齐话题。
- **三档过滤**：`频道`（未关闭）/`已归档`/`全部`，`bg-hover p-0.5` 容器 + 选中 `bg-surface shadow-soft`。
  切换时「显示更多」计数归零。
- **分页**：跨项目**扁平化后**整体切 6 条（不是每个项目各 6 条）。
- **回到底部**：离底超过可视高度 1/3 才浮出；新留言只在「原本就在底部」时自动跟随，不打断向上翻历史。
- **新建频道**：导航行 hover 出 `+`；就地输入行（不弹窗），**输入框右侧有可见的「创建」按钮**（回车也能提交，
  但不能只有回车——实测时纯 Enter 方案既不易被发现、也不便自动化），`Esc` 取消、失败就地把错误显示在输入行下方；
  输入行下方显示「建到：<项目名>」（建在侧栏当前选中项目）。成功后自动刷新列表并选中新频道。
  名字校验沿用 `validateTopic`（字母数字与 `._-`，首字符须字母数字，因此不支持中文频道名）。
- **新建落点可选**：创建行里给项目选择（默认侧栏当前项目），落点不再是隐式的。**必须是表单内联展开**，
  不用 `Dropdown`：侧栏窄且滚动容器会裁剪，而 `Dropdown` 是向上展开（为 Composer 设计），放这里会盖住会话列表。
- **重命名**：右键 → 重命名，改目录名、留言原地保留。**已订阅旧名的会话不会自动跟随**（订阅是各会话扩展闭包里的状态，宿主改不了），成功后用 toast 明确提示「需要它们重新订阅」。目标名已存在时拒绝，绝不覆盖另一个频道。
- **订阅会话数**：副标题显示「N 个订阅会话」，由后端遍历 `loadedSessionIdsWithSubscriptions()` 按 topic 汇总。
  **0 订阅 = 留言不会触发任何回复**，因此主区域顶部给明确提示，并附「复制订阅指令」按钮
  （复制 `请订阅频道 <topic> 并查看它的新留言。`，用户贴到任意聊天即可让 AI 订阅）。
- **右键菜单**：频道行右键 → `复制路径` / `删除频道`（危险项、分隔线、二次确认）。
  菜单项走 `channelMenuItems` builder，**规格与 `projectMenuItems` / 会话菜单完全一致**：
  `ContextMenu` 内置 `h-[30px] gap-[10px] px-2 text-ui-13` + 左侧 13px 单色图标（`docs/ui.md` 明确「禁止裸文字列表」，漏图标会让菜单比会话菜单矮一截）。删除会移除整个频道目录；
  `deleteChannel` 先过 `validateTopic`，`../` 之类名字直接拒绝，删不到频道根以外。
  删掉的正是当前打开的频道时自动退回聊天，不停在已不存在的频道上。

## 五、踩过的坑（这轮 UI 反复改了 9 次）

1. **先看结构再动手**：靠截图猜「哪些元素在侧栏、哪些在主区域」，连错三轮。正确做法是**打开上游源码读 JSX 布局**，
   而不是从截图反推。上游组件在 `packages/desktop/src/renderer/src/components/channels/`。
2. **入口不能依赖数据**：`ChannelSection` 曾在无频道时 `return null`，而拉数据又依赖「进入频道视图」，
   形成「没数据显示不了入口 / 点不了入口进不去 / 不进视图不拉数据」的死循环。**空态也要保留入口**。
3. **`getState()` 在渲染期不会订阅**：`useChannelViewStore.getState().messages` 拿到的值不会触发重渲染，
   新留言不刷新。必须用选择器 `useChannelViewStore((s) => s.messages)`。
4. **界面显示 `channels.total` 字面量**：键在 i18n 里存在却显示键名，是 HMR 缓存了旧字典——**全量重载**即可，
   不是代码 bug。遇到这类先判断「是 key 缺失还是热更新残留」。
5. **人类发帖不要 `markSelfWrite`**：原计划照 `channel_post` 的做法抑制自写，实际会让所有订阅方都收不到唤醒，
   等于功能失效。两者的语义不同：工具调用要防自我唤醒，人类发言要唤醒所有人。
6. **样式 token 写错会静默失效**：写成 `text-danger`（项目里不存在，正确是 `text-err`）不会报错，只是颜色不生效。
   改样式前先确认 `globals.css` / `typography.css` 里有该 token。
7. **别画结构分隔线**：`docs/ui.md` 明确「非必要不画」。顶栏/输入框曾加 `border-b`/`border-t`，靠留白与容器自身的
   border+shadow 分层即可。
8. **脚本替换会静默失败**：用 `str.replace` 改代码时，若缩进/格式与预期不符，替换**不报错但不生效**。
   这轮 `onContextMenu` 就这样丢了一次——菜单状态与 JSX 都在，唯独没有触发点，用户点了右键毫无反应。
   改完必须 `grep` 确认目标字符串真的落地，不能只看 typecheck 过。
9. **别把 Composer 的 `Dropdown` 塞进侧栏**：它 `absolute bottom-full` 向上展开且宽 224px，
   在窄侧栏里会盖住会话列表。侧栏内的选择器用内联展开（不参与定位，天然不受裁剪影响）。
10. **切文件时容易连坐**：用脚本按字符串切片改造组件时，把相邻的 `ChannelMessages` 一起切掉、`activityTime` 变成未使用。
   改完立刻 `typecheck` 比事后排查更快。

## 六、端到端实测（2026-12-10）

夹具：`.local/tmp/channel-e2e/`（`setup.mjs` / `launch.cjs` / `mock-llm.mjs` / `verify.mjs`），隔离 HOME + 独立项目，
CDP 驱动真实 Electron。**11/11 通过**：

| 断言 | 结果 |
|---|---|
| 侧栏「协作频道」入口可点 | ✅ |
| 新建频道后出现在侧栏 | ✅ |
| 副标题显示「0 个订阅会话」 | ✅ |
| 无订阅提示可见 | ✅ |
| 「复制订阅指令」按钮可见 | ✅ |
| 留言出现在界面 | ✅ |
| 作者显示为「我」（human 气泡） | ✅ |
| `MESSAGES.md` 落盘 | ✅ |
| 落盘作者标记 `· human` | ✅ |
| 落盘正文匹配 | ✅ |
| 无 console error | ✅ |

**边界说明**：唤醒那半段（订阅 → 对端写 MESSAGES.md → 唤醒会话 → AI 回帖）由
`packages/backend/test/channel-watch-extension.test.ts:263` 覆盖，本次未在真机重造 mock 工具调用链路。
因此真机验证的是「界面 → IPC → 磁盘」，唤醒由单测保证。

## 七、回归保护

侧栏频道的**纯逻辑**抽到 `components/sidebar/channel-menu.tsx`，由 `channel-menu.test.tsx`（11 例）覆盖：

| 覆盖点 | 为什么值得锁 |
|---|---|
| `flattenChannels` 三档过滤、跨项目顺序、空分组不产条目 | 分页按整条序列计算，过滤错会让「显示更多」数目不对 |
| `projectNameOf` 兼容正反斜杠 | Windows 路径曾在这里踩过 |
| **菜单项每一项都带图标** | `ContextMenu` 的 `icon` 是可选属性，漏传能编译、能渲染，只是变成裸文字；`docs/ui.md` 明确禁止。这条正是被用户当场发现的问题 |
| 删除项 `danger` + `separatorBefore` | 危险操作必须视觉区隔 |
| 三个回调互不串线 | 防止以后调换顺序时接错动作 |

**群聊（多会话同频道）已由 `channel-watch-extension.test.ts` 锁住**：
① 两个会话订阅同一 topic，A 发帖只唤醒 B、A 不自唤醒（否则会无限互触发）；
② 多会话共用一个 `MESSAGES.md` 时，各自帖子带自己的作者标记（`· aaaaaaaa` / `· bbbbbbbb`）。

**未覆盖**：JSX 接线（如 `onContextMenu` 是否挂上）由端到端实测兜底——项目没有 DOM 测试运行器，
`@vitest-environment happy-dom` 虽已装但全仓无人使用，不宜为此单开一套环境。

## 八、未做 / 边界

- **远程环境（本机/SSH）**：上游目录栏有「本机」选择器，fork 无远程架构，不做。
- **归档后只读**：`closed` 目前只是标记与分组依据，不阻止继续发帖；上游语义未对齐，未实现。
- **订阅按 topic 名登记**：channel-watch 的订阅不含项目维度，两个项目下同名频道会共享订阅计数与唤醒。
  这是既有设计，本轮只如实展示，未改造。
- **channel-watch 唤醒机制未改动**：本轮只加「读/写/建」，没有触碰 watcher 生命周期、防乒乓思路与 `markSelfWrite` 的既有逻辑。
