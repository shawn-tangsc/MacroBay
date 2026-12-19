/**
 * 十二生肖的工作记录（殿）声明装配处（C8）：**产品只做装配注册**，声明本体在各自能力包的
 * `workLogActorDeclaration.ts`，经包的数据入口导出；产品侧不再维护第二份总表。
 *
 * 模块求值时注册一次（纯内存写、无 I/O）；未注册的 actor 仍可写，只是读侧走缺省渲染。
 */
import {
  actorDeclarationOf,
  registerActorDeclarations,
  type WorkLogActorDeclaration
} from '@platform/agent-hall'

import { marketWatchActorDeclaration } from '@capabilities/market-watch/capability.manifest'
import { eventWatchActorDeclaration } from '@capabilities/event-watch/capability.manifest'
import { sentimentActorDeclaration } from '@capabilities/sentiment/capability.manifest'
import { briefingActorDeclaration } from '@capabilities/briefing/capability.manifest'
import { macroResearchActorDeclaration } from '@capabilities/macro-research/capability.manifest'
import { snakeActorDeclaration } from '@capabilities/we-media/capability.manifest'
import { retrospectActorDeclaration } from '@capabilities/retrospect/capability.manifest'
import { fundsLedgerActorDeclaration } from '@capabilities/funds-ledger/capability.manifest'
import { intelligenceActorDeclaration } from '@capabilities/intelligence/capability.manifest'
import { roosterActorDeclaration } from '@capabilities/market-open/capability.manifest'
import { derivativesActorDeclaration } from '@capabilities/derivatives/capability.manifest'
import { tradingDeskActorDeclaration } from '@capabilities/trading-desk/capability.manifest'

/** 十二只主代理人的声明，顺序即殿里的十二格。 */
export const productWorkLogActorDeclarations: readonly WorkLogActorDeclaration[] = Object.freeze([
  marketWatchActorDeclaration,
  eventWatchActorDeclaration,
  sentimentActorDeclaration,
  briefingActorDeclaration,
  macroResearchActorDeclaration,
  snakeActorDeclaration,
  retrospectActorDeclaration,
  fundsLedgerActorDeclaration,
  intelligenceActorDeclaration,
  roosterActorDeclaration,
  derivativesActorDeclaration,
  tradingDeskActorDeclaration
])

export function ensureProductWorkLogActorDeclarations(): void {
  if (actorDeclarationOf('zodiac-rat') === undefined) {
    registerActorDeclarations(productWorkLogActorDeclarations)
  }
}

ensureProductWorkLogActorDeclarations()

/** 按 actorKey 取登记（先确保装配期已注册）；取不到就抛，错误码与旧表一致。 */
export function productWorkLogActorOf(actorKey: string): WorkLogActorDeclaration {
  ensureProductWorkLogActorDeclarations()
  const declaration = actorDeclarationOf(actorKey)
  if (declaration === undefined) throw new Error(`work-log-actor-unknown: ${actorKey}`)
  return declaration
}
