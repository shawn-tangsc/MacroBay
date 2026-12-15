/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 新壳（ds-bot 团队形态）的外观覆盖：左上角品牌块、账号菜单里那行「Sign in to DeepSeek」、空态开场语。
 *
 * ## 为什么单开一个文件
 *
 * 旧的覆盖（`bypassEmbedAppearance` / `bypassEmbedMenu`）对着 DSH 自己的侧栏写，一行都不删——
 * `dsBotEnabled` 关掉就回到旧壳，两条路都要好看。两套规则各管各的类名，互不干扰：
 * 旧壳是 DSH 的 CSS Modules 哈希类名（`brandIdentity` / `signedOutMenu`），新壳是 ds-bot 手写的
 * 全局类名（`bt-*`）。**删掉任何一套，等于把开关的另一条路弄坏。**
 *
 * ## 它真实的 DOM（读 `ds-bot/client.js` 核出来的，不是猜的；2026-12-11 升 0.4.9 后复核过下列选择器仍在）
 *
 * ```
 * <div class="bt-side">                                    ← 团队侧栏根（rail 时多一个 bt-rail）
 *   <div class="bt-side-top">                              ← 宽档才有；rail 档是 bt-rail-top
 *     <span class="bt-brand"><span style="font-weight:600;font-size:14px">DS Bot</span></span>
 *     …（右侧更新/搜索/收件箱/新建/收起五颗 30px 圆按钮）
 *   </div>
 * </div>
 *
 * <button class="bt-account" aria-label="Account"><span class="bt-you">⚙</span></button>   ← 左下角齿轮
 * <div class="bt-menu bt-menu-up bt-account-menu" role="menu">
 *   … 组1：Usage / Models and API keys / Connectors / Scheduled tasks / Settings
 *   <div class="bt-menu-sep" role="separator">
 *   … 组2：Classic Agent mode
 *   <div class="bt-menu-sep" role="separator">
 *   <button role="menuitem">Sign in to DeepSeek</button>   ← 未登录时是最后一项（登录后是 Sign out）
 * </div>
 *
 * <div data-content-phase="hero">                          ← 空态（还没开会话）
 *   <div class="_scrollBody_xxx">…</div>                    ← 它把旧 hero 整块 display:none，自己没画新的
 * </div>
 * ```
 *
 * 新壳没有「意见反馈」，也没有「更多」那一项——触发器就是那颗齿轮（`aria-label="Account"`）。
 *
 * ## 品牌块为什么**只有字、没有标记**（界面设计 2026-12-05 定，按最窄宽度算的预算）
 *
 * ```
 * 侧栏最小 264 → 内容 240 → 这一行 230；右侧五颗圆按钮 30×5=150，子项间隙 4×5=20
 * 只写字「观潮」 ≈44  → 余 16  ✅        标记 16 + 字 ≈66  → 超 6  ❌（挤掉搜索/收件箱/新建/收起）
 * ```
 * 默认 280 宽看不出来，**用户把侧栏拖到最窄才坏**——这种「某个宽度才坏」用例抓不住，只能按预算判。
 * rail 档不补品牌：rail 宽 88、里面是 22px 图标与 44px 头像，DSH 桌面端的 rail 也没有品牌。
 *
 * ## 失效表现（写进注释，因为这是覆盖它的界面）
 *
 * 它改结构或改类名 → 品牌回到它自己的「DS Bot」、菜单里「Sign in to DeepSeek」重新出现、
 * 空态那行开场语消失。三处都是**看得见**的；同时 `buildTeamProbeJs()` 会打一条
 * `[bypass-embed] team-shell-*` 日志，不靠人回头去数。
 *
 * 品牌块本身在它那边是不可点的（`cursor:default`、没有 onClick），我们也不加任何 hover/按下态。
 */

import { BYPASS_EMBED_BRAND_NAME } from './bypassEmbedAppearance.ts'
import { BYPASS_EMBED_PROBE_PREFIX } from './bypassEmbedMenu.ts'

/**
 * 空态开场语（界面设计定稿，一句，照抄）。
 *
 * **这是注入 CSS 里的字面量，跳出了我们的 i18n**——嵌第三方页面的既有代价，和它自己的
 * `--bt-placeholder` 同性质。**只允许这一句**：再多就说明我们在替它画界面了
 * （用例里数着带字的 `content` 只有两条：品牌名 + 这一句）。
 */
