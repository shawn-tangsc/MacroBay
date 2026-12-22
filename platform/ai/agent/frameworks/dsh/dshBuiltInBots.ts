/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 内置角色**不允许删除**（用户 2026-12-05）：删除通道在它自己那边，我们拦不住，也不该拦；
 * 能做的只有**在界面上把删除入口藏掉**。这一笔只藏界面，不改它的路由、不拦请求。
 *
 * ## 删除入口有两个，不能只做一半
 *
 * ```
 * ① 侧栏那一行右键 → 菜单最后一项（红色）
 *    <div class="bt-menu" role="menu" aria-label="{名字} 的操作">
 *      …
 *      <button role="menuitem" class="bt-danger">删除</button>      ← 只有它带 bt-danger
 * ② Bot 设置页（右键 →「Edit Bot」）底部那一行
 *    <span class="bt-bs-name">{名字}</span>  …  <button class="bt-set-row bt-bs-row bt-bs-danger">
 * ```
 *
 * 两处都是 `isMainBot ? null : …`——**主 Bot 本来就没有删除入口**，但它一旦被换成普通 bot
 * （用户可以把别的 bot 设为 Main），旧的主 Bot 就又能删了，所以名单里照样要有 `Chief`。
 *
 * ## 为什么两处用两种手法
 *
 * ① 菜单能靠**属性**认：`aria-label` 以「名字 + 空格」开头。CSS 一次写死、不吃重渲染，没有闪烁。
 * ② 设置页**认不了**：名字只在一段文本节点里（`.bt-bs-name`），CSS 选不到文本；而
 *    `.bt-bs-danger` 对**每个** bot 的设置页都长一样，按它藏会把用户自己建的 bot 的删除也藏掉。
 *    所以这一处只能用一小段 JS 读那个文本再决定藏不藏。
 *
 * ## 判据：fail-open，宁可显示，也不许藏错
 *
 * **识别不出「这是内置角色」→ 不藏，让它显示。** 藏错会把用户自己建的 bot 的删除入口也藏掉，
 * 那等于告诉用户「你不能删自己的东西」，比「能删」更糟。
 * 名字是**用户可改**的：改过名的那条会失去保护（删除入口重新出现，看得见），这是有意的取舍，
 * 不是漏判。探针也不为它报警，只在一个会话里记一条命中情况，便于以后看命中率。
 *
 * ## 失效表现
 *
 * 它改类名或改菜单结构 → 删除入口重新出现，不会静默变坏；同时会有
 * `[dsh] builtin-delete-*` 的日志。
 */

import { DSH_PROBE_PREFIX } from './dshMenu.ts'
import { DSH_PRESETS } from './dshPresets.ts'
// 名字的唯一来源是 `platformRoleNames`。不要改从 `dshDsBotRoster` 取：那条链
// `dshDsBotRoster → dshDsBotRosterRun → dshBuiltInBots → dshDsBotRoster` 在模块初始化时
// 循环，生成器与测试加载时 `CHIEF_NAME` 会是 undefined。
import { CHIEF_NAME, CHANNEL_BOT_NAME } from '../../roles/platformRoleNames.ts'

/** ds-bot 自己建的主 Bot 的默认名（`ds-bot/index.js`：`mainName: config.mainName ?? 'Chief'`）。 */
const DS_BOT_MAIN_BOT_NAME = 'Chief'

/**
 * 内置角色名单：**从唯一来源派生**，不再手抄一份。
 *
 * - 三条由我们的 roster 按 `BYPASS_PRESETS[].name` 建出来，所以直接取 preset 的名字——
 *   preset 改名时这里自动跟着变，不会出现「名单里还写着旧名」；
 * - `Chief` 是 ds-bot 自己建的主 Bot 的默认名（它在被换成普通 bot 之后也能被删，所以要列）；
 * - 去重是为了 preset 与主 Bot 撞名时不出现两条一样的规则。
 *
 * 名字是用户可改的，这正是下面 fail-open 的原因。
 */
