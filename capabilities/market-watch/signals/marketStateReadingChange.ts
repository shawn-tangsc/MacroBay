import { isModuleSignal, moduleSignalPolicy } from '@capabilities/briefing/browser'
import { buildSignalDedupeKey, withRuleWindow } from '@capabilities/shared-contracts'
import type { ModuleSignal, ModuleSignalQuery } from './marketStateSignalContracts'
import { crossAssetReadingScenarios } from '../cross-asset/crossAssetReading'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { sharpMoveTickBucketStart } from './marketStateSharpMove'
import { decideRegimeConfirmation } from './marketStateRegimeConfirmation'

/**
 * §3 第 3 行「判读变化」：判的是**像的东西变了**，不是价格动了。
 *
 * 判读本身由面板快照算（`resolveCrossAssetReading`），这里只做比较与映射，不重算一份——
 * 两条规则各自算一遍判读，迟早会在同一拍上给出两个答案。
 *
 * 四条口径：
 *
 * 1. **和上一个「已落地」的判读比**：读不到的那几拍不算落地，调用方要跳过它们再传进来。
 *    否则一次停更会让「A → 停更 → A」被读成「A → 变了 → 又变回来」。
 * 2. **读不到不判**：`legs-missing` / `stale` / `window-not-judged` 不是「变了」，这一拍一条都不产。
 * 3. **`no-match` 是单独的一条规则**：读到了但不像任何剧本，是最该解释的情况（用户点名要它独立成码），
 *    所以它有自己的 ruleId，不挤进「翻面」。
 * 4. **键 = 新判读 + 拍桶**：同一个判读不会在下一拍重报；翻回来是再一次变化，键不同。
 */

/** 五剧本的闭集只从判读那个 owner 取，不在这里另立一套名字。 */
export const readingScenarioIds = Object.freeze(crossAssetReadingScenarios.map(scenario => scenario.id))
export type ReadingScenarioId = typeof readingScenarioIds[number]

export const readingChangeRuleIds = Object.freeze({
  flip: 'reading-flip',
  noMatch: 'reading-no-match'
} as const)

export type ReadingState =
  | Readonly<{ state: 'judged'; scenario: ReadingScenarioId }>
  /** 读到了，但不像任何剧本——与「读不到」是两件事。 */
  | Readonly<{ state: 'no-match' }>
  /** 读不到：缺腿／停更／窗口不判。不进这条规则。 */
  /**
   * 读不到：缺腿／停更／窗口不判，以及**只有停盘腿、没有可确认的原档**（`legs-closed`，
   * 架构师 2026-12-13 签）。四种都是「这一拍不下结论」，都不进这条规则。
   */
  | Readonly<{ state: 'unreadable'; reason: 'legs-missing' | 'legs-closed' | 'stale' | 'window-not-judged' }>

/** 上一个**已落地**的判读；`scenario: null` 表示那次落地是 `no-match`。 */
export type ReadingLanded = Readonly<{ scenario: ReadingScenarioId | null }>

export type ReadingChangeTick = Readonly<{
  tickBucketStart: string
  /** 这一拍的判读（快照里现成的那一份）。 */
  current: ReadingState
  /** 上一个已落地的判读；从未落地过是 `null`。 */
  previous: ReadingLanded | null
}>

export type ReadingChangeKind = 'flip' | 'no-match'

function scenarioIndex(scenario: ReadingScenarioId | null): number {
  return scenario === null ? -1 : readingScenarioIds.indexOf(scenario)
}

/**
 * 去重键：**新判读 + 拍桶**。
 *
 * 这里故意不走 `buildSignalDedupeKey`：那个函数的中间一格是 `asset`，而这条规则的标识是**新的判读**，
 * 不是资产。契约只约束键长与合法性，不约束形状（同一条新闻那条腿也按 storyKey 自定义），所以这里
 * 自己拼一个可读的键：`reading-flip:<新判读>@<拍桶>`。
 */
function readingChangeDedupeKey(ruleId: string, reading: string, bucketStart: string): string {
  return `${ruleId}:${reading}@${bucketStart}`
}

