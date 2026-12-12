# UI 规范

新增或调整 renderer 界面时阅读。基调：**克制、简约、苹果风**。复用现有组件与语义 token，不为单个功能另造视觉体系。

## 视觉规则

- 浮层/卡片无边框：`rounded-xl bg-surface shadow-soft`，弹出层用 `shadow-pop`，以阴影分层。
- 状态只用一枚着色 glyph 表达；不使用大面积色底、徽章、左边条。info glyph 用 `ink-faint`。
- 文字层级：标题 13px/500 `ink-2`，正文 13px，元信息 11px `ink-faint`，详情 11.5px mono `ink-dim`；实际字号必须用下文 token。
- 操作用幽灵按钮：平时 `ink-faint`，hover 显 `bg-hover`，主操作文字加重；不用实心底色抢注意力。
- 行内选择器用胶囊 `rounded-full px-2.5 py-1`，形状仅在 hover/展开时显现。
- 颜色仅用 `styles/globals.css` 的语义 token 和 severity 变量，深浅主题各有定义，不写死具体色值。
- 非必要不画结构分隔线。滚动边界使用 `.edge-fade` + `lib/use-edge-fade.ts`，只在该方向还有内容时淡出；聊天下沿贴输入框，不淡。
- 必须画线时用 `.fade-rule` / `.fade-rule-v`，中段实、两头充分淡出，不用突兀的 1px 实线。

## 字号只有一套入口

组件使用 `styles/typography.css` 的 `text-ui-*`，禁止 `text-[13px]`、`text-xs/sm/lg` 和行内固定 px 字号。

- 可用 token：`text-ui-10/105/11/115/12/125/13/135/14/15/16/18/19`。
- 档位与夹紧规则在 shared `typography.ts`；DOM 变量接线在 renderer `lib/typography.ts`。
- `globals.css` 必须先 import Tailwind，再 import `typography.css`，否则 preflight 会压掉按钮、输入框等字号。
- Monaco 是 JS 度量例外，复用 `monacoFontSizeFor` / `monacoLineHeightFor`。当前 Markdown 库只在创建编辑器时应用字号，换档需要重建代码块，不要误以为 CSS 变量会自动更新它。
- 修改后运行现有 typography 守护测试；专项验收查 `scripts/check-font-size.mjs` 文件头。

## 浮层与交互

- fixed 浮层通过 `createPortal(..., document.body)` 挂载。`.edge-fade` 的 mask 会裁剪整个绘制子树，子元素 rect 正确也可能只绘制出一部分。
- 优先复用 `components/ui/` 的 Tooltip、ContextMenu、ConfirmDialog、Switch 等；新增提示不用原生 title。右缘 Tooltip 用 `align="end"`，避免撑出横向滚动。
- 弹层尺寸和方向按可用视口夹紧。越界元素的 autoFocus 可能带动根容器程序性横滚；只看截图不够，需验证真实命中与溢出。
- 不手动删除 React 管理的 DOM；退场动画、卸载与焦点接管必须协调。
- 拖动结束不只监听 pointerup，也要覆盖 pointercancel / lostpointercapture 等取消路径，避免窗口外松手后永久停在拖动态。
- 动画遵守 `prefers-reduced-motion`。避免通过逐帧改变布局宽度让聊天内容连续重排；优先固定尺寸 + transform。
- 文案用 `useT()`，同时维护 `i18n/zh.ts` 与 `en.ts`；第三方原名不强行翻译。

## 右侧栏（CHANGES-01 / SHELL-01）

