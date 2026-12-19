/**
 * 十二生肖人设的**产品侧派生视图**（C8）：每只的人设与结构化身份由所属能力包
 * `agents/persona.ts` 携带并随包入口导出；这里只按旧顺序聚合，供产品测试/构建脚本使用，不含第二份数据。
 */
import type { CapabilityAgentPersona } from '@capabilities/shared-contracts'
import { briefingPersona } from '@capabilities/briefing/capability.manifest'
import { derivativesPersona } from '@capabilities/derivatives/capability.manifest'
import { eventWatchPersona } from '@capabilities/event-watch/capability.manifest'
import { fundsLedgerPersona } from '@capabilities/funds-ledger/capability.manifest'
import { intelligencePersona } from '@capabilities/intelligence/capability.manifest'
import { macroResearchPersona } from '@capabilities/macro-research/capability.manifest'
import { marketOpenPersona } from '@capabilities/market-open/capability.manifest'
import { marketWatchPersona } from '@capabilities/market-watch/capability.manifest'
import { retrospectPersona } from '@capabilities/retrospect/capability.manifest'
import { sentimentPersona } from '@capabilities/sentiment/capability.manifest'
import { tradingDeskPersona } from '@capabilities/trading-desk/capability.manifest'
import { weMediaPersona } from '@capabilities/we-media/capability.manifest'

export type ZodiacPersonaEntry = CapabilityAgentPersona

export const TONE_SCOPE_RULE =
  '写手写文章时按自己博主的人设口气与口头禅来：脏话一两处到位、骂事与做错事那方，不骂读者、不人身攻击、不歧视，'
  + '不改结构、数字与判据；其余时候（对话、协调、素材、选题、审稿、记录）照各自 skill 与正常口吻，粗话不入。'
  + '干净利落：不绕弯、不铺垫、不啰嗦、不堆形容词。'

export const ZODIAC_PERSONAS: readonly ZodiacPersonaEntry[] = Object.freeze([
  marketWatchPersona,
  eventWatchPersona,
  sentimentPersona,
  briefingPersona,
  macroResearchPersona,
  weMediaPersona,
  retrospectPersona,
  fundsLedgerPersona,
  intelligencePersona,
  marketOpenPersona,
  derivativesPersona,
  tradingDeskPersona
])

const BY_AGENT_ID = new Map(ZODIAC_PERSONAS.map((entry) => [entry.agentId, entry]))

export function zodiacPersonaEntry(agentId: string): ZodiacPersonaEntry | undefined {
  return BY_AGENT_ID.get(agentId)
}

/** 取某一语的人设正文；表里没有这一只就返回 undefined（调用方退回旧那句，不编一段）。 */
export function zodiacPersonaText(agentId: string, language: 'zh-CN' | 'en-US'): string | undefined {
  const entry = BY_AGENT_ID.get(agentId)
  if (entry === undefined) return undefined
  return language === 'en-US' ? entry.en : entry.zh
}
