/**
 * 各能力主代理人的工作记录（殿）声明汇总（生成物 `capabilities/generated/capabilityWorkLogActors.ts`）：
 * 声明数据在各自能力包，平台只做装配注册与按 actorKey 取登记。
 *
 * 模块求值时注册一次（纯内存写、无 I/O）；未注册的 actor 仍可写，只是读侧走缺省渲染。
 */
import { capabilityWorkLogActorDeclarations as generated } from '@capabilities/generated/capabilityWorkLogActors'

import { actorDeclarationOf, registerActorDeclarations } from './actorDeclarations'
import type { WorkLogActorDeclaration } from './workLog'

/** 各能力包声明的主代理人列表，顺序即殿里的十二格（由生成器按主代理人 order 排序）。 */
export const capabilityWorkLogActorDeclarations: readonly WorkLogActorDeclaration[] = generated

export function ensureCapabilityWorkLogActorDeclarations(): void {
  const first = generated[0]
  if (first !== undefined && actorDeclarationOf(first.actorKey) === undefined) {
    registerActorDeclarations(generated)
  }
}

ensureCapabilityWorkLogActorDeclarations()

/** 按 actorKey 取登记（先确保装配期已注册）；取不到就抛。 */
export function capabilityWorkLogActorOf(actorKey: string): WorkLogActorDeclaration {
  ensureCapabilityWorkLogActorDeclarations()
  const declaration = actorDeclarationOf(actorKey)
  if (declaration === undefined) throw new Error(`work-log-actor-unknown: ${actorKey}`)
  return declaration
}
