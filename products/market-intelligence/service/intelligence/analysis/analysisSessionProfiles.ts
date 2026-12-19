import type { SessionOpenQuestionId } from './analysisSessionDialoguePrototype'
import { analysisTriggerSourcePolicy } from './analysisTriggerSourcePolicy'
import { capitalQuietProfile } from './analysisSessionCapitalQuietProfile'
import { sessionOpenProfile } from './analysisSessionProfiles.sessionOpen'
import { calendarEventProfile } from './analysisSessionProfiles.calendar'
import { ustRatesProfile } from './analysisSessionProfiles.ustRates'
import { marketStateProfile } from './analysisSessionProfiles.marketState'
import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import { capitalProfile } from './analysisSessionProfiles.capital'
import { fearGreedProfile } from './analysisSessionProfiles.fearGreed'
import { positioningProfile } from './analysisSessionProfiles.positioning'

// 一档一个文件（2026-12-09 拆分）：主文件只做聚合与导出，各档归各自的文件改。
export { sessionOpenProfile, calendarEventProfile, ustRatesProfile, marketStateProfile, marketStateWeeklyProfile, capitalProfile, fearGreedProfile, positioningProfile }
export { CALENDAR_QUESTION_FAMILIES } from './analysisSessionProfiles.calendar'

/**
 * 多轮问答按档位**参数化**（用户 2026-12-06 23:0x）：酉鸡（盘口）、辰龙（发布解读）、
 * 子鼠（市场状态）……以后还有虎/羊/狗，**每档只加一份配置，不复制一套代码**。
 *
 * 一份配置回答五件事：
 * 1. 问题列表（每问带形状与是否骨架）；
 * 2. 每问只带哪些读数（metric 白名单；空数组＝这一问不带新数据）；
 * 3. 四段怎么落到 `sessionNarrative`（哪个问题进哪一段、显示用哪套标题）；
 * 4. 动作段与芯片分别对应哪一问；
 * 5. 时间轴那一行取哪一句（本版取第 1 问首句 + 芯片，与盘口一致）。
 */
import type { SessionProfile, SessionProfileId } from '@capabilities/shared-contracts'
export type { SessionProfile, SessionProfileId, SessionQuestionFamily, SessionQuestionSpec } from '@capabilities/shared-contracts'

/**
 * 盘口每一问要的是哪一族读数：切出 0 条时写**具名缺口**、不空手问模型（Chief 2026-12-09 第 7 条）。
 *
 * **只给真的带读数的三问**：`plan` / `chip` 的白名单是空数组——给它们族名会让运行时每次都判
 * 「这一问一条都没读到」，于是永远写缺口、永不调模型（这条坑 2026-12-06 踩过）。
 */
export const SESSION_PROFILES: Readonly<Record<SessionProfileId, SessionProfile>> = Object.freeze({
  'session-open': sessionOpenProfile,
  'calendar-event': calendarEventProfile,
  'ust-rates': ustRatesProfile,
  'market-state': marketStateProfile,
  'market-state-weekly': marketStateWeeklyProfile,
  capital: capitalProfile,
  'capital-quiet': capitalQuietProfile,
  'fear-greed': fearGreedProfile,
  positioning: positioningProfile
})

/** 一键取配置：认不出就落盘口那套（调用方负责在此之前按角色判断）。 */
export function sessionProfileOf(id: SessionProfileId | undefined): SessionProfile {
  return id === undefined ? sessionOpenProfile : SESSION_PROFILES[id]
}

/** 生肖档 → 用哪一份配置（认不出返回 undefined，调用方据此不走多轮）。 */
export function sessionProfileIdOf(zodiacKey: string | undefined): SessionProfileId | undefined {
  if (zodiacKey === 'scheduledOpen') return 'session-open'
  if (zodiacKey === 'macro-calendar') return 'calendar-event'
  /**
   * 日历发布解读 2026-12-10 起写作者是**丑牛**（`analysisDshRoles` 里 `'macro-calendar'` 指向
   * `calendarBroadcast`），而这里只认旧名 `macro-calendar`：于是日历发布落不进发布解读档，
   * 退回大 JSON 一次调用——七问对话形同没接（`analysisOrchestrator.test.ts` 那条 TypeError 就是它）。
   */
  if (zodiacKey === 'calendarBroadcast') return 'calendar-event'
  if (zodiacKey === 'ust-rates') return 'ust-rates'
  if (zodiacKey === 'market-state') return 'market-state'
  // 未羊：资金面（稳定币＋ETF 净流两个模块 id 同一只羊，读的是同一份资金面快照）。
  if (zodiacKey === 'capital') return 'capital'
  // 寅虎：恐惧贪婪（指数与期权偏斜）。
  if (zodiacKey === 'fear-greed') return 'fear-greed'
  // 戌狗：永续持仓与资金费率（两个模块 id 同一只狗）。
  if (zodiacKey === 'open-interest') return 'positioning'
  return undefined
}

/**
 * 周档的触发键前缀（技术方案 184 §1.2）：`market-state.weekly.<ISO-8601 周>`。
 *
 * 周档跑在**同一只子鼠**的名下（`zodiacKey === 'market-state'`），光按生肖认不出它，
 * 所以只能按触发键前缀分档。前缀写成常量导出一次：作业侧拼键、编排器认键都读它，
 * 免得两边各写一个字符串、哪天改一处另一处静默不匹配（那正是「跑了但换了题面」的样子）。
 */
export const MARKET_STATE_WEEKLY_TRIGGER_PREFIX = analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix

/**
 * 一次运行该用哪一档配置：**触发键优先，生肖兜底**。
 *
 * 为什么要有这一层：盘口/发布/周档是三种问题，但它们可能落在同一个生肖名下。只看生肖，
 * 周档会拿到盘中那六个问题（问「这一拍谁在动」）；只看触发键，模块信号那批又全认不出来。
 *
 * 已有两条按触发键分档的先例（`signal.ust-rates.*` 走曲线那档、盘口手动那批走盘口那档），
 * 这里把口径收成一处，编排器只调这一个函数。
 */
export function sessionProfileIdForRun(
  input: Readonly<{ triggerKey?: string | undefined; zodiacKey?: string | undefined }>
): SessionProfileId | undefined {
  const key = input.triggerKey ?? ''
  if (key.startsWith('signal.ust-rates.')) return 'ust-rates'
  if (key.startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX)) return 'market-state-weekly'
  return sessionProfileIdOf(input.zodiacKey)
}
