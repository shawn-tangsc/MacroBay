/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 旁路页的两件外观要求（用户 2026-12-04）：跟着观潮的主题走、把它的品牌换成观潮。
 *
 * 主题（选 B：跟随标准信号，不注入）
 *  - 它自己有正式配置项：`dsh-client-ui-theme` 的 `ui-theme.preference = light | dark | system`，
 *    **默认 `system`**（`DEFAULT_PREFERENCE`），也就是跟随 `prefers-color-scheme`。
 *  - 所以只要让这一层的 `prefers-color-scheme` 与观潮一致就行：主进程把 `nativeTheme.themeSource`
 *    同步成观潮的 `themeMode`（观潮的设置项：`appSettings.themeMode`，`system` 时跟随系统）。
 *  - 好处：不碰它的界面，也不怕它升级；用户在观潮切深浅色，`nativeTheme` 一变，
 *    它那边的 media query 自然重算——**实时，不需要重载**。
 *  - 前提：用户没在它自己的设置里把 preference 改成 light/dark（那是他的选择，我们不强改）。
 *
 * 品牌（选 C：CSS 注入，最后手段）
 *  - 它那行品牌是 CSS Modules 的 DOM（`brandIdentity` / `brandMark` / `brandName`），
 *    profile、cordis.patch.yml、启动参数里都**没有**换名字/换 logo 的开关（已逐个查过）。
 *  - 所以只能盖掉。**这是覆盖它自己的界面**：它一升级，类名结构变了就会失效，
 *    失效时的表现是——**品牌字样又变回它自己的 wordmark**，其它功能不受影响。
 *  - 找不到元素时什么都不发生（选择器不命中即无副作用），不会把页面弄坏。
 *
 * 两处要盖的地方（2026-12-04 从它的构建产物里核出来的真实结构，不是猜的）
 *  - 左上角品牌块：`button.brand > span.brandIdentity > (span.brandMark, span.brandName)`
 *    ——`brandIdentity` 自带 `aria-hidden`，所以补进去的字不会进读屏；
 *    它在 macOS 上是 `<span>`（拖窗区），其余平台是「新会话」按钮，本来就是真控件，我们不改它的可点性。
 *  - 空态欢迎块：`div.headline > (span.fishHitbox > svg.fish, span.titleGroup > (span, span.previewBadge))`
 *    ——`titleGroup` 的首个 `<span>` **没有类名**，所以只能按位置藏、再把字补在 `titleGroup::before` 上
 *    （继承 `.headline` 的 26px，不另写字号）。这一块只在**还没开会话**时出现，有会话就消失。
 *  - 侧栏收起时它给自己挂 `data-sidebar-collapsed="true"`（`AppFrame` 的根），用它判窄档，
 *    **不用它那串带哈希的类名**——哈希会随它重新打包而变，这个属性不会。
 *  - 两个 class 名（`fishHitbox` / `titleGroup` / `previewBadge`）在它整包 590 个包里只出现在
 *    这一个模块，所以不会波及会话列表行；但换成宽泛选择器就会，别那么写。
 */

import { BRAND_MARK_DATA_URL } from './brandMark.ts'

export type BypassEmbedThemeMode = 'light' | 'dark' | 'system'

/**
 * 品牌名：左上角品牌块与空态欢迎块**共用这一处**。
 *
 * 两处写的是同一个名字，改一处两处一起变；各写一遍迟早会不一致，而那种不一致没人会报错。
 */
export const BYPASS_EMBED_BRAND_NAME = '观潮'

/**
 * 波形标记的两条声明（尺寸由调用处给）。
 *
 * 用 `mask` + `currentColor` 而不是 `background-image`：`mark.svg` 里的描边是写死的金色，
 * 直接当背景放进深/浅两套主题里会有一边不对；遮罩只取形状，颜色跟着那一行的文字走。
 * `-webkit-` 前缀留着是因为同一个 Chromium 上两套写法的兼容面不一样，多一行不花钱。
 */
function brandMarkMask(size: number): string {
  return `-webkit-mask: url("${BRAND_MARK_DATA_URL}") center / contain no-repeat;
  mask: url("${BRAND_MARK_DATA_URL}") center / contain no-repeat;
  background-color: currentColor;
  flex: none;
  width: ${size}px;
  height: ${size}px;`
}

