/**
 * 通知自带的动作要真的把人送到地方（PLAT-73 那一层）：把「设置分区 / 产品页 / 产品一级菜单」
 * 这组规则从 `AppShell` 里搬出来，变成一个纯函数。
 *
 * 为什么值得单独一个文件：这段是**导航规则**，不是装配。放在接缝文件里，每多一种 deeplink
 * 形状就长几行，而接缝恰恰是最不该长的那份文件；做成纯函数后，规则本身能被单测钉住
 * （同一份输入永远落到同一屏），不必启动整个壳去验。
 */

/**
 * 通知里携带的跳转意图：**直接复用平台契约的类型**，不在壳里复述一遍。
 * 复述过一次的代价很大：契约新增字段（`settingsDrawer`）而副本没加，消费者写了也到不了。
 */
import type { NotificationDeeplink } from '@platform/notifications/contracts/notificationContracts'
export type { NotificationDeeplink }

/**
 * resolver 只读这几个字段：用 `Pick` 从平台契约取，**不复制字段形状**。
 * 契约新增一个落点字段时这里加一个名字即可，不会出现「契约有、壳里副本没有」的漂移。
 */
export type NotificationDeeplinkNavigationFields = Pick<
  NotificationDeeplink,
  'settingsSectionId' | 'pageId' | 'productId' | 'entityType' | 'entityId' | 'settingsDrawer'
>

/**
 * 产品 id 到一级菜单路由的映射来源。
 *
 * 暂时没有生产者发 `productId`，这一支按验收要求先删掉；保留类型是因为壳层还要把映射传进来，
 * 真有产品级通知时再加回分支并配用例——**没有生产者的跳转分支就是假指路**。
 */
/** 产品条目上的通知命名空间（缺省等于 productId）；deeplink 里的 productId 是命名空间的旧键。hidden 页不是读者可见的一级菜单页；order 是产品声明的一级菜单顺序（第一页是产品默认落点）。 */
export type ProductMenuEntry = Readonly<{ productId: string; notificationNamespace?: string; routePath: string; hidden?: true; order?: number }>

/** 一次跳转最终落到哪里；`null` 表示这个 deeplink 没有可去的地方。 */
export type NotificationNavigationTarget = Readonly<{
  navKey?: string
  settingsPanelKey?: string
  /** 落进去之后要定位的那一行（任务定义 id）。 */
  focusEntityId?: string
  /** 产品设置抽屉的落点：`navKey` 是产品页，产品页按 `productId` 过滤后打开对应菜单。 */
  settingsDrawer?: Readonly<{ productId: string; menuId: string; routePath: string }>
}>

/**
 * 实体类型到设置分区：**只放真有生产者的那几条**。
 *
 * 任务自动化面板已随旧运行时拆掉，目前没有平台实体类型有可落的面板；
 * 保留这张空表，产品面板的落点仍由产品自己给。
 *
 * **只登记平台自己的面板**：平台认识的面板在这里；产品面板的落点由产品自己给（通知数据里的
 * 目的地，或产品声明 `entityType → destination`），壳层不写产品面板 id——写一个就多一处
 * 「产品撤了注册、壳里还指着一个不存在的页」。
 *
 * 分析失败（`entityType: 'analysis-run'`）因此**没有平台面板落点**：在产品给出目的地之前，
 * 这条通知只有记录、没有跳转（功能关闭 = 不渲染、不导航），而不是先落到一个错的面板。
 */
const ENTITY_SETTINGS_PANEL: Readonly<Record<string, string>> = {}

/**
 * 产品页的 navKey **不是** manifest 里的 pageId，而是注册表里的 `routePath`
 * （`shellRegistry.ts` 给的是产品自己那条 `/sample-product/home`）。
 *
 * 早先这里有一张手写的 `PAGE_ID_TO_MENU_KEY = { '<产品页 id>': '<菜单键>' }`：键是真的，
 * 但值不是 navKey，`openTab` 会被主进程按注册表拒掉（`registration-missing`），
 * 而 `activateNavKey` 的 `.catch` 又把它吞成「侧栏高亮变了」——看起来像跳了，其实没开页。
 * 所以映射必须来自**注册表本身**，不能来自手写表。
 */