- **一个外壳，三个 tab**：变更 / Git 透镜 / 产物共用 `components/panel/PanelShell.tsx` 与 `RightPanel.tsx` 的唯一入口。宽度拖拽、宽度记忆、Esc 关闭只在外壳实现一次；内部子组件不再各自写 aside。
- **顶栏只有一个开关**：不动 tab，只开关当前面板；`Ctrl+Shift+G`（Git 透镜）与 `Ctrl+Shift+A`（产物）保留，直达对应 tab。
- **与主区域并列，不是浮层**：面板是那一行 flex 容器的子项，开合时聊天列让位，内容不被遮挡。宽度记忆共用一份（`percho_right_panel_width`，旧的分面板 key 只做一次兜底迁移）。
- **宽度必须瞬变，禁止给宽度做过渡**：宽度动画会让 MessageList 逐帧重排（它有 ResizeObserver 贴底跟随），长会话直接抖。要动效只能做面板内部内容的滑入淡入。
- **窄窗自动收窄**：`width: clamp(360px, var(--rp-width), 42vw)`——窗口变窄先压侧栏，到 360px 封顶不再退让，继续窄就是聊天列自己变窄。拖拽的 JS 上限同走 42vw，避免拖到没反应。
- 收起态宽度 0 + 整块 `inert`（焦点不会落到屏幕外的 tab 上）；只渲染当前 tab，**关闭即卸载**（宽度瞬变，没有退场动画要等），收起后不会留面板在后台拉数据。
- 产物面板最大化固定为 `min(60vw, 1200px)`：再宽就把聊天列压没了。
- tab 条只放「切哪个面板」和关闭。每个面板自带工具栏行（汇总 / 分段控件 / 刷新），不放回 tab 条——否则面板自己的数据得往上提，外壳会变成状态机。
- 两个视图在同一个变更面板内切换，不拆成两个入口：**工作区**（默认，git 工作区对 HEAD 的真实改动，含 bash / 手改 / 子代理改动）与**按轮**（本会话 edit/write 流水，chip 跳转落在这里）。只拉当前可见视图的数据；视图与范围放 ui store，切 tab / 关再开不丢用户选择。
- 工作区视图的单文件 patch 在展开卡片时才取（一次 git 调用），不在开面板时为每个文件起进程；刷新代次变化时已展开的卡片必须跟着重取，不得留着上一版差异。
- 未跟踪文件由后端走 `git diff --no-index /dev/null <path>` 生成「新文件」伪 patch（有差异时 exit=1 是正常语义）。聚合视图不含未跟踪文件（git 语义），头部用幽灵说明行标出「其中 N 个新建文件，行数在展开时统计」，不假装统计完整。
- 空态必须如实：工作区视图说「工作区没有未提交的改动」，按轮视图说「本会话没有 edit/write 编辑记录」；非 git 目录提示切到按轮，不报错、不编数据。
- 截断必须可见：单文件 patch 超 `MAX_PATCH_CHARS`（120k 字符）、每类超过 1000 条时都要在界面里明确提示，不静默丢内容。
- 分组顺序：冲突 → 未暂存 → 已暂存 → 未跟踪；同一路径只出现一次（单文件 diff 口径是 HEAD 对工作区，部分暂存的文件分两组会把同一份 patch 渲染两遍）。
- 刷新时机：打开 / 一轮跑完（`agentActive` true→false）/ 窗口 focus / 手动刷新按钮。不做文件系统监听（跨平台差异大、大仓库噪声高）。

## 产物面板（ARTIFACTS-01）

- **内容以磁盘为准，transcript 重建只作回落**：`readWorkspaceFile({ cwd, path })`（主进程只读，路径限在 cwd 内、2MB 上限、二进制判定）。transcript 重建在历史窗口外会得到空串，不能当真实内容用。
- 二进制文件内容置空 + `binary` 标记，预览关闭；截断时在工具栏下方明说「仅显示前 2 MB（原文件 X MB）」。不允许静默截成空白。
- 读不到（已删除 / 越界 / 目录）才回落 transcript 内容，且不得编造。

## Git 透镜配色

- 文件状态色全部走语义 token：`M` → `--color-warn`、`A` → `--color-ok`、`D` → `--color-err`、`U` → `--color-accent`；指标数字用 `--color-accent`。
- 因此蓝色旧配色（`#3b82f6` / `#38bdf8`）统一换成 `--color-accent`（紫），**这是有意的视觉统一**，不是回退。
- 内部文案（概览 / 历史 / 改动 / 分支 / 追溯等）仍是硬编码中文，未纳入 i18n：历史欠账，已登记。

