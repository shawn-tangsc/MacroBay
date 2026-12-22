/**
 * 足迹图与多空比这两行「显不显示」的唯一判据（用户 2026-12-07）：
 * **只有 0xRouter 有数据的地方才出现；没有 0xRouter 配置就整行不渲染。**
 *
 * 四态，顺序不能换：
 *
 * 1. **未配置**（凭据缺失 / `cexdata` 项目未开通）→ `hidden`：连行头都不出，
 *    更不留「未接入 + 去启用」的占位。读者没有这个源，那两行对他就是不存在的东西。
 * 2. **已配置但源没接上**（`readiness: 'planned'`）→ 同样 `hidden`：装了源但还没有这条数据，
 *    摆一行「未接入」等于拿一个将来时占位。
 * 3. **已接入、这次确实没有数据** → `empty`：这是「确实没有」，该显示空态。
 * 4. **已接入、读失败** → `unreadable`：这是「读不到」，该显示重试。
 *
 * 界面**不自己判有没有 token**：凭据是否存在由装配层查一次传进来，渲染层只读这个结果。
 */
export type FuturesCrowdingRowState = 'hidden' | 'loading' | 'ready' | 'empty' | 'unreadable'

/**
 * 看板上这两行**挂不挂**的唯一判据（2026-12-07 真机修正）。
 *
 * 与上面四态不是一回事：四态说的是「这一行画成什么」，这一句说的是「这一行在不在」。
 *
 * 只有读者自己的两个动作算隐藏：
 * - 把这一格关掉（`not-enabled`）；
 * - 把这个源停用（`source-disabled`）——与「未配置 0xRouter」同一语义。
 *
 * **源启用表还没读到（`source-unknown`）不是隐藏的理由。** 当天用户重启两次都看不到这两行：
 * 这一格挂的是新源，判定落在 `source-unknown`，而挂载当时只认 `read`，于是整行永远不渲染、
 * 也不发请求——一行正常的数据被一句「状态未知」判成了不存在。读不到由行内自己说，图不许消失。
 */
export function positioningFigureRowVisible(decision: import('@capabilities/shared-contracts').CellReadDecision): boolean {
  return decision.kind === 'read' || decision.kind === 'source-unknown'
}

export type FuturesCrowdingReadState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'available' }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; failureCode: string }>

export function futuresCrowdingRowState(input: Readonly<{
  /** 这一档的来源是否在注册表里被标记为可读（`planned` 不算接上）。 */
  readiness: 'live' | 'fixture-ready' | 'planned' | 'disabled'
  /** 0xRouter 的凭据是否存在——由装配层查，界面不猜。 */
  credentialConfigured: boolean
  /**
   * 设置页这一格的开关（`cellId = positioning:<cellKey>`）。`false` = 读者关掉了它：
   * 与 `hidden` 同一语义——整行不渲染、零请求，不许留「开着但没数据」的空壳。
   */
  cellEnabled?: boolean
  /** 已经发出的那次读取；没发就是 `loading`（但前置不满足时永远不会发）。 */
  read?: FuturesCrowdingReadState
}>): FuturesCrowdingRowState {
  if (!input.credentialConfigured) return 'hidden'
  if (input.cellEnabled === false) return 'hidden'
  if (input.readiness === 'planned' || input.readiness === 'disabled') return 'hidden'
  const read = input.read ?? { state: 'loading' as const }
  if (read.state === 'loading') return 'loading'
  if (read.state === 'available') return 'ready'
  if (read.state === 'empty') return 'empty'
  return 'unreadable'
}

/** 这一行到底渲不渲染——`hidden` 是**不进渲染树**，不是 `display: none`。 */
export function rendersFuturesCrowdingRow(state: FuturesCrowdingRowState): boolean {
  return state !== 'hidden'
}

/** 前置不满足时一次请求都不许发：查询层先问这一句。 */
export function mayQueryFuturesCrowding(input: Readonly<{
  readiness: 'live' | 'fixture-ready' | 'planned' | 'disabled'
  credentialConfigured: boolean
  /** 设置页这一格的开关：关掉就一次请求都不发。 */
  cellEnabled?: boolean
}>): boolean {
  if (input.cellEnabled === false) return false
  return input.credentialConfigured && (input.readiness === 'live' || input.readiness === 'fixture-ready')
}