export const TEAM_HOME_LINE = '从左边的角色里挑一位，或者直接在这里问。'

/**
 * 新壳的选择器：样式与探针**共用这一份**。
 *
 * 分开写两遍的话，改样式时会漏掉探针，于是探针还在查旧选择器、永远查不到东西（假绿）。
 */
export const TEAM_SHELL_SELECTORS = {
  side: '.bt-side',
  sideTop: '.bt-side-top',
  brand: '.bt-side-top .bt-brand',
  accountMenu: '.bt-account-menu',
  /** 空态：它的 `_scrollBody` 已是 `justify-content:flex-end`，`::before` 天然落在输入框正上方。 */
  heroScrollBody: '[data-content-phase="hero"] [class*="_scrollBody"]'
} as const

/** 探针能报的几种情况（名字会进日志，别随手改）。 */
export type TeamShellFinding =
  | 'side-top-missing'
  | 'brand-missing'
  | 'brand-not-applied'
  | 'account-last-item-visible'
  | 'home-line-missing'

/**
 * 探针的判据（纯函数，**会被 `toString()` 注进页面**，所以不许引用外部名字）。
 *
 * 三个 `*Visible` / `*Missing` 都是**计算值**，不是「选择器出现过没有」——出现过但没生效正是要抓的假绿。
 *
 * `homeLineMissing` 只认**确定缺失**：页面里 `getComputedStyle(el, '::before').content` 返回 `'none'`
 * 才算（没设 content 时规范值就是 `none`）。读到空串（不支持伪元素计算的实现）按“不知道”处理，
 * 不报——宁可漏一次，也不要天天误报。
 */
export function inspectTeamShell(input: {
  sidePresent: boolean
  rail: boolean
  sideTopPresent: boolean
  brandPresent: boolean
  brandInnerVisible: boolean
  accountLastItemVisible: boolean
  heroPhase: boolean
  homeLineMissing: boolean
}): TeamShellFinding[] {
  const findings: TeamShellFinding[] = []
  if (!input.sidePresent) return findings
  // rail 档本来就没有品牌块（`bt-rail-top` 里只有更新/收起/主 Bot 头像），不是缺陷。
  if (!input.rail && !input.sideTopPresent) findings.push('side-top-missing')
  if (!input.rail && input.sideTopPresent) {
    if (!input.brandPresent) findings.push('brand-missing')
    else if (input.brandInnerVisible) findings.push('brand-not-applied')
  }
  if (input.accountLastItemVisible) findings.push('account-last-item-visible')
  if (input.heroPhase && input.homeLineMissing) findings.push('home-line-missing')
  return findings
}

/**
 * 新壳的覆盖样式。
 *
 * 品牌名与开场语都取自本模块/`bypassEmbedAppearance` 的常量，不另写一份。
 */
export const BYPASS_EMBED_TEAM_CSS = `
/* 旁路：新壳（ds-bot 团队形态）的品牌、账号菜单与空态（见 platform/ai/agent/frameworks/dsh/bypassEmbedTeamShell.ts） */

/* 左上角品牌块：藏掉它那个「DS Bot」span，换成「观潮」。
 * 只写字、不挂标记：界面设计按最窄宽度算过预算，带标记会挤掉右侧四颗操作按钮（见模块头注）。
 * .bt-brand 的 margin-right:auto 不动，余量由它吸收；不额外加 margin。 */
${TEAM_SHELL_SELECTORS.brand} > span { display: none !important; }
${TEAM_SHELL_SELECTORS.brand}::after {
  content: "${BYPASS_EMBED_BRAND_NAME}";
  /* 14 而不是继承它的 15：被我们藏掉的那颗「DS Bot」看起来就是 14，继承会大 1px——那是可见变化。 */
  font-size: 14px;
  white-space: nowrap;
}

/* 账号菜单最后一项「Sign in to DeepSeek」藏掉。
 * 代价（写清楚，别下一个人以为是漏判）：登录后同一位置是「Sign out」，会被一起藏掉。
 * 因为 key 是注入的、我们从不登录，这个代价可接受；真要走登录，这条规则要跟着改。 */
${TEAM_SHELL_SELECTORS.accountMenu} > [role="menuitem"]:last-child { display: none !important; }

/* 空态一行开场语。
 * 挂点：它的 _scrollBody 是 justify-content:flex-end 的列，::before 作为第一个子项天然落在输入框正上方；
 * 选择器只在 content-phase=hero（没有消息）时命中，有消息时自动消失。
 * 不写成 StateView 那种空态块——那会把「空」说成「出错」。
 * 这句是注入 CSS 里的字面量，跳出了我们的 i18n；只允许这一句。 */
${TEAM_SHELL_SELECTORS.heroScrollBody}::before {
  content: "${TEAM_HOME_LINE}";
  font-size: 14px;
  color: var(--bt-ink-2);
  text-align: center;
  margin-bottom: 16px;
}
`