function signal(
  kind: ReadingChangeKind,
  reading: string,
  observedAt: string,
  values: Readonly<Record<string, number>>
): ModuleSignal | undefined {
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: analysisSchedulePolicy.tickIntervalMs })
  const ruleId = kind === 'flip' ? readingChangeRuleIds.flip : readingChangeRuleIds.noMatch
  const dedupeKey = readingChangeDedupeKey(ruleId, reading, observedAt)
  const candidate: ModuleSignal = {
    version: moduleSignalPolicy.version,
    moduleId: 'market-state',
    ruleId,
    asset: null,
    // 与另外两条规则同一条理由：升到 high 的倍数还没定，先全 medium，不在信号里加暗线。
    severity: 'medium',
    observedAt,
    cadence,
    values,
    dedupeKey,
    readiness: 'available',
    triggerOwner: 'module-signal'
  }
  return isModuleSignal(candidate) ? candidate : undefined
}

/**
 * 证据里那两格的取值（**数字**，见 `ModuleSignal['values']`：`Record<string, number>`，写不了字符串）。
 *
 * 剧本名不写进证据：那是渲染层的读者文案（`productText` 的 `reading.scenarios`），
 * 服务侧再存一份就是第二份文案，改一处忘一处。渲染层拿 `previousScenarioIndex` / `scenarioIndex`
 * 去 `readingScenarioIds` 查序号 → 剧本 id → 读者名，一条链只有一处定义。
 */
export const READING_CHANGE = Object.freeze({ flip: 0, noMatch: 1 } as const)

/**
 * 这一拍的变化，最多一条（两种规则互斥，不会同一拍同时报）。
 *
 * `values` 带出「从哪个剧本到哪个剧本」的序号（`-1` 表示那一端不是某个剧本：`no-match` 或从未落地过），
 * 通知正文与时间轴据此直接写「从 X 变成 Y」，不在读侧重算一遍。
 */
export function readingChangeSignals(tick: ReadingChangeTick): readonly ModuleSignal[] {
  const observedAt = sharpMoveTickBucketStart(tick.tickBucketStart)
  if (observedAt === undefined) return Object.freeze([])
  // 读不到不是变化：这一拍什么都不产。
  if (tick.current.state === 'unreadable') return Object.freeze([])
  const previousScenario = tick.previous === null ? null : tick.previous.scenario
  const previousIndex = scenarioIndex(previousScenario)

  if (tick.current.state === 'no-match') {
    // 上一次落地也是「不像任何剧本」：没有变化。第一次认出它不像，要报——那是读者最该知道的一次。
    if (tick.previous !== null && previousScenario === null) return Object.freeze([])
    const produced = signal('no-match', 'no-match', observedAt, Object.freeze({
      previousScenarioIndex: previousIndex,
      scenarioIndex: -1,
      readingChange: READING_CHANGE.noMatch,
      previousLanded: tick.previous === null ? 0 : 1
    }))
    return produced === undefined ? Object.freeze([]) : Object.freeze([produced])
  }

  const currentIndex = scenarioIndex(tick.current.scenario)
  // 同一个判读：没有变化。首次落地（`previous === null`）与从 `no-match` 认出来，都算第一次认出来。
  if (previousScenario === tick.current.scenario) return Object.freeze([])
  const produced = signal('flip', tick.current.scenario, observedAt, Object.freeze({
    previousScenarioIndex: previousIndex,
    scenarioIndex: currentIndex,
    // 供渲染层直接说人话（2026-12-10）：0 = 换成了另一种，1 = 凑不成组合。
    readingChange: READING_CHANGE.flip,
    // 「那一端是 -1」有两种意思：之前落地过但不像任何剧本，或从来没落地过。这一格把它们分开。
    previousLanded: tick.previous === null ? 0 : 1
  }))
  return produced === undefined ? Object.freeze([]) : Object.freeze([produced])
}

