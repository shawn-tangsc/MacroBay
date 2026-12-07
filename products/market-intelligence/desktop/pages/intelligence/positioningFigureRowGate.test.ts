import { describe, expect, it } from 'vitest'

import { dashboardFeedStatusPublicPolicy } from '../../../contracts/macro/dashboardFeedStatusContracts'
import { decideCellRead, dashboardCellId } from './dashboardCellEnabled'
import { mayQueryFuturesCrowding, positioningFigureRowVisible } from './futuresCrowdingRowState'

/**
 * 看板上这两行「在不在」的判据（2026-12-07 真机）。
 *
 * 用户重启两次都看不到图。真因不是注册表、也不是提示信号：
 * 挂载读的是**看板状态条那份写死的源清单**（`dashboardFeedStatusPublicPolicy.sourceIds`），
 * 而两条新源不在里面 —— 于是每一格的判定恒为 `source-unknown`，
 * 挂载当时又只认 `read`，两行就永远不渲染、一次请求也不发。
 *
 * 这一组钉三件事：
 * 1. 状态条清单里**没有**这两个源时，两行照样在渲染树里（读不到由行内说，图不许消失）；
 * 2. 清单补齐后，同一格判定出 `read`（这一条撤掉清单补丁就会红——它就是补丁的守卫）；
 * 3. 读者把这一格关掉才是真隐藏，且零请求。
 */
const cell = dashboardCellId('positioning', '多空比')

/** 旧白名单形状：只有状态条原来那批源，两条新源不在其中。 */
const legacySources = Object.fromEntries(
  dashboardFeedStatusPublicPolicy.sourceIds
    .filter((sourceId) => sourceId !== '0xrouter-futures-long-short-ratio' && sourceId !== '0xrouter-futures-liquidation-map')
    .map((sourceId) => [sourceId, true])
)

/** 补齐后的形状：清单里每一条都启用。 */
const completeSources = Object.fromEntries(dashboardFeedStatusPublicPolicy.sourceIds.map((sourceId) => [sourceId, true]))

describe('持仓卡两行的挂载判据', () => {
  it('状态条清单里没有这两个源时，两行仍在渲染树里（重启两次看不到图的真因）', () => {
    const decision = decideCellRead({ moduleId: 'positioning', cellKey: '多空比', cells: {}, selections: {}, sources: legacySources })
    expect(decision).toEqual({ kind: 'source-unknown', sourceId: '0xrouter-futures-long-short-ratio' })
    expect(positioningFigureRowVisible(decision)).toBe(true)
  })

  it('源启用表整份还没读到（undefined）时同样不隐藏', () => {
    const decision = decideCellRead({ moduleId: 'positioning', cellKey: '多空比', cells: {}, selections: {}, sources: undefined })
    expect(positioningFigureRowVisible(decision)).toBe(true)
  })

  it('清单补齐后同一格判定出 read——撤掉清单补丁这一条必须红', () => {
    const decision = decideCellRead({ moduleId: 'positioning', cellKey: '多空比', cells: {}, selections: {}, sources: completeSources })
    expect(decision).toEqual({ kind: 'read', sourceId: '0xrouter-futures-long-short-ratio', explicit: false })
    expect(positioningFigureRowVisible(decision)).toBe(true)
  })

  it('读者关掉这一格：整行不渲染，且零请求', () => {
    const decision = decideCellRead({
      moduleId: 'positioning', cellKey: '多空比', cells: { [cell]: false }, selections: {}, sources: completeSources
    })
    expect(decision.kind).toBe('not-enabled')
    expect(positioningFigureRowVisible(decision)).toBe(false)
    expect(mayQueryFuturesCrowding({ readiness: 'live', credentialConfigured: true, cellEnabled: false })).toBe(false)
    // 开着才是原来的判定：源接上、凭据在，就该去读。
    expect(mayQueryFuturesCrowding({ readiness: 'live', credentialConfigured: true, cellEnabled: true })).toBe(true)
  })

  it('读者停用这个源：与「未配置 0xRouter」同一语义，整行不渲染', () => {
    const decision = decideCellRead({
      moduleId: 'positioning', cellKey: '多空比', cells: {}, selections: {},
      sources: { ...completeSources, '0xrouter-futures-long-short-ratio': false }
    })
    expect(decision.kind).toBe('source-disabled')
    expect(positioningFigureRowVisible(decision)).toBe(false)
  })
})
