import { useEffect, useRef, useState } from 'react'

import type { CrossAssetStatusId } from '../../features/industry/cross-asset/crossAssetStatusRegistry'
import { DASHBOARD_SOURCE_MODULES, cellIdOf } from '../../settings/intelligence-sources/dashboardSourceModules'
import { subscribeSettingsRevision } from '../../shared/events/settingsRevision'

/**
 * 看板按「格级启用」读不读、画不画。
 *
 * 键与稳定 id 只有一处来源：`dashboardSourceModules.ts` 的 `CELL_SLUGS` / `cellIdOf`。这里**不拼
 * 字符串**，只按 `(moduleId, cellKey)` 去那张表里取——拼一个 `quotes:ndx` 出来就是第二份定义。
 *
 * 三条语义：
 * - **缺键 = 启用**：存储只回显式写过的键，没写过的格子照旧读（`isCellEnabled`）。
 * - **一格关掉 ≠ 源关掉**：同源的其它格照旧读、照旧采；只有这个格不画、不把它的读数交给卡片。
 * - **读失败 = 沿用上一次**：第一次读失败就是「全都启用」。关掉整屏比多读一格糟得多。
 */

export type CellEnabledIo = Readonly<{
  read: () => Promise<Record<string, boolean>>
  /** 每格选了哪个源；缺键 = 没选过（用默认主源）。 */
  readSelection?: () => Promise<Record<string, string>>
}>

/** 看板格 id：`(moduleId, cellKey)` 经唯一那张表换算，别处不许再拼。 */
export function dashboardCellId(moduleId: string, cellKey: string): string {
  const cell = DASHBOARD_SOURCE_MODULES.find((module) => module.id === moduleId)?.cells.find(
    (candidate) => candidate.cellKey === cellKey
  )
  if (cell === undefined) throw new Error(`Unknown dashboard cell: ${moduleId}:${cellKey}`)
  return cellIdOf(moduleId, cell)
}

/**
 * 市场状态表的行 → 它读的那一格。
 *
 * 一行可能有两个格：美元 / 黄金各有主源与备用源，两格同属一行——**任一启用**就算这行在读。
 * `realRate` 与 `10Y` 同读 FRED 那一份快照，所以共用 `quotes:ust10y`。
 */
export const QUOTES_STATUS_ROW_CELLS: Readonly<Record<CrossAssetStatusId, readonly string[]>> = Object.freeze({
  index: [dashboardCellId('quotes', 'ndx')],
  btc: [dashboardCellId('quotes', 'btc')],
  eth: [dashboardCellId('quotes', 'eth')],
  dxy: [dashboardCellId('quotes', 'usd'), dashboardCellId('quotes', 'usd-fallback')],
  gold: [dashboardCellId('quotes', 'gold'), dashboardCellId('quotes', 'gold-fallback')]
  // 美债 10Y 与实际利率的两行已搬进「国债收益率 · 日频」卡（用户 2026-11-22 定）；
  // 那一格的开关仍然管那张卡，由下面的 `macroRates` 直接读同一格。
})

/** `quotes:usd` → `usd`：同一份表算出来的格 id 要拆回格键时只在这里拆，别处不拼字符串。 */
export const cellKeyOfId = (cellId: string): string => cellId.slice(cellId.indexOf(':') + 1)

/**
 * 一格可以选哪些源：这一格的主源 + 紧跟其后的备用行（`fallback: true`）。
 * 源名仍从那一处表取，不在这里另列；配对靠表里的行结构，不靠格名里的「（备用）」后缀。
 */
/** 一格在读者面前叫什么（从唯一那张表取，别在调用点写字面量）。 */
export function cellLabel(moduleId: string, cellKey: string): string | undefined {
  const module = DASHBOARD_SOURCE_MODULES.find((candidate) => candidate.id === moduleId)
  return module?.cells.find((candidate) => candidate.cellKey === cellKey)?.label
}

export function cellSourceChoices(moduleId: string, cellKey: string): readonly string[] {
  const module = DASHBOARD_SOURCE_MODULES.find((candidate) => candidate.id === moduleId)
  const index = module?.cells.findIndex((candidate) => candidate.cellKey === cellKey) ?? -1
  const cell = index >= 0 ? module?.cells[index] : undefined
  if (module === undefined || cell === undefined) return []
  // 备用行紧跟在主行后面（`fallback: true`），这是表里的结构，不靠格名去猜「（备用）」。
  const sources = [cell.sourceId]
  for (const next of module.cells.slice(index + 1)) {
    if (next.fallback !== true) break
    sources.push(next.sourceId)
  }
  return sources
}

