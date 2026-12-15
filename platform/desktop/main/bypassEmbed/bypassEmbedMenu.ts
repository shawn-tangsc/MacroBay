/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 藏掉它左下角账号菜单里的两行（用户 2026-12-04 实拍）：**意见反馈**、**登录**。
 * 保留「设置」。那个「⋯ 更多」不是菜单项，是**打开这个菜单的按钮本身**。
 *
 * ## 它真实的 DOM（从它的构建产物里核出来的，不是猜的）
 *
 * ```
 * <button aria-label="更多">⋯ 更多</button>                 ← 触发器，菜单从它向上弹
 * <div role="menu" class="… signedOutMenu">
 *   <div class="viewport" role="presentation">
 *     <div class="itemWrap"><button role="menuitem">…设置…</button></div>
 *     <div class="itemWrap"><button role="menuitem">…意见反馈…</button></div>
 *     <div class="itemWrap"><button role="menuitem">…登录…</button></div>
 *   </div>
 * </div>
 * ```
 *
 * **菜单项没有能拿来做选择的标识**：它的 `id`（`settings` / `contact` / `signin`）只当 React key
 * 和 `onClick` 的参数用，**没有落到任何 DOM 属性上**；标签文字又是它自己的 i18n，换语言就变。
 * 所以只能按位置：「意见反馈」是第 2 项，「登录」是第 3 项（登录后同一位置变成「退出登录」，一并藏）。
 *
 * ## 为什么选结构选择器（A），不选注入 JS 按文字找（B）
 *
 * 按文字找要跟着它的重渲染反复做（菜单是每次打开才挂上的 portal），换语言就失效；
 * 结构选择器随样式一起重注，够用。代价是位置会随它改版而失准，所以加了那道前置条件。
 *
 * ## 前置条件（这条就是「不许藏错」的保证）
 *
 * 只在**菜单恰好三项、且第三项是最后一项**时生效。它一旦加项或改结构，本规则整体不命中：
 * 表现是「登录又出现了」——看得见的噪音；**绝不会变成把「设置」藏掉**，那是用户用不了的损失。
 *
 * ## 失效表现
 *
 * 它升级改了类名或项数 → 意见反馈/登录重新出现，其它功能不受影响。同时
 * `BYPASS_EMBED_MENU_PROBE_JS` 会打一条 `[bypass-embed] menu-structure-unexpected`，
 * 不靠人回头去数。
 */

/** 菜单项数：设置 / 意见反馈 / 登录（登录后第三项是退出登录）。多一项少一项都不动手。 */
export const BYPASS_EMBED_MENU_EXPECTED_ITEMS = 3

/** 我们在它页面控制台里的日志前缀：宿主只转发带这个前缀的，别的噪音不进我们的日志。 */
export const BYPASS_EMBED_PROBE_PREFIX = '[bypass-embed]'

/**
 * 菜单项的隐藏规则。
 *
 * - 作用域只有账号菜单（`signedOutMenu` 是它给这个菜单的类名），不波及别处的菜单；
 * - `:has(> … :nth-child(3):last-child)` 是前置条件：三项且第三项收尾才动手；
 * - 只碰第 2、3 项，第 1 项「设置」在任何分支里都不出现（用例钉住这一点）。
 */
export const BYPASS_EMBED_MENU_CSS = `
/* 旁路：账号菜单里藏掉「意见反馈」「登录」（见 platform/desktop/main/bypassEmbed/bypassEmbedMenu.ts） */
[class*="signedOutMenu"] [class*="viewport"]:has(> [class*="itemWrap"]:nth-child(${BYPASS_EMBED_MENU_EXPECTED_ITEMS}):last-child) > [class*="itemWrap"]:nth-child(2),
[class*="signedOutMenu"] [class*="viewport"]:has(> [class*="itemWrap"]:nth-child(${BYPASS_EMBED_MENU_EXPECTED_ITEMS}):last-child) > [class*="itemWrap"]:nth-child(3) {
  display: none !important;
}
`

/**
 * 结构探针：菜单一挂上就数一遍项数，对不上就打一条具名日志。
 *
 * 为什么需要它：样式命不中大 **不报错**——只是那两行还在，而没人会天天去数菜单里有几项。
 * 探针把「结构变了」变成一条日志，和样式失效同时发生。
 *
 * 只观察 `[role="menu"]` 的挂载（菜单是 portal，关掉就卸载），不做轮询；同一个节点只查一次。
 * `window.__bypassMenuProbe` 是幂等标记：`did-finish-load` 之外的重复注入不会再挂第二个观察者。
 */
export function buildMenuProbeJs(expectedItems: number = BYPASS_EMBED_MENU_EXPECTED_ITEMS): string {
  return `(() => {
  if (window.__bypassMenuProbe === true) return;
  window.__bypassMenuProbe = true;
  const prefix = ${JSON.stringify(BYPASS_EMBED_PROBE_PREFIX)};
  const expected = ${expectedItems};
  const seen = new WeakSet();
  const inspect = (menu) => {
    if (seen.has(menu)) return;
    seen.add(menu);
    const items = menu.querySelectorAll('[class*="itemWrap"]').length;
    if (items !== expected) {
      console.warn(prefix + ' menu-structure-unexpected items=' + items + ' expected=' + expected);
    }
  };
  const visit = (node) => {
    if (!(node instanceof Element)) return;
    if (node.getAttribute('role') === 'menu') {
      if (String(node.className).includes('signedOutMenu')) inspect(node);
      return;
    }
    for (const menu of node.querySelectorAll('[role="menu"]')) {
      if (String(menu.className).includes('signedOutMenu')) inspect(menu);
    }
  };
  for (const menu of document.querySelectorAll('[role="menu"]')) {
    if (String(menu.className).includes('signedOutMenu')) inspect(menu);
  }
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) visit(node);
    }
  }).observe(document.body, { childList: true, subtree: true });
})()`
}

/** 宿主直接执行的那份探针（默认项数）。 */
export const BYPASS_EMBED_MENU_PROBE_JS = buildMenuProbeJs()