/** 观潮的 `themeMode` → `nativeTheme.themeSource`。三个值一一对应，`system` 原样传。 */
export function nativeThemeSourceFor(mode: BypassEmbedThemeMode): BypassEmbedThemeMode {
  return mode === 'light' || mode === 'dark' ? mode : 'system'
}

/**
 * 品牌覆盖：把左上角品牌块与空态欢迎块换成观潮。
 *
 * 只做两件事：藏掉它那两处自己的标识与文字，补上我们的标记与名字。
 * 颜色走 `currentColor`、字号沿用它们各自那一行的版式基准，避免在别人的页面上再引一套 token。
 * 两处都用 `::before`/`::after`，**不往它的 DOM 里插节点**：它重渲染时不会把我们的字卷走。
 */
export const BYPASS_EMBED_BRAND_CSS = `
/* 旁路：观潮的品牌覆盖（见 platform/ai/agent/frameworks/dsh/bypassEmbedAppearance.ts） */

/* ── 左上角品牌块 ─────────────────────────────────────────── */
[class*="brandMark"], [class*="brandName"] { display: none !important; }
[class*="brandIdentity"]::before {
  content: "";
  ${brandMarkMask(18)}
}
[class*="brandIdentity"]::after {
  content: "${BYPASS_EMBED_BRAND_NAME}";
  /* 18/600/24 是它自己 .brandName 的版式基准：改这里就等于把那一行撑高或压扁。 */
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  letter-spacing: 0.04em;
  color: currentColor;
  white-space: nowrap;
}
/* 窄档：收起时只留标记，「观潮」整段隐藏——不截字、不压成半截。 */
[data-sidebar-collapsed="true"] [class*="brandIdentity"]::after { display: none; }

/* ── 空态欢迎块（只在还没开会话时出现）───────────────────── */
[class*="fishHitbox"] > * { display: none !important; }
[class*="fishHitbox"] {
  ${brandMarkMask(24)}
}
/* 首个 <span> 是它那句标题（没有类名，只能按位置藏）；字补在 titleGroup::before 上，
   字号继承 .headline 的 26px，这里不写死。 */
[class*="titleGroup"] > span:first-child { display: none !important; }
[class*="titleGroup"]::before { content: "${BYPASS_EMBED_BRAND_NAME}"; }
/* 「预览版」是它自己的版本状态，不该露给我们的用户。 */
[class*="previewBadge"] { display: none !important; }
`

/**
 * 压空转：把**别人的页面**里常驻的动效压成一次、长动画与长转场压短（2026-12-14）。
 *
 * 为什么只能压、不能删：这一页是 DSH 自己的界面，DOM 不归我们；用户「耗能动画一律删掉」的口径
 * 落到这里只能是「不让它一直转」。
 *
 * 三条边界：
 * - **加载指示不压**：带加载语义的元素（spin / load / progress / shimmer、aria-busy、
 *   role=progressbar）整条排除；判据是切回可见 300ms 内看得见它在转。
 * - **不靠「让它消失」省电**：不写 display / visibility / animation:none —— 那是让读者以为卡死。
 * - **先当实验**：压完量「可见空闲 60 秒 AI 视图 CPU」。掉不动就说明它贵在轮询/重渲染，
 *   这一段整段撤掉（删本常量 + `bypassEmbedHost` 里那一处拼接），不许叠第二套压法。
 */
export const BYPASS_EMBED_CALM_CSS = `
/* 旁路：压掉对方页面的常驻动效（见 platform/ai/agent/frameworks/dsh/bypassEmbedAppearance.ts） */
*:not([class*="spin" i]):not([class*="load" i]):not([class*="progress" i]):not([class*="shimmer" i]):not([aria-busy="true"]):not([role="progressbar"]) {
  animation-duration: 0.6s !important;
  animation-delay: 0s !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0.12s !important;
  transition-delay: 0s !important;
}
`

/** 主题同步：把观潮的 themeMode 落到 `nativeTheme.themeSource`（幂等，重复调用无副作用）。 */
export function createBypassEmbedThemeSync(input: {
  getThemeMode: () => Promise<BypassEmbedThemeMode>
  setThemeSource: (source: BypassEmbedThemeMode) => void
}): { sync: () => Promise<void> } {
  return {
    async sync() {
      let mode: BypassEmbedThemeMode
      try {
        mode = await input.getThemeMode()
      } catch {
        // 读不到设置就别动它：`system` 是它自己的默认，行为与没有这一层一样。
        return
      }
      input.setThemeSource(nativeThemeSourceFor(mode))
    }
  }
}