export const BUILT_IN_BOT_NAMES: readonly string[] = [
  // 平台侧单独创建的常驻角色不在 `BYPASS_PRESETS` 里，必须补进来：
  // 祖师爷（频道那只）2026-12-11 真机就漏了，菜单里「删除」是红的可点。
  ...new Set([DS_BOT_MAIN_BOT_NAME, CHIEF_NAME, CHANNEL_BOT_NAME, ...DSH_PRESETS.map((preset) => preset.name)])
]

/** 名字是否内置：**精确匹配**，不做前缀/模糊——「舆情分析师2」是用户自己建的，不许误伤。 */
export function isBuiltInBotName(name: string): boolean {
  return (BUILT_IN_BOT_NAMES as readonly string[]).includes(name.trim())
}

/**
 * 右键菜单是否属于某条内置角色。
 *
 * 菜单的 `aria-label` 是它自己的 i18n 模板 `"{name} 的动作"`（中文是「{name} 的操作」），
 * 所以判据是「以 `名字 + 空格` 开头」——**带上空格**，「舆情分析师2」就不会被当成「舆情分析师」。
 * 空串、读不到 → false（fail-open）。
 */
export function menuBelongsToBuiltInBot(ariaLabel: string | null): boolean {
  if (ariaLabel === null) return false
  return BUILT_IN_BOT_NAMES.some((name) => ariaLabel.startsWith(`${name} `))
}

/**
 * **内置分组**白名单（用户 2026-12-11）：12 个模块组不许解散，其它分组一律可解散。
 * 唯一来源：预置里 12 只生肖自己的模块名（section ?? name）。不按「像不像某个 bot」猜。
 */
export const BUILTIN_GROUP_NAMES: readonly string[] = [
  ...new Set(DSH_PRESETS
    .filter((preset) => preset.id.startsWith('zodiac-') && (preset.groupKind ?? 'owner') !== 'deputy' && preset.seedOnStartup !== false)
    .map((preset) => preset.section ?? preset.name))
]

/** 这条菜单属于某个内置分组吗（分组菜单 aria-label 也是「{名字} 的操作」）。 */
export function menuBelongsToBuiltInGroup(ariaLabel: string | null): boolean {
  if (ariaLabel === null) return false
  return BUILTIN_GROUP_NAMES.some((name) => ariaLabel.startsWith(`${name} `))
}

function menuActionOf(text: string | null): 'delete' | 'dissolve' | null {
  const normalized = (text ?? '').trim().toLowerCase()
  if (normalized === '删除' || normalized === 'delete') return 'delete'
  if (normalized.includes('解散') || normalized.includes('dissolve')) return 'dissolve'
  return null
}

/**
 * 菜单里这一项该不该藏：角色「删除」只藏内置角色；分组「解散分组」只藏内置 12 组；
 * 其它一律显示（含残留的「白鳞 · 选题」「丑牛 · 小弟」）。认不出动作 → 不藏。
 */
export function shouldHideMenuDangerItem(input: Readonly<{
  menuLabel: string | null
  itemClass: string | null
  itemText: string | null
}>): boolean {
  if (!((input.itemClass ?? '').split(/\s+/u).includes('bt-danger'))) return false
  const action = menuActionOf(input.itemText)
  if (action === 'delete') return menuBelongsToBuiltInBot(input.menuLabel)
  if (action === 'dissolve') return menuBelongsToBuiltInGroup(input.menuLabel)
  return false
}

/** 两处入口的选择器：样式与探针共用这一份。 */
export const BUILTIN_DELETE_SELECTORS = {
  /** ① 右键菜单里的删除项：只有它带 `bt-danger`。 */
  menuDelete: 'button.bt-danger[role="menuitem"]',
  /** ① 菜单根：`aria-label` 里有名字。 */
  menu: '.bt-menu[role="menu"]',
  /** ② 设置页里的名字节点。 */
  pageName: '.bt-bs-name',
  /** ② 设置页里的删除行。 */
  pageDelete: 'button.bt-bs-danger'
} as const