/**
 * 美元格读哪个源：先看这一行里**启用的那一格**（主格优先，主格关掉就看备用格）。
 *
 * 一行有两个格（`quotes:usd` 与 `quotes:usd-fallback`），「任一启用就算这行在读」。取源必须跟着
 * 启用的那一格走：只按主格取的话，读者关了主格、开了备用格（十二数据的合成美元）时，这一行仍会去
 * 要主格那个源（真机 2026-11-24：真 DXY 被套餐拒，合成那条有数也不显示）。
 *
 * 没选过 / 选了不在这格范围内的源 → `undefined`，走服务侧的默认规则（真实那条优先，读不到时兜底）。
 * 两格都关 → 也不传：行已经不画了。
 *
 * 格 id 随卡片合并不是固定的：`490231e` 把「跨资产」并入「行情卡」之后，美元格只剩
 * `quotes:usd`（旧的 `cross-asset:usd` 已不存在）。所以这里仍经 `dashboardCellId` 查表，
 * 别处不会拿着一个已经消失的键去读。
 */
export function selectedDollarSourceId(
  selections: Readonly<Record<string, string>>,
  cells: Readonly<Record<string, boolean>> = {}
): string | undefined {
  for (const cellKey of ['usd', 'usd-fallback'] as const) {
    const cellId = dashboardCellId('quotes', cellKey)
    if (!isCellEnabled(cells, cellId)) continue
    const chosen = selections[cellId]
    const allowed = new Set(cellSourceChoices('quotes', cellKey))
    return chosen !== undefined && allowed.has(chosen) ? chosen : undefined
  }
  return undefined
}

/** 源级启用表：`sourceId → enabled`；整表读不到时是 undefined（未知），不许当成「全都启用」。 */
export type SourceEnabledMap = Readonly<Record<string, boolean>>

/**
 * 一处读点的决定，只有四种。三种显示句子与它一一对应，不许混：
 * - `read`：这一格选中的源启用了，去读（`sourceId` 就是读哪一个；`explicit` 表示读者显式选过）；
 * - `not-enabled`：这一格没选中（`cells === false`）或没有可选的源 → **数据未被启用**；
 * - `source-disabled`：选中的源被停用 → **数据未被启用**；
 * - `source-unknown`：源状态读不到 → **暂时读不到**（不许默认成启用）。
 */
export type CellReadDecision =
  | Readonly<{ kind: 'read'; sourceId: string; explicit: boolean }>
  | Readonly<{ kind: 'not-enabled' }>
  | Readonly<{ kind: 'source-disabled'; sourceId: string }>
  | Readonly<{ kind: 'source-unknown'; sourceId: string }>

export function decideCellRead(input: Readonly<{
  moduleId: string
  cellKey: string
  cells: Readonly<Record<string, boolean>>
  selections: Readonly<Record<string, string>>
  /** 源级启用表；`undefined` = 这一份还没读到/读不到 → 未知。 */
  sources: SourceEnabledMap | undefined
}>): CellReadDecision {
  const cellId = dashboardCellId(input.moduleId, input.cellKey)
  if (!isCellEnabled(input.cells, cellId)) return { kind: 'not-enabled' }
  const choices = cellSourceChoices(input.moduleId, input.cellKey)
  const explicit = input.selections[cellId]
  const chosen = explicit !== undefined && choices.includes(explicit) ? explicit : choices[0]
  if (chosen === undefined) return { kind: 'not-enabled' }
  if (input.sources === undefined) return { kind: 'source-unknown', sourceId: chosen }
  const enabled = input.sources[chosen]
  if (enabled === undefined) return { kind: 'source-unknown', sourceId: chosen }
  return enabled
    ? { kind: 'read', sourceId: chosen, explicit: explicit !== undefined && explicit === chosen }
    : { kind: 'source-disabled', sourceId: chosen }
}

export function isCellEnabled(cells: Readonly<Record<string, boolean>>, cellId: string): boolean {
  return cells[cellId] ?? true
}