## Composer 附件托盘配方

- 图片与文件/目录/会话统一放在正文上方的 `flex flex-wrap` 托盘，图片在前、文件在后；选中引用 `quotes` 独立一行且不计入折叠阈值。
- 芯片统一 `rounded-lg bg-hover h-5.5 px-2 text-ui-12 text-ink-2`；图片用 `size-4 rounded object-cover` 的真实 data URL 缩略图，类型尾缀用 `font-mono text-ui-105 text-ink-faint`，不新增色值或任意像素尺寸。
- 合计超过 5 枚时默认展示前 5 枚并用真实按钮展开/收起（`aria-expanded`）；草稿切换或总数回落至 5 枚以内时重置。折叠只裁剪渲染，不裁剪草稿或发送数据。
- 折叠态必须单行：按容器实宽算出这一行能放几枚（`+N 项` 钮的宽度也计入），全部放得下就直接平铺；宽度靠不可见的 `inert` 测量行拿真实芯片宽度，不复用阈值硬编码。
- 删除按钮不占流：绝对定位成渐变遮罩压在尾缀上（`w-5`，`bg-gradient-to-l from-hover`），常态 `opacity-0` + 不接收指针，hover / focus 时浮现并把尾缀淡出（原位替换）。Tooltip 复用 `components/ui/Tooltip`，仅暴露语义文件名/会话标题，不展示原始机器路径。
- 托盘有芯片时在托盘与正文之间画一条 `.fade-rule`（`mx-3.5`），无芯片不画。
- 正文 `<textarea>` 只在有 slash 命令胶囊时与其 flex 同行，否则保持 `w-full`。
- 发送操作按状态收敛：空闲草稿仅显示 `32×32 bg-ink` 发送钮；忙碌无草稿仅显示 `32×32 bg-ink` 停止钮；忙碌有草稿时用 `h-8 rounded-full bg-hover` 包住 `24×28` 模式触发钮与 `32×32 bg-ink` queue 发送钮，外侧停止钮降为 `bg-hover` 次级态。菜单只含一次性 steer / interrupt，不提供 queue 默认项；发送与停止始终是独立真实 button，复用 `Tooltip`，模式菜单用 Portal + `placeMenu` 视口定位，键盘支持 Esc / 上下/Home/End / Tab 关闭与焦点归还。

## 队列取回编辑

- 托管队列“取回编辑”按冻结原项 → 完整回填 → 后端确认取消排队执行；成功后原项消失，仅留下普通草稿，不保留恢复关联。修改、清空和再次发送均按普通草稿处理，新发送不携带原消息版本。
- 输入框已有任何内容（含纯空格、图片、附件、引用和命令胶囊）时拦截新取回；等待期间再次检查草稿，不能覆盖新输入或删除尚未回填的原项。
- “放弃”统一称为“取消排队”：后端确认后才移除原项，保留输入框内容；失败保留并提示。
- `recovering` 仅用于取回未完成或旧版本残留，显示“取回未完成”，提供取回重试与取消排队；出队未确认的 recovery 标记仅作保护，禁止提交旧实体。
- 旧标记或取消响应丢失时，取回入口可补完出队；若队列条已消失，发送入口也可核对出队，成功提示确认草稿后再次发送，本次核对不提交消息。
- 取回按会话互斥，保护跨实例和切会话场景；发送 ACK 不清新编辑或带出队保护标记的草稿。

## 已发送气泡的 @ 引用芯片

