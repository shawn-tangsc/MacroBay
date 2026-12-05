/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 新壳（ds-bot 团队形态）的外观覆盖：左上角品牌块、账号菜单里那行「Sign in to DeepSeek」。
 *
 * ## 为什么单开一个文件
 *
 * 旧的覆盖（`bypassEmbedAppearance` / `bypassEmbedMenu`）对着 DSH 自己的侧栏写，一行都不删——
 * `dsBotEnabled` 关掉就回到旧壳，两条路都要好看。两套规则各管各的类名，互不干扰：
 * 旧壳是 DSH 的 CSS Modules 哈希类名（`brandIdentity` / `signedOutMenu`），新壳是 ds-bot 手写的
 * 全局类名（`bt-*`）。**删掉任何一套，等于把开关的另一条路弄坏。**
 *
 * ## 它真实的 DOM（读 `ds-bot/client.js` 0.4.3 核出来的，不是猜的）
 *
 * ```
 * <div class="bt-side">                                    ← 团队侧栏根（rail 时多一个 bt-rail）
 *   <div class="bt-side-top">                              ← 宽档才有；rail 档是 bt-rail-top
 *     <span class="bt-brand"><span style="font-weight:600;font-size:14px">DS Bot</span></span>
 *     …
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
 * ```
 *
 * 新壳没有「意见反馈」，也没有「更多」那一项——触发器就是那颗齿轮（`aria-label="Account"`）。
 *
 * ## 失效表现（写进注释，因为这是覆盖它的界面）
 *
 * 它改结构或改类名 → 品牌回到它自己的「DS Bot」、菜单里「Sign in to DeepSeek」重新出现。
 * 两处都是**看得见**的；同时 `buildTeamProbeJs()` 会打一条 `[bypass-embed] team-shell-*` 日志，
 * 不靠人回头去数。
 *
 * 品牌块本身在它那边是不可点的（`cursor:default`、没有 onClick），我们也不加任何 hover/按下态。
 */

import { BYPASS_EMBED_BRAND_NAME } from './bypassEmbedAppearance'
import { BRAND_MARK_DATA_URL } from './brandMark'
import { BYPASS_EMBED_PROBE_PREFIX } from './bypassEmbedMenu'

/**
 * 新壳的选择器：样式与探针**共用这一份**。
 *
 * 分开写两遍的话，改样式时会漏掉探针，于是探针还在查旧选择器、永远查不到东西（假绿）。
 */
export const TEAM_SHELL_SELECTORS = {
  side: '.bt-side',
  sideTop: '.bt-side-top',
  brand: '.bt-side-top .bt-brand',
  accountMenu: '.bt-account-menu'
} as const

/** 探针能报的四种情况（名字会进日志，别随手改）。 */
export type TeamShellFinding =
  | 'side-top-missing'
  | 'brand-missing'
  | 'brand-not-applied'
  | 'account-last-item-visible'

/**
 * 探针的判据（纯函数，**会被 `toString()` 注进页面**，所以不许引用外部名字）。
 *
 * `brandInnerVisible` / `accountLastItemVisible` 都是**计算值**（`getComputedStyle(...).display`），
 * 不是「选择器出现过没有」——出现过但没生效正是要抓的那种假绿。
 */
export function inspectTeamShell(input: {
  sidePresent: boolean
  rail: boolean
  sideTopPresent: boolean
  brandPresent: boolean
  brandInnerVisible: boolean
  accountLastItemVisible: boolean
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
  return findings
}

/**
 * 新壳的覆盖样式。
 *
 * 品牌名取自 `BYPASS_EMBED_BRAND_NAME`（与旧壳共用一处），标记用同一份 data URL：
 * 注入页是另一个源，`url()` 引不到我们的文件，缺了不报错、只是静默不显示。
 * 标记颜色用 `var(--bt-accent)`——它自己那颗鲸鱼就是这个色，跟着它走深浅色都不用另写。
 */
export const BYPASS_EMBED_TEAM_CSS = `
/* 旁路：新壳（ds-bot 团队形态）的品牌与账号菜单覆盖（见 platform/desktop/main/bypassEmbed/bypassEmbedTeamShell.ts） */

/* 左上角品牌块：藏掉它那个「DS Bot」span，换成我们的标记 + 名字。 */
${TEAM_SHELL_SELECTORS.brand} > span { display: none !important; }
${TEAM_SHELL_SELECTORS.brand}::before {
  content: "";
  flex: none;
  width: 18px;
  height: 18px;
  background-color: var(--bt-accent, currentColor);
  -webkit-mask: url("${BRAND_MARK_DATA_URL}") center / contain no-repeat;
  mask: url("${BRAND_MARK_DATA_URL}") center / contain no-repeat;
}
/* 字号/字重继承它自己 .bt-brand 的 15px/600，这里不写死。 */
${TEAM_SHELL_SELECTORS.brand}::after { content: "${BYPASS_EMBED_BRAND_NAME}"; white-space: nowrap; }

/* 账号菜单最后一项「Sign in to DeepSeek」藏掉。
 * 代价（写清楚，别下一个人以为是漏判）：登录后同一位置是「Sign out」，会被一起藏掉。
 * 因为 key 是注入的、我们从不登录，这个代价可接受；真要走登录，这条规则要跟着改。 */
${TEAM_SHELL_SELECTORS.accountMenu} > [role="menuitem"]:last-child { display: none !important; }
`

/**
 * 结构探针：新壳一挂上就量一遍**计算值**，对不上就打一条具名日志。
 *
 * 为什么需要：样式命不中是不报错的。品牌块还在、只是写着「DS Bot」，没人会天天去看；
 * 探针把「没打中」变成一条日志，和样式失效同时发生。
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
  const reported = new Set();
  const measure = () => {
    const side = document.querySelector(selectors.side);
    const sideTop = side === null ? null : side.querySelector(selectors.sideTop);
    const brand = sideTop === null ? null : sideTop.querySelector(selectors.brand);
    const menus = [...document.querySelectorAll(selectors.accountMenu)];
    const lastItem = menus.length === 0 ? null : menus[menus.length - 1].querySelectorAll('[role="menuitem"]');
    const findings = inspect({
      sidePresent: side !== null,
      rail: side !== null && side.classList.contains('bt-rail'),
      sideTopPresent: sideTop !== null,
      brandPresent: brand !== null,
      brandInnerVisible: brand !== null && !hidden(brand.querySelector('span')),
      accountLastItemVisible: lastItem !== null && lastItem.length > 0 && !hidden(lastItem[lastItem.length - 1])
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