export function isAnyCellEnabled(cells: Readonly<Record<string, boolean>>, cellIds: readonly string[]): boolean {
  return cellIds.some((cellId) => isCellEnabled(cells, cellId))
}

export type DashboardReadGates = Readonly<{
  /** 不画的行（不是画 0、不是占位）：交给市场状态表按 id 过滤。 */
  hiddenStatusRows: readonly CrossAssetStatusId[]
  /** 这一路读还有没有任何一格要看；没有就不发请求。 */
  crossAsset: boolean
  macroMarket: boolean
  macroRates: boolean
  fearGreed: boolean
  capital: boolean
  positioning: boolean
  policyPath: boolean
}>

export function resolveDashboardReadGates(cells: Readonly<Record<string, boolean>>): DashboardReadGates {
  const rowEnabled = (row: CrossAssetStatusId): boolean => isAnyCellEnabled(cells, QUOTES_STATUS_ROW_CELLS[row])
  const rows = Object.keys(QUOTES_STATUS_ROW_CELLS) as CrossAssetStatusId[]
  return {
    hiddenStatusRows: rows.filter((row) => !rowEnabled(row)),
    // 图表与三行同读一份跨资产快照：三格都关掉才停这一路。
    crossAsset: rowEnabled('index') || rowEnabled('btc') || rowEnabled('eth'),
    macroMarket: rowEnabled('dxy') || rowEnabled('gold'),
    // 国债收益率那张卡读的还是同一格（`quotes/ust10y`）：行的位置没了，格的开关没变。
    macroRates: isCellEnabled(cells, dashboardCellId('quotes', 'ust10y')),
    fearGreed: isCellEnabled(cells, dashboardCellId('fear-greed', 'index')),
    capital: isAnyCellEnabled(cells, [dashboardCellId('capital', 'stablecoin'), dashboardCellId('capital', 'etf')]),
    positioning: isAnyCellEnabled(cells, [dashboardCellId('positioning', 'oi'), dashboardCellId('positioning', 'funding')]),
    policyPath: isCellEnabled(cells, dashboardCellId('policy-path', 'probability'))
  }
}

/**
 * 读一次格级启用表。**没有注入读口时按「全都启用」**（与缺键同义）；读失败沿用上一次——
 * 一次读失败不许把整屏关掉。
 */
export type DashboardCellEnabledState = Readonly<{
  /** 启用表读完了没有。没读完之前一处都不读——否则「关掉的格」在首帧仍会发一次请求。 */
  ready: boolean
  cells: Readonly<Record<string, boolean>>
  /** 每格选的源；缺键 = 没选过。 */
  selections: Readonly<Record<string, string>>
}>

/**
 * 会话期内的配置缓存：**同一窗口里页面切走再切回不重读**（2026-12-07 实测：每次进入 2×IPC，占 93%）。
 *
 * 失效只有一条路——设置侧写完发 `sources` 信号（`notifySettingsRevision`），这里收到就清空并重读。
 * **不是定时轮询**，也不是「缓存 N 秒」：读者改完开关，下一次进页面必须看到新的。
 *
 * 为什么放模块级而不是 React 状态：它要在**页面卸载之后**还活着，重挂载时才用得上。也正因为如此，
 * 它随渲染进程销毁——应用重启后第一次进入仍会真读一次，这是应该的（那次读到的是磁盘上的真相）。
 */
/** 这一轮读最多等多久：挂住不返回等同于读失败，不许让它比失败更糟（Chief 2026-12-12）。 */
export const DASHBOARD_CELL_READ_TIMEOUT_MS = 7_000

let sessionCache: Readonly<{
  /** 缓存属于哪个读口：换了读口（另一个客户端、另一个用例）就必须重读，不是同一份真相。 */
  io: unknown
  cells: Readonly<Record<string, boolean>>
  selections: Readonly<Record<string, string>>
}> | undefined

/** 只给用例：清空会话缓存，避免一个文件的读数漏到下一个文件（与平台的 `…ForTests` 同一套做法）。 */
export function resetDashboardCellEnabledCacheForTests(): void { sessionCache = undefined }