- 发送时附件会拼回 `@<path>` 文本；气泡渲染用 `chat/message-attachments.ts` 切成 text / reference 片段，reference 走 `chat/MessageAttachmentChip.tsx`，不显示机器路径。
- 只切真路径：会话转录按 `…/percho-transcripts/….md`（文件名可含空格与 `·`）匹配到 `.md` 收尾；普通路径必须带路径分隔符。`@昵称`、邮箱、普通词不切。
- 芯片与托盘同款柔灰：`rounded-md bg-hover h-5.5 px-1.5 text-ui-12`，前置 `@` + 单色 glyph + 语义名 + `font-mono text-ui-105` 类型尾缀（会话为「会话」微标）。
- **左键单击即执行主操作**：会话芯片 → 打开所在会话（必走前端 `useProjectsStore.openSession`，只调后端 IPC 不会切界面）；文件/目录芯片 → 系统默认应用打开。
- 会话转录新文件名保留完整会话 ID，导航按完整 ID 精确匹配，芯片与自动标题仍只展示语义名；无名转录支持完整 UUID 文件名。旧八位前缀引用仅在唯一匹配时跳转，多义时提示从侧栏重新拖入，不按标题猜测或选择第一条。
- hover / focus 才浮出**精简**操作卡：`createPortal` + `placeMenu` 夹进视口（避开 `.edge-fade` 的 mask 裁切）。不重复标题/副标题、不画 `.fade-rule`；只在名字被截断时补一行完整名。
- 菜单项规格对齐 `components/ui/ContextMenu.tsx`：`h-[30px] gap-[10px] rounded-[7px] px-2 text-ui-13` + 左侧 13px 单色图标，禁止裸文字列表。
- 会话芯片只留三项：打开所在会话（`SessionChatIcon`）/ 查看转录文件（`FileTextIcon`）/ 复制路径（`CopyIcon`）——会话不是本地文件，不给「在访达中显示」（只会指向 Temp 目录）。
- 原文不变：复制与撤回仍用 `message.text`，芯片只是展示层转译。

## Lexical 编辑器与句中引用胶囊

- 输入区统一使用单一 Lexical 宿主 `ComposerEditor`（`composer-editor.css`），不维护双编辑器；正文沿用 `text-ui-14` 与 `color: var(--color-ink)`。
- 句中引用胶囊（`ReferenceNode` / `chat/ReferenceText.tsx`）统一使用 `font-size: var(--text-ui-12)` 与圆角胶囊样式：
  - 文件/目录引用：`color: var(--color-ink-2)` + `background: var(--color-hover)`；
  - 技能引用：`color: var(--color-skill-reference-ink)` + `background: var(--color-skill-reference-bg)`（深浅主题均在 `globals.css` 定义）。
- 含结构化 `document` 的用户消息沿用 `UserMessageText` 折叠阈值与「显示更多」交互；旧历史无 `perchoInput` 时保持纯文本与 `@` 芯片展示，不把普通 `@path` 伪造为结构化引用。

## 侧栏栅格（左栏对齐的唯一口径）

- 一列到底：容器 `px-2`（8）+ 行 `px-1.5`（6）= 行左缘 14；前置图标统一放进 **16×16 槽**（`grid size-4 place-items-center`）；图标槽与文字 `gap-2`（8）→ **文字左缘恒为 38**。
- 适用范围：新会话入口、搜索框、协作频道、日常聊天/项目行、会话行。区块标题（「项目」）无图标，左缘对齐 14。
- 不得再引入第四套内边距：此前头部（`px-2.5`+`px-2` → 18/43）、频道行（`px-2` → 16/40）、项目行（`px-1.5` → 14/38）三套并存，越往下越左偏 2–4px，看上去就是「有点不齐」。

## 会话悬停卡（SESSION-HOVER-01）

