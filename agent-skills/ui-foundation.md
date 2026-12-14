# UI Foundation 跨项目前端开发 Skill（L2 通用规范）

> 适用范围：所有基于 L2 `_template/ui-foundation/` 搭建的 React + Tailwind v4 新项目（Web / Electron / Tauri）。
> 源码模板位置：`积核/项目/_template/ui-foundation/`

## 1. 核心原则
1. **复用 Foundation 原语，禁止重复手写原生控件**：
   - 按钮用 `ActionButton` / `IconButton`（`variant="solid" | "default" | "plain"` + `tone="accent" | "neutral" | "danger"`，不要传不存在的 `primary` / `secondary`）。
   - 下拉框用 `SelectField`（自带 Portal 主题化浮层与无横线 `<optgroup>` 分组，禁止手写裸 `<select>`）。
   - 输入框用 `TextField`（禁止绑定 `title={...}` 触发超长原生 tooltip）；日期/时间用 `DateField` / `TimeSelect`（禁止 `type="date"`）。
   - 弹窗用 `ModalShell`（统一 `--z-modal` 层级、遮罩与 Esc 处理，禁止散写 `fixed inset-0 z-50`）。
   - 卡片与反馈用 `SurfaceCard` / `Badge` / `InlineNotice` / `EmptyState` / `ErrorState` / `ConfirmPanel`。
2. **主题与颜色全部走语义 Token（零裸色值）**：
   - 唯一主题源为 `src/shared/design-asset-registry.ts`（默认浅色 `porcelain-blue` 瓷青，另配 `yao-stone` / `song-smoke` / `deep-plum`）。
   - 组件内只使用 `var(--bg-primary)`、`var(--card-bg)`、`var(--text-primary)`、`var(--text-muted)`、`var(--border-color)`、`var(--border-subtle)`、`var(--accent)`、`var(--accent-fg)`、`var(--danger)` 等语义变量。
   - **禁止**不带颜色类的裸 `ring-1` / `ring-2`（Tailwind v4 默认 `currentColor` 会出现黑框）。
   - **禁止**廉价紫蓝渐变、刺眼霓虹阴影与堆叠多层边框。
3. **层级使用统一 z-index 阶梯**：
   - 只用 `--z-base` / `--z-sticky` / `--z-floating` / `--z-drawer` / `--z-popover` / `--z-modal` / `--z-overlay-select` / `--z-toast`，禁止手写魔法数字 `z-[9999]`。
4. **全局滚动条统一走隐形细条基线**：
   - 由 `src/styles/tokens.css`（`--sb-alpha` + `*::-webkit-scrollbar*`）与全局 `data-scrolling` 监听统一接管：静止透明，滚动或指针靠近容器右侧 14px 热区时柔和显现，停滚 750ms 后平滑淡出。
   - 主视口级滚动容器用 `.scrollbar-stable` 恒定占槽防左右跳动；嵌套滚动容器用 `.scrollbar-hover` 防滚轮穿透；**严禁**手写 `scrollbar-width: thin` 或 Tailwind `scrollbar-thin`（会导致 Chromium 121+ 忽略 `::-webkit-scrollbar` 圆角与隐形样式）。
5. **中文 UI 与英文代码分层**：
   - 产品 UI 文案以克制、直白的简体中文为主，不批量硬拼无意义英文副标，不堆叠重复小字与 AI 腔套话；
   - 组件名、Props、API、Token 与文件名保持英文。

## 2. 字号与信息层级规范（唯一字阶表）

所有页面与卡片禁止随意手写杂散字号（如 `17px` / `13.5px` / `15.5px` 混用），统一按以下 5 档语义字阶对应 `src/styles/tokens.css`：

| 层级 | Token / 字号 | 字重与颜色 | 适用对象 |
|------|--------------|------------|----------|
| 主标题 / 主角句 | `--type-title`（`15px`–`16px`） | `font-semibold` / `font-medium` · `--text-primary` | 场景主标题、弹窗标题、表达卡片英文主句 |
| 正文 / 说明 | `--type-body`（`14px`） | `font-normal` · `--text-secondary` | 推荐理由、情境描述、备选说法、输入框正文 |
| 导航 / 控件 | `--type-control`（`13px`） | `font-medium` · `--text-primary` / `--text-secondary` | 侧栏子场景、分段切换、按钮文字 |
| 分组头 / 上级归属 | `--type-caption`（`12px`） | `font-medium` · `--text-muted` | 区块外标题（如「下一步推荐」）、卡片内上级大类（如「寒暄与破冰」）、次级文字链接 |
| 元数据 / 计数 | `--type-meta`（`11px`） | `tabular-nums` · `--text-muted` | 侧栏进度计数（`1/3`）、表单字段小标签 |

> 约束：卡片内的「上级归属（12px）」必须严格小于「当前主标题（15–16px）」，且「正文理由（13–14px）」介于二者之间，形成清晰递减阶梯；禁止出现上级分类比正文更醒目或同级字号倒挂。

## 3. 新建页面四态自检清单
每个页面或弹窗交付前必须核对：
- [ ] **空态 / 加载态 / 错误态 / 正常态**四态完整（复用 `EmptyState` / `ErrorState`）；
- [ ] **浅色（`porcelain-blue`）与深色（`yao-stone`）**两套主题下对比度清晰、无白底黑字失真；
- [ ] **窄屏与长文本**无横向溢出、无孤立 2 字换行断尾；
- [ ] 通过 `tests/foundation-gate.test.ts` 防退化门禁。
