import { agentRoles } from './agentRoles'

/**
 * 分析运行该交给哪个 DSH 生肖 bot 写（用户 2026-12-06：把「AI 分析」按模块拆到预制的生肖 bot 上）。
 *
 * **不另写第二份映射**：角色表 `agentRoles` 是唯一真源，这里只负责把「这次运行的触发键」
 * 认成表里的某一枚，再把该行的 `zodiacKey` / `agentId` 交出去。认不出来就返回 undefined——
 * 调用方据此落具名原因，不许拿「默认那个 bot」顶上（那会让读者看到别人的署名）。
 *
 * 现在只认已切换的一档：定时盘口 `schedule.<slot>.open` → 酉鸡（`scheduledOpen`）。
 * 其余模块按 Chief 给的顺序逐个加，每加一个都要有「认得出/认不出」两条用例。
 */
export type DshAnalysisRole = Readonly<{ zodiacKey: string; agentId: string; skillId?: string }>

const ROLE_BY_ZODIAC_KEY = new Map(agentRoles.map((role) => [role.zodiacKey, role]))

function roleOf(zodiacKey: string): DshAnalysisRole | undefined {
  const role = ROLE_BY_ZODIAC_KEY.get(zodiacKey)
  if (role === undefined) return undefined
  return { zodiacKey: role.zodiacKey, agentId: role.agentId, ...(role.skillId === undefined ? {} : { skillId: role.skillId }) }
}

/** 触发键 → 写着落款的那一枚生肖。只认精确键族，不猜来源。 */
export function dshAnalysisRoleForTrigger(triggerKey: string | undefined): DshAnalysisRole | undefined {
  if (triggerKey === undefined) return undefined
  const key = triggerKey.trim()
  if (key === '') return undefined
  // 定时盘口：三条精确键（schedule.asia.open / schedule.europe.open / schedule.us.open）。
  if (key === 'schedule.asia.open' || key === 'schedule.europe.open' || key === 'schedule.us.open') {
    return roleOf('scheduledOpen')
  }
  return undefined
}