- 浮层无边框、无关闭 `×`：`rounded-xl bg-surface p-3.5 shadow-pop`，整卡不挂固定滚动条；Esc / 移开仍由 Provider 关闭，卡片内只留复制幽灵钮（`Tooltip` + `align="end"`，不用原生 `title`）。
- 标题完整不截断（`text-ui-13 font-medium leading-[1.48]`）；下一行单行元信息 `text-ui-11 font-mono text-ink-faint`：状态 glyph + 文案 · 模型尾段。模型只显示 `modelId`。
- **目录不进会话卡**：路径已由项目悬停卡展示，这里再列一遍只是重复噪声（同名项目靠标题与首问区分）。
- 首问是 `rounded-lg bg-hover` 胶囊（原型 chip-bg = `#f4f4f5`，项目没有 `surface-2` token，不要用 `bg-surface-2`）：左侧 11px 固定标签，右侧 `text-ui-115 text-ink-dim` 单行截断；与已保存标题相同或 `empty` 时不重复渲染。
- 关系区默认收起：`.fade-rule` → 全量角色胶囊（`size-1.5` glyph + `Agent ×N`，胶囊同用 `bg-hover`）→ 右侧「全部 N ▾」→ 最新 1 条直达行。角色计数由后端在分页 slice 之前对全量有效子会话聚合，前端不重算 `hidden` / `total`。
- 点「全部 N」原地展开：`grid-cols-[64px_1fr_14px]` 的 24px 单行三列（状态 / Agent / 摘要截断 / ↗），滚动区 `max-h-36 overflow-y-auto` + `.edge-fade` + `useEdgeFade`；「显示更多 (N)」继续分页，「收起」回默认态，文案与 `aria-expanded` 同步。
- 底部时间栏 `text-ui-11 font-mono text-ink-faint`：左创建、右最后活动；无有效时间不渲染该行、不伪造。
- 承接定稿原型的固定尺寸只有 `leading-[1.48]`、`grid-cols-[64px_1fr_14px]` 与列表行 7px 状态点（`size-1.75`），元信息行状态点是 6px 空心环（`size-1.5 border-[1.25px] border-border-strong`）；未新增色值或字号档。
- 实机像素验收：`node scripts/verify-session-hover-pixels.mjs`（真实 Electron + 构建 CSS，与定稿原型并排截图 + 计算样式对比，产物在 `.local/design/session-hover/verify/`）。

## 项目悬停卡与编辑项目（PROJECT-HOVER-01）

- **悬停项目行 300ms 出卡**，移开 200ms 收，指针/焦点进卡取消关闭计时；触屏 `pointerType` 不弹（那里没有 hover 语义）。位置与会话卡共用 `positionSessionHoverCard`（右侧优先、贴边左翻；第四参 `maxWidth` 传本卡宽度），视觉同用无边框 `rounded-xl bg-surface shadow-pop`，**宽度 380**（要放得下完整窗口路径；路径行 11px UI 字体，不用 mono —— 等宽下长项目名仍会被截）。
- 卡片顺序对齐 Codex：名称（`text-ui-15 font-medium`，完整不截断）+ **右上角常显置顶按钮**（`PinIcon` 13px，`aria-pressed`，未置顶 `ink-faint`、已置顶 `ink-2`；点一下置顶/取消置顶并关卡——置顶会重排顺序，留着会失锚）→ 统计行 `text-ui-12 text-ink-faint`：前置 12px 空心圆 glyph + 「N 次聊天 · N 个等待中 · N 个活跃聊天」→ `.fade-rule` → 目录行（`FolderIcon` + **完整窗口路径** mono，不折叠成 `~`）→ `.fade-rule` → 「编辑项目」入口（`GearIcon` 13px + `text-ui-13`）。
- **统计只数真实运行态**：等待中 = 有权限/对话待应答，活跃 = 工作中；审批优先、同一会话不重复计两个数。未加载的历史会话没有状态可推断，只进「N 次聊天」总数。
- **目录只在项目卡出现**：会话悬停卡不重复 cwd；项目卡给的是原样完整路径（该卡是全局唯一展示目录的地方）。
- 项目行 «⋯» 同步提供「编辑项目」（`PencilIcon`，键盘可达，不靠 hover）；菜单顺序：置顶 / 编辑项目 / 在文件资源管理器打开 / 移除项目。
- **编辑弹窗**（`EditProjectDialog`）`w-[392px] rounded-2xl bg-surface shadow-dialog`：项目名输入（`bg-hover` 填充、打开即聚焦全选、Enter 保存）+ 只读「源文件夹」（当前唯一 cwd；**不提供添加文件夹**——项目模型是一项目一目录，假入口比缺入口更糟）+ 左侧「移除本地项目」（`bg-err/10 text-err`，实际确认仍走既有 `ConfirmDialog`）+ 取消 / 保存。
- **改名只改显示名**：写 `pi-desktop.projectNames`（cwd → 名称）这一层显示偏好，磁盘目录、会话 cwd、草稿、工作区全不动；清空输入 = 清覆盖、回到目录末级名。左栏项目行、顶栏项目选择器、移除确认文案共用同一份派生名。

