import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { isMacroResearchAnalysisTrigger } from '@capabilities/macro-research/browser'

/**
 * 分析运行该交给哪个 DSH 生肖 bot 写（用户 2026-12-06：把「AI 分析」按模块拆到预制的生肖 bot 上）。
 *
 * **不另写第二份映射**：角色表 `agentRoles` 是唯一真源，这里只负责把「这次运行的触发键」
 * 认成表里的某一枚，再把该行的 `zodiacKey` / `agentId` 交出去。认不出来就返回 undefined——
 * 调用方据此落具名原因，不许拿「默认那个 bot」顶上（那会让读者看到别人的署名）。
 *
 * 现在只认两档：
 * - 定时盘口 `schedule.<slot>.open`（与无模块的「立即分析」）→ 酉鸡（`scheduledOpen`）；
 * - 日历发布解读 → 丑牛（`calendarBroadcast`，2026-12-10 从辰龙移交；美债利率那两条仍在辰龙）。
 * 其余模块按 Chief 给的顺序逐个加，每加一个都要有「认得出/认不出」两条用例。
 */
export type DshAnalysisRole = Readonly<{ zodiacKey: string; agentId: string; skillIds?: readonly string[] }>

/**
 * 已经切到生肖 bot 的档位（装配处照这张表逐个登记，守卫按 MODULE_ZODIAC 派生断言，不手抄第二份）。
 */
export const DSH_AUTHOR_ZODIAC_KEYS = Object.freeze([
  'market-state',
  'calendarBroadcast',
  'fear-greed',
  'macro-calendar',
  'capital',
  'news-sentiment',
  'scheduledOpen',
  'open-interest'
] as const)

const ROLE_BY_ZODIAC_KEY = new Map(agentRoles.map((role) => [role.zodiacKey, role]))

function roleOf(zodiacKey: string): DshAnalysisRole | undefined {
  const role = ROLE_BY_ZODIAC_KEY.get(zodiacKey)
  if (role === undefined) return undefined
  return { zodiacKey: role.zodiacKey, agentId: role.agentId, ...(role.skillIds.length === 0 ? {} : { skillIds: [...role.skillIds] }) }
}

/**
 * 按角色键取这一枚（给登记点用：作者要按角色各建一枚，运行时各解各的）。
 * 角色表里没有这枚就返回 undefined——登记点据此不登记，而不是拿别的 bot 顶上。
 */
export function dshAnalysisRoleForZodiacKey(zodiacKey: string): DshAnalysisRole | undefined {
  return roleOf(zodiacKey)
}

/**
 * 触发键 → 写着落款的那一枚生肖。**只认精确键**，不猜来源、不放宽成前缀。
 *
 * `moduleId` 是这次运行自己的模块身份（读者重跑会带上被重跑那一条的模块）：重跑某条已有结论时，
 * 正文应跟随那一条的生肖，而不是一律落到盘口那只——所以「带 moduleId 的 manual」这里不接管。
 */
export function dshAnalysisRoleForTrigger(
  triggerKey: string | undefined,
  moduleId?: string | null
): DshAnalysisRole | undefined {
  if (triggerKey === undefined) return undefined
  const key = triggerKey.trim()
  if (key === '') return undefined
  // 定时盘口：三条精确键（schedule.asia.open / schedule.europe.open / schedule.us.open）。
  if (key === 'schedule.asia.open' || key === 'schedule.europe.open' || key === 'schedule.us.open') {
    return roleOf('scheduledOpen')
  }
  // 「立即分析」按钮（用户 2026-12-06）：读者主动跑一次，酉鸡写。
  // `news.manual` 不在这一档——那是舆情按条解读，归申猴那条线。
  if ((key === 'manual.refresh' || key === 'manual.initial') && (moduleId === undefined || moduleId === null || moduleId === '')) {
    return roleOf('scheduledOpen')
  }
  // 日历发布解读（丑牛，2026-12-10 由辰龙改名）：两条精确触发键，以及「这一条运行自己的模块就是
  // macro-calendar」——后者覆盖读者重跑，重跑一条日历发布仍由丑牛写，不落回产品侧作者。
  if (key === 'signal.macro-calendar.release-initial' || key === 'signal.macro-calendar.release-review') {
    return roleOf(MODULE_ZODIAC['macro-calendar']!)
  }
  // 每日兜底 / 国债与利率路径 / 重跑 ust-rates：都归辰龙；判据由 macro-research 持有。
  if (isMacroResearchAnalysisTrigger(key, moduleId)) return roleOf('macro-calendar')
  // 日历发布（含重跑）归丑牛。
  if (moduleId === 'macro-calendar') return roleOf(MODULE_ZODIAC['macro-calendar']!)
  // 模块信号：`signal.<moduleId>.*` 的第二段是闭集里的模块 id（架构师 2026-11-30 的三条精确规则之一），
  // 拿它查同一张角色表；认不出就返回 undefined，不许拿默认那个 bot 顶上。
  const signalModule = key.startsWith('signal.') ? key.split('.')[1] : undefined
  if (signalModule !== undefined && MODULE_ZODIAC[signalModule] !== undefined) {
    return roleOf(MODULE_ZODIAC[signalModule])
  }
  // 读者重跑：跟随被重跑那条的模块（用户 2026-12-06 23:0x）。
  if (typeof moduleId === 'string' && MODULE_ZODIAC[moduleId] !== undefined) return roleOf(MODULE_ZODIAC[moduleId])
  return undefined
}

/**
 * 模块 → 写着落款的那一枚生肖（用户 2026-12-06 23:0x：各档都切到自己的 agent）。
 * 键是模块闭集里的 id；值是该模块在角色表里的 `zodiacKey`。
 *
 * 导出是给登记守卫用的：能路由到模块的每一枚生肖都必须登记成 DSH 作者，
 * 少一档的表现是「回落产品侧作者 → 对话引擎报 `text-invoker-missing`」（2026-12-07 真机）。
 */
export const MODULE_ZODIAC: Readonly<Record<string, string>> = Object.freeze({
  'market-state': 'market-state',
  /**
   * 日历发布解读归丑牛（用户 2026-12 定、Chief 2026-12-10 派）：丑牛从播报员变成「维护员 + 解读员」，
   * 它有自己的宏观发布解读 skill；辰龙在这条链上不再被调用。
   *
   * 用显式表项而不是「同名推断」：丑牛的角色键是 `calendarBroadcast`，与模块 id 不同名——
   * 靠猜会静默落回产品侧作者。
   */
  'macro-calendar': 'calendarBroadcast',
  'fear-greed': 'fear-greed',
  capital: 'capital',
  // ETF 净流并入资金面（同未羊）：模块 id 各自独立，但落款是同一只。
  'etf-flows': 'capital',
  'open-interest': 'open-interest',
  // 资金费率并入永续持仓（同戌狗）：同上，id 独立、落款同一只。
  'funding-rate': 'open-interest',
  'news-sentiment': 'news-sentiment'
})