/**
 * 结构探针：新壳一挂上就量一遍**计算值**，对不上就打一条具名日志。
 *
 * 为什么需要：样式命不中是不报错的。品牌块还在、只是写着「DS Bot」，空态那行没了也只是一片空白，
 * 没人会天天去看；探针把「没打中」变成一条日志，和样式失效同时发生。
 *
 * 判据函数用 `toString()` 注进去，页面里和用例里跑的是**同一份实现**，不会两边各写一遍。
 * `window.__bypassTeamProbe` 是幂等标记；`requestAnimationFrame` 合并同一帧内的多次变更（SPA 很吵）。
 */
export function buildTeamProbeJs(): string {
  return `(() => {
  if (window.__bypassTeamProbe === true) return;
  window.__bypassTeamProbe = true;
  const prefix = ${JSON.stringify(BYPASS_EMBED_PROBE_PREFIX)};
  const selectors = ${JSON.stringify(TEAM_SHELL_SELECTORS)};
  const inspect = ${inspectTeamShell.toString()};
  const hidden = (node) => node !== null && getComputedStyle(node).display === 'none';
  // 只认确定缺失（'none'）；读到空串说明这个实现算不了伪元素，按“不知道”处理，不报。
  const pseudoContent = (node) => {
    if (node === null) return 'none';
    try { return String(getComputedStyle(node, '::before').content); } catch (_error) { return ''; }
  };
  const reported = new Set();
  const measure = () => {
    const side = document.querySelector(selectors.side);
    const sideTop = side === null ? null : side.querySelector(selectors.sideTop);
    const brand = sideTop === null ? null : sideTop.querySelector(selectors.brand);
    const menus = [...document.querySelectorAll(selectors.accountMenu)];
    const lastItem = menus.length === 0 ? null : menus[menus.length - 1].querySelectorAll('[role="menuitem"]');
    const heroBody = document.querySelector(selectors.heroScrollBody);
    const findings = inspect({
      sidePresent: side !== null,
      rail: side !== null && side.classList.contains('bt-rail'),
      sideTopPresent: sideTop !== null,
      brandPresent: brand !== null,
      brandInnerVisible: brand !== null && !hidden(brand.querySelector('span')),
      accountLastItemVisible: lastItem !== null && lastItem.length > 0 && !hidden(lastItem[lastItem.length - 1]),
      heroPhase: document.querySelector('[data-content-phase="hero"]') !== null,
      homeLineMissing: heroBody !== null && pseudoContent(heroBody) === 'none'
    });
    for (const finding of findings) {
      if (reported.has(finding)) continue;
      reported.add(finding);
      console.warn(prefix + ' team-shell-' + finding);
    }
  };
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; measure(); });
  };
  measure();
  // 观察者也挂在 window 上：重复注入时守卫会早退，但**测试**要在用例之间摘掉它，
  // 否则上一份观察者会在下一个用例改 DOM 时回调（真实页面里不会，因为换页会重载）。
  window.__bypassTeamProbeObserver = new MutationObserver(schedule);
  window.__bypassTeamProbeObserver.observe(document.body, { childList: true, subtree: true });
})()`
}

/** 宿主直接执行的那份探针。 */
export const BYPASS_EMBED_TEAM_PROBE_JS = buildTeamProbeJs()