## 消息与图片的特殊边界

- UI 历史来自完整分支，而非压缩后的模型上下文，见 [架构](architecture.md)。
- 历史图片使用 `components/chat/history-image/` 资源层；分页回放只传图片引用。稳定外盒和加载区门控沿用现有服务，缩略图进入加载区才读取，预览只读取当前原图。旧宿主和实时图片仍可走内联路径。
- 消息区仅挂载可视窗口及缓冲区；保留正在使用的原生选区，历史前插按稳定行键维持阅读位置。工具明细只在展开时挂载，工具调用卡不再是插件槽位。
- 消息导航（minimap）在聊天正文左侧有足够空带且至少 4 轮时显示；高亮当前视口轮次，点击或 Alt+↑/↓ 跳转，遇到未加载历史才取页。悬停卡使用 `bg-surface shadow-pop`、无边框，字号用 `text-ui-*`。
- markstream/Monaco/Mermaid 的接入限制先查 `Markdown.tsx`、`MermaidBlock.tsx` 与现有测试；不要复制库内部实现。
- Monaco 只读代码块仍可能启动语言服务。`monaco-contribs.ts` 必须为 JSON、CSS/SCSS/LESS、HTML/Handlebars/Razor 与 JS/TS 分配对应语言 Worker，不能用 editor Worker 代替已注册的语言服务；Worker 使用 Vite `?worker` 导入。

## 会话头像（胶囊 / 轨道 / 悬浮列表共用一份）

- **一份渲染三处共用**：顶栏胶囊、左侧轨道展开态、悬浮会话列表都用 `SessionAvatar`，不各写一套。
- **字形 = 空间归属**：只读子代理 → `SubagentIcon`（fork 特有，上游已去掉）；日常 → 咖啡；其余 → 项目目录首字母。
- **颜色 = 运行状态**（`sessionAvatarTone`）：审批琥珀 → 只读 accent → 当前/日常墨色 → 其余浅灰。
- **工作中不再用底色方块**：换成 `thinking-orbs` 的 `shaping` 粒子（与聊天区状态行同一套几何），槽位 16/18px 按 20px 预设绘制后缩放；
  字母与粒子占同宽，标题起点不随状态跳动。
- **绿色完成点**：仅非只读且 `done`，描边色跟随所在浮层底色（`dotRing`）。

## 聊天内图表（ECharts）

- **只画成功结束的 `show_chart`**：`state === "done"` 且有 `chart` 才渲染卡片；running 态不画（避免参数不全时闪）；
  done 但无规格 → 显示「图表暂时无法显示」。卡片在**折叠之外**，不能因为详情折叠就看不到图。
- **数据来自白名单校验**：`shared/chart.ts` 只认四种图与受限字段（模型输出属不可信输入，不接受原生 ECharts option）。
- **echarts 懒加载**：`chart-loader.ts` 动态 import，首屏不带；渲染失败退化为错误位而不是白屏。
- **失败要清旧图**：同一 toolCallId 后续失败/规格非法时必须**移除**之前的成功图表（reducer `withChartPatch`）。
- **三处投影齐备**：`tool_execution_end`（正常路径）、`message_start(toolResult)`（事件丢失兜底）、`turn_end`（终态补齐）。
- **不下发到 LAN 观察端**：`lan/sanitize.ts` 剥掉 `chart` 字段（体积大且对端无渲染能力）。
- 未采用上游的「活动状态行」（`activity-status` 层）：fork 没有那套 `message.activity.*`，图表状态复用现有工具状态文案。

