/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 「上次应用了什么」的快照与比对（用户 2026-12-10：启动后自动应用，按改的东西决定要不要重置会话）。
 *
 * ## 为什么要有快照
 *
 * 今天的症状是「改完代码还要记得点一次应用，点没点还查不出来」。要自动，就必须先知道
 * **上次应用的是什么**——否则每次启动都判「变了」就会每次重置一遍，比手点更糟。
 *
 * 三份指纹，对应三种改法：
 *
 * ```
 * appliedInstructions  roleId → 人设哈希      变了：只写入，下一轮就按新文本走，不动会话
 * appliedCapabilities  roleId → 能力名数组    变了：写入 + **重置这一只**
 * appliedToolCatalog   MCP 工具清单整体哈希   变了：写入 + 重置全部角色（工具表是共用的，谁都得重读）
 * ```
 *
 * ## 首启
 *
 * 文件里没有这些字段（老安装、或者快照被写没了）→ 只写快照、**不重置**：
 * 那一刻我们并不知道「变了」，把所有会话清一遍就是灾难。日志 `snapshot-bootstrapped`。
 */

import { createHash } from 'node:crypto'

export type RosterSnapshot = {
  instructions: Record<string, string>
  capabilities: Record<string, string[]>
  toolCatalog: string
}

export type SnapshotInput = {
  /** 角色 id → 人设全文（plans 里的那些）。 */
  roleInstructions: Readonly<Record<string, string>>
  /** 角色 id → 能力名数组；没有就是空数组。 */
  roleCapabilities: Readonly<Record<string, string[]>>
  /** 当前 MCP 工具名清单（顺序无关：进来之前调用方不用排，这里会排）。 */
  toolCatalog: readonly string[]
}

export function hashOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)
}

export function computeSnapshot(input: SnapshotInput): RosterSnapshot {
  const instructions: Record<string, string> = {}
  for (const [roleId, text] of Object.entries(input.roleInstructions)) {
    instructions[roleId] = hashOf(text)
  }
  const capabilities: Record<string, string[]> = {}
  for (const [roleId, names] of Object.entries(input.roleCapabilities)) {
    capabilities[roleId] = [...names].sort()
  }
  return {
    instructions,
    capabilities,
    toolCatalog: hashOf([...input.toolCatalog].sort().join('\n'))
  }
}

export type SnapshotDiff = {
  /** 只写了人设的角色。 */
  instructionsChanged: string[]
  /** 能力集合变了的角色（就地重新挂技能，不动会话）。 */
  capabilitiesChanged: string[]
  /** 工具清单整体变了。 */
  toolCatalogChanged: boolean
  isClean: boolean
}

/**
 * 比对快照。`next` 里出现过、`prev` 里没有的角色（新角色）算「人设变了」。
 *
 * **这里不产出「要重置的角色」**（用户 2026-12-13：重置整个删掉，只允许启动换段）。
 * 能力/工具表变了就地重新挂技能、写新的人设文本，会话一律不动。
 */
export function diffSnapshot(prev: RosterSnapshot, next: RosterSnapshot): SnapshotDiff {
  const instructionsChanged: string[] = []
  const capabilitiesChanged: string[] = []

  for (const [roleId, hash] of Object.entries(next.instructions)) {
    if (prev.instructions[roleId] !== hash) instructionsChanged.push(roleId)
  }
  for (const [roleId, names] of Object.entries(next.capabilities)) {
    const before = prev.capabilities[roleId] ?? []
    const same = before.length === names.length && before.every((name, index) => name === names[index])
    if (!same) capabilitiesChanged.push(roleId)
  }

  const toolCatalogChanged = prev.toolCatalog !== next.toolCatalog

  return {
    instructionsChanged,
    capabilitiesChanged,
    toolCatalogChanged,
    isClean: instructionsChanged.length === 0 && capabilitiesChanged.length === 0 && !toolCatalogChanged
  }
}