/**
 * 菜单那一路改为 JS 按**菜单项文本**判（2026-12-11）：原 CSS 按 `aria-label` 前缀藏所有
 * `.bt-danger`，而分组菜单的 aria-label 与角色菜单同形、分组名又恰好等于角色名，
 * 于是「解散分组」被一起藏掉。CSS 读不到文本，判不了「删除」与「解散分组」。
 */
export const DSH_BUILTIN_DELETE_CSS = ''

/**
 * ② 设置页那一路：读 `.bt-bs-name` 的文本，命中名单才藏删除行。
 *
 * 为什么必须 JS：名字只在文本节点里，CSS 选不到；而 `.bt-bs-danger` 对每个 bot 都一样，
 * 按类名藏会把用户自己建的 bot 的删除也藏掉（比「能删」更糟）。
 *
 * 幂等标记 `window.__dshBuiltInGuard`；`requestAnimationFrame` 合并同一帧内的多次变更。
 * 每个会话只记一条命中日志（不刷屏，但以后能看出「有没有真的命中过」）。
 */
export function buildBuiltInDeleteGuardJs(): string {
  return `(() => {
  if (window.__dshBuiltInGuard === true) return;
  window.__dshBuiltInGuard = true;
  const prefix = ${JSON.stringify(DSH_PROBE_PREFIX)};
  const names = ${JSON.stringify(BUILT_IN_BOT_NAMES)};
  const groups = ${JSON.stringify(BUILTIN_GROUP_NAMES)};
  const selectors = ${JSON.stringify(BUILTIN_DELETE_SELECTORS)};
  const hidden = new WeakSet();
  let logged = false;
  const labelStartsWith = (label, name) => label !== null && label.indexOf(name + ' ') === 0;
  // 菜单：角色「删除」只藏内置角色；分组「解散分组」只藏内置 12 个模块组；其它一律放。
  const hideMenuItems = () => {
    for (const menu of document.querySelectorAll('.bt-menu[role="menu"]')) {
      const label = menu.getAttribute('aria-label');
      for (const item of menu.querySelectorAll('button.bt-danger[role="menuitem"]')) {
        const text = String(item.textContent === null ? '' : item.textContent).trim().toLowerCase();
        const isDelete = text === '删除' || text === 'delete';
        const isDissolve = text.indexOf('解散') !== -1 || text.indexOf('dissolve') !== -1;
        if (!isDelete && !isDissolve) continue;
        const hide = isDelete
          ? names.some((name) => labelStartsWith(label, name))
          : groups.some((name) => labelStartsWith(label, name));
        if (!hide || hidden.has(item)) continue;
        hidden.add(item);
        item.style.display = 'none';
        item.setAttribute('aria-hidden', 'true');
      }
    }
  };
  const measure = () => {
    hideMenuItems();
    const nameNode = document.querySelector(selectors.pageName);
    const deleteRow = document.querySelector(selectors.pageDelete);
    if (nameNode === null || deleteRow === null) return;
    const name = String(nameNode.textContent === null ? '' : nameNode.textContent).trim();
    const builtIn = names.indexOf(name) !== -1;
    // fail-open：名字读不到、或者不在名单里 → 一个字都不动，删除入口照常显示。
    if (!builtIn) {
      if (!logged) {
        logged = true;
        console.warn(prefix + ' builtin-delete page-builtin=no');
      }
      return;
    }
    if (!hidden.has(deleteRow)) {
      hidden.add(deleteRow);
      deleteRow.style.display = 'none';
      deleteRow.setAttribute('aria-hidden', 'true');
      if (!logged) {
        logged = true;
        console.warn(prefix + ' builtin-delete page-builtin=yes');
      }
    }
  };
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; measure(); });
  };
  measure();
  window.__dshBuiltInGuardObserver = new MutationObserver(schedule);
  window.__dshBuiltInGuardObserver.observe(document.body, { childList: true, subtree: true });
})()`
}

/** 宿主直接执行的那份。 */
export const DSH_BUILTIN_DELETE_GUARD_JS = buildBuiltInDeleteGuardJs()