function routePathOfProduct(
  deeplink: NotificationDeeplinkNavigationFields,
  productMenuEntries: readonly ProductMenuEntry[]
): string | null {
  if (deeplink.productId === undefined) return null
  // 隐藏页（由首页能力节点打开）不是一级菜单页，不参与判定。只认可见一级页里产品声明的第一页
  // （order 最小且唯一）；没有顺序信息或并列第一时，「点哪个」是猜，猜错比不跳更糟。
  const candidates = productMenuEntries.filter(
    (entry) => entry.hidden !== true
      && (entry.productId === deeplink.productId
      || (entry.notificationNamespace ?? entry.productId) === deeplink.productId
      )
  )
  if (candidates.length === 1) return candidates[0]!.routePath
  if (candidates.length === 0) return null
  if (!candidates.every((entry) => typeof entry.order === 'number' && Number.isFinite(entry.order))) return null
  const first = Math.min(...candidates.map((entry) => entry.order as number))
  const primary = candidates.filter((entry) => entry.order === first)
  return primary.length === 1 ? primary[0]!.routePath : null
}

/**
 * 优先级是有意的：**登记过的实体 > 设置分区 > 页面 > 产品**。
 *
 * 一条通知最多带一个真跳转，但载荷可能同时带产品 id 与设置分区（例如「某来源连续失败」）：
 * 这时应当落到设置里的那个分区，而不是产品的首页——读者点它是因为有事要处理。
 *
 * **为什么实体能压过分区**（2026-11-06）：分区名会过时。产品把自己的设置分区改名、拆页之后，
 * 旧的生产者仍写着旧的分区名；实体 id 是页面能真的定位到的那一条，分区只是「大概在哪一屏」。
 * 只有**在 `ENTITY_SETTINGS_PANEL` 登记过**的实体才享受这个优先级——没登记的实体
 * （例如产品来源）仍然按分区走，所以既有行为不变。
 */
export function resolveNotificationNavigation(
  deeplink: NotificationDeeplinkNavigationFields,
  productMenuEntries: readonly ProductMenuEntry[]
): NotificationNavigationTarget | null {
  // 产品自己给的抽屉落点最具体：先认它。产品没在这一版注册（没有唯一产品页可落）就不导航——
  // 不猜、也不回落到默认面板。
  if (deeplink.settingsDrawer !== undefined) {
    const routePath = routePathOfProduct({ productId: deeplink.settingsDrawer.productId }, productMenuEntries)
    if (routePath === null) return null
    return { navKey: routePath, settingsDrawer: { ...deeplink.settingsDrawer, routePath } }
  }
  // 能精确定位到某一行的实体：它自己知道自己该落在哪个面板。
  const panelFromEntity =
    deeplink.entityType === undefined ? undefined : ENTITY_SETTINGS_PANEL[deeplink.entityType]
  if (panelFromEntity !== undefined) {
    return { navKey: 'settings', settingsPanelKey: panelFromEntity, focusEntityId: focusEntityOf(deeplink) }
  }
  if (deeplink.settingsSectionId !== undefined) {
    return {
      navKey: 'settings',
      settingsPanelKey: deeplink.settingsSectionId,
      focusEntityId: focusEntityOf(deeplink)
    }
  }
  if (deeplink.pageId !== undefined) {
    // 页面 id 是产品内部的；壳层只认注册表给的 routePath，认不出就不跳。
    const routePath = routePathOfProduct(deeplink, productMenuEntries)
    return routePath === null ? null : { navKey: routePath }
  }
  return null
}

/** 只有「知道自己要去哪一行」的实体才带定位，避免所有通知都被当成行级跳转。 */
function focusEntityOf(deeplink: NotificationDeeplinkNavigationFields): string | undefined {
  if (deeplink.entityId === undefined || deeplink.entityType === undefined) return undefined
  return ENTITY_SETTINGS_PANEL[deeplink.entityType] === undefined ? undefined : deeplink.entityId
}