## 联网搜索（设置 → 联网搜索）

- **工具按凭据注册**：只在 `~/.pi/agent/web-search.json` 或环境变量 `TAVILY_API_KEY` 存在时注册 `websearch`；
  没有就**不注册**，不把永远失败的工具塞给模型。
- **只支持 Tavily**：`provider` 不是 `tavily` 一律按未配置处理（别拿别家 key 去打 Tavily）。
- **设置页只回打码前缀**（`tvly-xxxx…`），明文只在输入框出现一次；清除时删字段而非写空串（这样能回落环境变量）。
- **改动对新会话生效**：工具在会话创建时装配，已打开的会话不会凭空多出该工具，页面必须写明这一点。
- 与 `webfetch` 分工：`websearch` 解决「不知道去哪找」，`webfetch` 抓已知 URL 的正文；搜索结果末尾要提示用 webfetch 取正文。

## 会话归档

- **归档是视图状态，不是删除**：只影响侧栏归组与默认可见性；会话仍可打开、可搜索、可取消归档。
- **存储**：`<agentDir>/archived-sessions.json`（`SessionArchiveStore`），不写进会话 JSONL——归档与 SDK 的会话内容无关，
  写进 JSONL 会让 `messageCount` 等投影多一层解释成本。
- **侧栏**：归档会话从项目分组里**摘出**，单独一个默认折叠的「已归档 N」分区（与项目分组同一套 6 + 16×n 分页与右键菜单）。
  项目下所有会话都归档后，项目分组仍保留（只是没有会话），避免「项目凭空消失」。
- **入口**：会话右键菜单「归档会话 / 取消归档」（`ArchiveIcon`，13px，与会话菜单其余项同规格）。
- **管理页在设置里**（`设置 → 已归档`，`ArchivedChatsPanel`）：搜索（复用 `lib/session-search` 的分档匹配）、逐条**恢复**、逐条**删除**（复用删除确认框）。
  与侧栏分区分工：侧栏是快速入口（看一眼/点开/右键取消归档），设置页是集中管理；管理页**不打开会话**，避免误点把大量归档会话加载进内存。
- **已知边界**：归档状态不随会话文件迁移（换目录/换机器会丢）；会话删除后可能留下僵尸 id，读取时忽略、不主动清理。

## 会话搜索对话框

- **入口**：`Ctrl/⌘+K` 全局切换；与侧栏内联搜索互补——侧栏在分组内逐项过滤，对话框做**跨项目全局检索 + 相关度排序**。
- **匹配分档**：标题前缀（0）> 标题包含（1）> 项目路径/会话 id 包含（2）；同档按 `modifiedAt` 倒序（刚聊过的在前）。
- **已移除项目不参与搜索**：与「项目移除只保留隐藏语义」一致（`hiddenProjects` 透传）。
- **键盘**：↑↓ 循环移动（`moveSelection`，结果变化后自动夹紧索引并 `scrollIntoView`）、Enter 打开、Esc 关闭；打开时自动聚焦输入框。
- **空态分两种**：未输入 → 提示用法；已输入但无结果 → 「没有匹配的会话」。不要合并成一句，否则用户分不清「没搜到」还是「没开始搜」。
- 纯逻辑在 `lib/session-search.ts`（有单测），组件只负责取数与渲染。

## 系统托盘

- **关窗只收起，不退出**：托盘创建成功后 `setCloseToTray(true)`，主窗口 close 拦截为 `hide()`（全平台一致）。
- **托盘没建起来就不拦截**：图标缺失等情况 `createAppTray` 返回 null，保持原「关窗即退」——否则用户会被困在没有托盘的隐藏窗口里。
- **真正退出只有两条路**：托盘菜单「退出」与 ⌘Q，都必须走既有退出确认（有未发送消息时拦一次），`before-quit` 先 `markQuitting()` 再销毁托盘。
- 托盘图标：开发态 `packages/desktop/build/icon.png`；打包后由 `electron-builder.yml` 的 extraResources 放到 `resources/desktop-icons/icon.png`。
- 文案在 `shared/desktop-tray.ts`（main 进程没有 renderer i18n），按系统 locale 取中/英。

