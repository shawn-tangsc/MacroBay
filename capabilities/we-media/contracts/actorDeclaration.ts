import { actorDeclarationOf, type WorkLogActorDeclaration } from '@platform/agent-hall'

/**
 * 按 actorKey 取工作记录的声明（2026-12-18 W2b）。
 *
 * 为什么不再读产品那张 `workLogActors` 表：能力层不许 import 产品契约。声明本身在装配期由
 * `registerActorDeclarations(workLogActors)` 注册进 `@platform/agent-hall`，这里从平台取。
 *
 * 取不到就抛——与迁移前同一个错误码（`work-log-actor-unknown: <key>`）：调用方与日志口径不变，
 * 只是「查哪张表」换成了平台注册表。**不回落缺省声明**：缺声明是装配问题，不许静默画成一个人。
 */
export function postWorkLogActorOf(actorKey: string): WorkLogActorDeclaration {
  const declaration = actorDeclarationOf(actorKey)
  if (declaration === undefined) throw new Error(`work-log-actor-unknown: ${actorKey}`)
  return declaration
}
