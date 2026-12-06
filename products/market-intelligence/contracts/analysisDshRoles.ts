import { agentRoles } from './agentRoles'

/**
 * 分析运行该交给哪个 DSH 生肖 bot 写（用户 2026-12-06：把「AI 分析」按模块拆到预制的生肖 bot 上）。
 *
 * **不另写第二份映射**：角色表 `agentRoles` 是唯一真源，这里只负责把「这次运行的触发键」
 * 认成表里的某一枚，再把该行的 `zodiacKey` / `agentId` 交出去。认不出来就返回 undefined——
 * 调用方据此落具名原因，不许拿「默认那个 bot」顶上（那会让读者看到别人的署名）。
 *
 * 现在只认两档：
 * - 定时盘口 `schedule.<slot>.open`（与无模块的「立即分析」）→ 酉鸡（`scheduledOpen`）；
 * - 日历发布解读 → 辰龙（`macro-calendar`，含美债利率那条，用户 2026-12-06 22:2x）。
 * 其余模块按 Chief 给的顺序逐个加，每加一个都要有「认得出/认不出」两条用例。
 */
export type DshAnalysisRole = Readonly<{ zodiacKey: string; agentId: string; skillId?: string }>

const ROLE_BY_ZODIAC_KEY = new Map(agentRoles.map((role) => [role.zodiacKey, role]))

function roleOf(zodiacKey: string): DshAnalysisRole | undefined {
  const role = ROLE_BY_ZODIAC_KEY.get(zodiacKey)
  if (role === undefined) return undefined
  return { zodiacKey: role.zodiacKey, agentId: role.agentId, ...(role.skillId === undefined ? {} : { skillId: role.skillId }) }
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
  // 日历发布解读（辰龙）：两条精确触发键，以及「这一条运行自己的模块就是 macro-calendar / ust-rates」。
  // 后者覆盖读者重跑：重跑一条日历发布，正文应仍由辰龙写，不落回产品侧作者。
  if (key === 'signal.macro-calendar.release-initial' || key === 'signal.macro-calendar.release-review') {
    return roleOf('macro-calendar')
  }
  if (moduleId === 'macro-calendar' || moduleId === 'ust-rates') return roleOf('macro-calendar')
  return undefined
}
