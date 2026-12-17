/**
 * actor 声明注册表（**机制**，不含任何具体角色的数据）。
 *
 * 声明是「怎么渲染这份记录」的登记：字段名、缺失四态、标题键、细节指针。数据由写方在装配期注册
 * （产品现在是 `registerActorDeclarations(workLogActors)`；C8 后谁的能力谁带自己的声明）。
 * 通用层固定角色（`chief` / `channel-bot`）的声明由平台自动带上，不靠产品装配期注册。
 *
 * 两条口径（架构师 2026-12-17 §11.1.1 ①）：
 *  - **未注册不许拒写**：可写性由名册端口判（`actorRoster.ts`），声明缺失只意味着「用缺省渲染」；
 *  - **缺省渲染不猜**：没有声明时只显示行标题 + 原始字段名，不编字段说明、不补标签。
 */
import type { WorkLogActorDeclaration } from './workLog'
import { FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS } from './fixedRoleActors'

/** 没有声明时的缺省：开着、无字段、无标题键、无写点——渲染层据此只显示行标题与原始字段名。 */
export const DEFAULT_WORK_LOG_ACTOR_DECLARATION: WorkLogActorDeclaration = Object.freeze({
  actorKey: '',
  enabled: true,
  payloadSchemaVersion: 0,
  payload: Object.freeze({ fields: Object.freeze([]) }),
  writePoints: Object.freeze([]),
  eventKinds: Object.freeze([]),
  titleKeys: Object.freeze([]),
  detailRef: Object.freeze([]),
  explicitlyExcluded: '未注册声明：不记录结构、不声称号位；渲染走缺省（行标题 + 原始字段名）。'
})

const declarations = new Map<string, WorkLogActorDeclaration>()
/** 平台自带的固定角色声明：永远已登记，不随测试清空。 */
const fixedDeclarations = new Map<string, WorkLogActorDeclaration>(
  FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS.map((declaration) => [declaration.actorKey, declaration])
)

/**
 * 注册一批声明。**装配期调用一次**（纯内存写，无 I/O）：在第一次读之前即可。
 *
 * 同一个 actorKey 注册两次是装配错误（两个来源各写一份，谁赢都是偶然），直接抛。
 */
export function registerActorDeclarations(list: readonly WorkLogActorDeclaration[]): void {
  const seen = new Set<string>()
  for (const declaration of list) {
    if (typeof declaration.actorKey !== 'string' || declaration.actorKey.trim() === '') {
      throw new Error('actor declaration requires a non-empty actorKey')
    }
    if (seen.has(declaration.actorKey) || declarations.has(declaration.actorKey) || fixedDeclarations.has(declaration.actorKey)) {
      throw new Error(`duplicate actor declaration: ${declaration.actorKey}`)
    }
    seen.add(declaration.actorKey)
  }
  for (const declaration of list) declarations.set(declaration.actorKey, declaration)
}

/** 该 actor 的声明；没有就 `undefined`（调用方走缺省渲染，不要自己编一份）。 */
export function actorDeclarationOf(actorKey: string): WorkLogActorDeclaration | undefined {
  return declarations.get(actorKey) ?? fixedDeclarations.get(actorKey)
}

/** 全部已注册声明（读侧投影给渲染层用；顺序按注册顺序）。 */
export function allActorDeclarations(): readonly WorkLogActorDeclaration[] {
  return Object.freeze([...declarations.values(), ...fixedDeclarations.values()])
}

/** 渲染用：有声明用声明，没有就用缺省（`actorKey` 填上，方便读侧知道这是谁）。 */
export function renderableDeclarationOf(actorKey: string): WorkLogActorDeclaration {
  const declared = declarations.get(actorKey) ?? fixedDeclarations.get(actorKey)
  if (declared !== undefined) return declared
  return Object.freeze({ ...DEFAULT_WORK_LOG_ACTOR_DECLARATION, actorKey })
}

/** 仅供测试：清空装配期注册的声明（模块级状态，用例之间必须互不污染；平台固定角色声明保留）。 */
export function resetActorDeclarationsForTests(): void {
  declarations.clear()
}
