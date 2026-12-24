/**
 * 辰龙 · 事件交易三个分析档（辰龙技术契约 §9.3 / §9.8 B3）。
 *
 * 一次事件三个相位各是一个档：发布前预案（plan）、发布后结论（call）、到期复盘（review）。
 * 共用一份 skill（`event-trade-strategy`）；题面与输出契约不同，各自一个 profile id。
 * 旧 `ust-rates` 档不动——它随 D8 退役，历史运行读侧仍要认得它。
 */
import type { AnalysisProfileDeclaration } from '@platform/ai/analysis-run/contracts/hooks'
import { EVENT_TRADE_TRIGGER_KEYS, eventTradePhaseOfTriggerKey } from '../contracts/analysisTrigger'

export const EVENT_TRADE_SKILL_VERSION = 'event-trade-strategy-skill-v1'

export type EventTradeProfileKind = 'plan' | 'conclusion' | 'review'

export type EventTradeProfile = Readonly<{
  id: 'event-trade-plan' | 'event-trade-call' | 'event-trade-review'
  kind: EventTradeProfileKind
  triggerKey: string
  promptVersion: string
}>

export const eventTradeProfiles: readonly EventTradeProfile[] = Object.freeze([
  Object.freeze({
    id: 'event-trade-plan',
    kind: 'plan',
    triggerKey: EVENT_TRADE_TRIGGER_KEYS.plan,
    promptVersion: 'event-trade-plan@3'
  }),
  Object.freeze({
    id: 'event-trade-call',
    kind: 'conclusion',
    triggerKey: EVENT_TRADE_TRIGGER_KEYS.conclusion,
    promptVersion: 'event-trade-call@2'
  }),
  Object.freeze({
    id: 'event-trade-review',
    kind: 'review',
    triggerKey: EVENT_TRADE_TRIGGER_KEYS.expiryReview,
    promptVersion: 'event-trade-review@1'
  })
])

export function eventTradeProfileOfTriggerKey(triggerKey: string | undefined): EventTradeProfile | undefined {
  if (triggerKey === undefined) return undefined
  const phase = eventTradePhaseOfTriggerKey(triggerKey)
  if (phase === undefined) return undefined
  const kind: EventTradeProfileKind = phase === 'expiry-review' ? 'review' : phase
  return eventTradeProfiles.find(profile => profile.kind === kind)
}

export const eventTradeProfileDeclarations: readonly AnalysisProfileDeclaration[] = Object.freeze(
  eventTradeProfiles.map(profile => Object.freeze({
    id: profile.id,
    triggerKeys: Object.freeze([profile.triggerKey]),
    promptVersion: profile.promptVersion,
    skillVersion: EVENT_TRADE_SKILL_VERSION
  }))
)