## 项目移除语义

- **移除项目只做导航隐藏**：从侧栏、项目选择列表与会话搜索里消失；**不删会话、不删草稿、不动工作区**。
  删会话会让「清理侧栏」变成静默丢历史，这是硬约束。
- 项目是由会话 `cwd` 派生的，因此隐藏必须靠独立的 `hiddenProjects` 列表（`stores/projects.ts`），
  否则会话还在 → 项目立刻重新出现。
- **重新添加同一目录即恢复显示**，不额外增加信任门槛，也不解冻暂停。
- 确认文案必须说清「会话保留、可重新添加恢复」，不得描述删除会话数量。
- **项目行 «⋯» 提供「在文件管理器打开」**（走 `app:openPath`，按平台取词复用 `revealCopy`：访达 / 资源管理器 / 通用文件夹）。
  菜单项必须带 13px 图标；只有拿到 `cwd` 时才渲染该项，避免出现空文案项。

## 协作频道视图

- **两栏结构**：三档过滤（`频道`/`已归档`/`全部`）与频道列表都在**侧栏内**（点「协作频道」展开），主区域只放选中频道的留言与输入框。不做「侧栏 | 目录 | 留言」三栏。
- **入口常驻**：频道为空也保留「协作频道」行——入口若依赖数据，会与「进入视图才拉数据」形成死锁。
- **空态与占位不省略**：未选频道时主区域显示「从左侧选择一个频道查看留言」，不用空白代替。
- **图标与头像取上游原版**：铃铛 `ChannelBell`、头像 `ChannelAvatar` + `channel-avatars`，不自行画一套。
- **列表项**：`铃铛 + 话题 + 右侧活动时间`，副标题 `项目 · <项目> · N 条` 用 `pl-6` 对齐话题；超过 6 条走与项目分组**同一套** `visibleSessions` / `hasMoreSessions` 分页（6 + 16 × 点击次数）。
- **消息**：会话发言带头像靠左；人类发言右对齐气泡（`bg-user-bubble` + `rounded-br-md`），上方右对齐「我 + 时间」。间距 `mb-6`。
- **输入框复用 Composer 配方**：`rounded-[20px] border-[0.5px] border-border bg-surface shadow-soft` + `h-8 w-8 rounded-full bg-ink` 发送钮，不另造普通 textarea + 彩色按钮。
- **回到底部**：复用 `MessageList` 的浮层与阈值（离底 > 可视高度 1/3 才出现）；新留言仅在原本贴底时自动跟随。

完整决策、复用清单与踩坑记录见 [协作频道视图方案](PLAN-channels-view.md)。

## MCP 与 Code Mode

- MCP 设置按运行实例展示连接状态与工具库存；状态用轻量 glyph，不以工具数量反推连接是否成功。实例选择器在存在多个会话时显式显示，重连/登录作用于选中实例。
- 配置保存只改配置文件，并提示需要重启后生效；单台重连不要求重启，不能把两种操作混为“刷新全部”。
- Exposure 编辑仅提供 `deferred` / `codemode` / `direct` / `hidden` 四档；无法识别的旧值需保留并显示诊断，不能静默回落后覆盖。
- Code Mode 启用和独占模式是两项独立开关，沿用 GeneralPanel 现有 `Switch`、`text-ui-*` 与语义 token。工具卡对 `tool_search` 查询和 `codemode` 脚本只展示受限的首行摘要，避免把完整脚本/参数展开成默认视觉噪声。

- **用户选择的UI设计先看原型、再由生产代码语义化落地**：浮层优先无边框阴影层级，颜色只用 globals.css 的语义 token，字号只用 `text-ui-*`。实机布局与深浅主题需按对应组件验收。

实机调试与验收方法见 [UI 调试](ui-debugging.md)。