export function useDashboardCellEnabled(input: { io?: CellEnabledIo }): DashboardCellEnabledState {
  const [state, setState] = useState<DashboardCellEnabledState>({ ready: input.io === undefined, cells: {}, selections: {} })
  const lastKnown = useRef<Readonly<Record<string, boolean>>>({})
  const lastSelection = useRef<Readonly<Record<string, string>>>({})
  useEffect(() => {
    const io = input.io
    if (io === undefined) {
      // 没有读口 = 全都启用，并且立刻可以开始读。
      setState({ ready: true, cells: lastKnown.current, selections: lastSelection.current })
      return
    }
    let active = true
    /** 同一时刻只跑一轮读；读的过程中又来信号 → 记一个排队，本轮结束后补读一次。 */
    let inFlight = false
    let queued = false
    /** 第几轮读：超时之后迟到的那一轮不许覆盖新一轮的结果。 */
    let round = 0
    /**
     * `force` = 这一轮必须真读（设置变更信号的补读）。缓存只服务「首次进入且没有新变更」那条路，
     * 不许把「读进行中改的设置」吞掉——那正是补读存在的理由。
     */
    const readState = (force = false): void => {
      // 会话期内已读过：直接用，不发 IPC。设置变了会先把缓存清掉（下面的订阅）。
      if (!force && sessionCache !== undefined && sessionCache.io === io) {
        lastKnown.current = sessionCache.cells
        lastSelection.current = sessionCache.selections
        setState({ ready: true, cells: sessionCache.cells, selections: sessionCache.selections })
        return
      }
      if (inFlight) { queued = true; return }
      inFlight = true
      const myRound = ++round
      let done = false
      /**
       * 挂住的那一轮：读口不返回时 `ready` 永远 false，整屏卡片就停在加载态——用户看到的
       * 「莫名其妙刷不出来」就是这个（Chief 2026-12-12）。挂住等同读失败：到点按「沿用上一次」
       * 落一次就绪（首次即全启用），并留一条**具名日志**，不静默降级。
       */
      const ports = io.readSelection === undefined ? ['read'] : ['read', 'readSelection']
      const timer = setTimeout(() => {
        if (done || !active || myRound !== round) return
        console.warn(JSON.stringify({ marker: 'MI_DASHBOARD_CELL_READ_TIMEOUT', elapsedMs: DASHBOARD_CELL_READ_TIMEOUT_MS, ports }))
        setState({ ready: true, cells: lastKnown.current, selections: lastSelection.current })
        // 这一轮不再占着 inFlight：否则一次挂住会把这个窗口里后面的重读全部饿死（「超时后再读一次」就永远轮不到）。
        inFlight = false
        if (queued && active) { queued = false; readState(true) }
      }, DASHBOARD_CELL_READ_TIMEOUT_MS)
      // 启用与选源是同一份文档的两块：一起读，一起就绪；任一读失败沿用上一次（第一次失败 = 全启用 + 全默认源）。
      void Promise.all([
        io.read(),
        io.readSelection === undefined ? Promise.resolve(lastSelection.current) : io.readSelection()
      ]).then(([saved, selections]) => {
        clearTimeout(timer)
        // 迟到但仍在当前轮：值是真的，照用（超时不该把已经读到的值丢掉）。
        if (!active || done || myRound !== round) return
        done = true
        lastKnown.current = saved
        lastSelection.current = selections
        sessionCache = { io, cells: saved, selections }
        setState({ ready: true, cells: saved, selections })
      }).catch(() => {
        clearTimeout(timer)
        // 重读失败沿用上一次：一次读失败不许把整屏关掉。
        if (!active || done || myRound !== round) return
        done = true
        setState({ ready: true, cells: lastKnown.current, selections: lastSelection.current })
      }).finally(() => {
        if (!active) return
        if (myRound === round) inFlight = false
        if (queued && active) { queued = false; readState(true) }
      })
    }
    readState()
    // 同窗口里设置改了（抽屉里开关格/选源）：重读一次。不轮询、不看 visibilitychange，
    // 发信号的是设置侧（`C8`），这里是唯一的重读入口。
    const unsubscribe = subscribeSettingsRevision('sources', () => {
      // 设置侧写完了：缓存作废，重读一次（读者改完开关，下一次进页面必须看到新的）。
      sessionCache = undefined
      readState(true)
    })
    return () => { active = false; unsubscribe() }
  }, [input.io])
  return state
}