/**
 * 读这一拍整个失败：两条规则都记读不到。
 *
 * 与「没有变化」是两件事——空列表在牌子上就是「判读没动」，而这里根本没能读到判读。
 */
export function readingChangeUnavailableSignals(asOf: string): readonly ModuleSignal[] {
  const observedAt = sharpMoveTickBucketStart(asOf)
  if (observedAt === undefined) return Object.freeze([])
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: analysisSchedulePolicy.tickIntervalMs })
  const signals: ModuleSignal[] = []
  for (const ruleId of [readingChangeRuleIds.flip, readingChangeRuleIds.noMatch]) {
    const dedupeKey = buildSignalDedupeKey({ moduleId: 'market-state', ruleId, asset: null, observedAt, cadence })
    if (dedupeKey === undefined) continue
    const candidate: ModuleSignal = {
      version: moduleSignalPolicy.version,
      moduleId: 'market-state',
      ruleId,
      asset: null,
      severity: 'medium',
      observedAt,
      cadence,
      values: Object.freeze({}),
      dedupeKey,
      readiness: 'unavailable',
      triggerOwner: 'module-signal'
    }
    if (isModuleSignal(candidate)) signals.push(candidate)
  }
  return Object.freeze(signals)
}

/** 给挂载点用：给一拍时刻，返回这一拍的信号批次。挂载与码都不在这一片。 */
/**
 * 确认拍（Chief 2026-12-12 / 方案 184 §2.2）：变化拍只落 pending、不发；下一拍仍是同一个新档才把信号交出去。
 *
 * 为什么信号要**重建**而不是存一份 JSON：信号里的 `dedupeKey` 含拍桶，直接搬旧对象会把确认拍说成变化拍；
 * 用存下的「变化前档」重新算一次，`observedAt` 与去重键都落在确认拍上，轻通知与重分析拿到的是同一个 id。
 */
export type ReadingChangeConfirmation = Readonly<{
  store: import('@capabilities/market-watch').MarketStateRegimeEventStore
  tickGapMs: number
  maxPendingTicks: number
  /**
   * 确认拍发**轻通知**（不在变化拍）：事件 `regime-changed`，去重键与信号同形。
   * 抛错不吞这一拍——信号照交出去，日志里留一行 `notice-failed`。
   */
  notify?: (input: Readonly<{ ruleId: string; reading: string; bucket: string }>) => Promise<void> | void
  log?: (line: Readonly<{ level: 'info' | 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
}>

const regimeEventKeyOf = (scenario: string): string => `reading-change:${scenario}`

export function createReadingChangeSignalsQuery(deps: Readonly<{
  readTick: (input: Readonly<{ asOf: string }>) => Promise<ReadingChangeTick>
  confirmation?: ReadingChangeConfirmation
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        const tick = await deps.readTick({ asOf: input.asOf })
        const raw = readingChangeSignals(tick)
        const signals = deps.confirmation === undefined ? raw : await confirmRegimeChange(deps.confirmation, tick, raw)
        return withRuleWindow(signals, 1)
      } catch {
        return withRuleWindow(readingChangeUnavailableSignals(input.asOf), 1)
      }
    }
  }
}

/** 这一拍的判读档；读不到/判不出都给 `undefined`（不是「变了」）。 */
function regimeScenarioOf(tick: ReadingChangeTick): string | undefined {
  if (tick.current.state === 'judged') return tick.current.scenario
  if (tick.current.state === 'no-match') return 'no-match'
  return undefined
}

function previousTickBucket(bucket: string, tickGapMs: number): string | undefined {
  const at = Date.parse(bucket)
  return Number.isFinite(at) ? new Date(at - tickGapMs).toISOString() : undefined
}

async function confirmRegimeChange(
  confirmation: ReadingChangeConfirmation,
  tick: ReadingChangeTick,
  raw: readonly ModuleSignal[]
): Promise<readonly ModuleSignal[]> {
  const bucket = sharpMoveTickBucketStart(tick.tickBucketStart) ?? tick.tickBucketStart
  const scenario = regimeScenarioOf(tick)
  const nowIso = new Date().toISOString()
  // 变化拍：只写 pending，不发。
  if (raw.length > 0 && scenario !== undefined) {
    confirmation.store.hold({
      eventKey: regimeEventKeyOf(scenario), scenario,
      previousScenario: tick.previous === null ? null : (tick.previous.scenario ?? null),
      bucket, updatedAt: nowIso
    })
    return Object.freeze([])
  }
  if (scenario === undefined) return Object.freeze([])
  /**
   * 回原档：待确认的那个事件已经不是这一拍的档了 → 清掉、不发。
   * 这一步按**整张表里与本规则相关的那几行**判，不能只看当前档的键——键是按目标档命名的，
   * 回原档时当前档的键根本不存在。
   */
  for (const [key, pendingRow] of confirmation.store.listPending()) {
    if (!key.startsWith('reading-change:') || pendingRow.scenario === scenario) continue
    confirmation.store.clear(key)
    confirmation.log?.({ level: 'info', message: 'market-state: regime change reverted', metadata: {
      marker: 'MI_MARKET_STATE_REGIME_NOTICE', eventKey: key, from: pendingRow.previousScenario, to: pendingRow.scenario,
      reason: 'back-to-original', delivered: false, folded: 1 } })
  }
  const row = confirmation.store.listPending().get(regimeEventKeyOf(scenario))
  // 已经确认过的事件不再重发（两个标记各记各的，互不遮挡）。
  if (row !== undefined && row.confirmedBucket !== '') return Object.freeze([])
  const decision = decideRegimeConfirmation({
    ...(row === undefined ? {} : { pending: { scenario: row.scenario, bucket: row.bucket } }),
    currentScenario: scenario, bucket,
    ...(previousTickBucket(bucket, confirmation.tickGapMs) === undefined ? {} : { previousBucket: previousTickBucket(bucket, confirmation.tickGapMs) as string }),
    tickGapMs: confirmation.tickGapMs, maxPendingTicks: confirmation.maxPendingTicks
  })
  const eventKey = regimeEventKeyOf(scenario)
  if (decision.action === 'emit' && row !== undefined) {
    const rebuilt = readingChangeSignals({
      tickBucketStart: bucket,
      current: tick.current,
      previous: row.previousScenario === '' ? null : { scenario: row.previousScenario as never }
    })
    confirmation.store.confirm({ eventKey, bucket, updatedAt: nowIso })
    const first = rebuilt[0]
    if (first !== undefined && confirmation.notify !== undefined) {
      try {
        // 轻通知在**确认拍**发；发成功才记 `notified`，失败记一行、信号照交（不许因为通知失败吞掉分析那一跳）。
        await confirmation.notify({ ruleId: first.ruleId, reading: row.scenario, bucket })
        confirmation.store.mark(eventKey, 'notified', nowIso)
      } catch (error) {
        confirmation.log?.({ level: 'warn', message: 'market-state: regime notice failed', metadata: {
          marker: 'MI_MARKET_STATE_REGIME_NOTICE', eventKey, reason: 'notice-failed', error: error instanceof Error ? error.message : String(error) } })
      }
    }
    // 信号交出去了，重分析会被它唤起：`analyzed` 与 `notified` 分列，互不遮挡。
    if (first !== undefined) confirmation.store.mark(eventKey, 'analyzed', nowIso)
    confirmation.log?.({ level: 'info', message: 'market-state: regime change confirmed', metadata: {
      marker: 'MI_MARKET_STATE_REGIME_NOTICE', eventKey, from: row.previousScenario, to: row.scenario, bucket, delivered: true, folded: 0 } })
    return rebuilt
  }
  if (decision.action === 'clear' || decision.action === 'drop') {
    confirmation.store.clear(eventKey)
    confirmation.log?.({ level: 'info', message: 'market-state: regime change not confirmed', metadata: {
      marker: 'MI_MARKET_STATE_REGIME_NOTICE', eventKey, reason: decision.reason, delivered: false, folded: 1 } })
  }
  return Object.freeze([])
}
