import { buildSignalDedupeKey, isModuleSignal, moduleSignalPolicy, type ModuleSignal } from '../../../contracts/moduleSignal'
import { crossAssetReadingScenarios } from '../cross-asset/crossAssetReading'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { sharpMoveTickBucketStart } from './marketStateSharpMove'
import { withRuleWindow, type ModuleSignalQuery } from './moduleSignalQuery'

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
  | Readonly<{ state: 'unreadable'; reason: 'legs-missing' | 'stale' | 'window-not-judged' }>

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
export function createReadingChangeSignalsQuery(deps: Readonly<{
  readTick: (input: Readonly<{ asOf: string }>) => Promise<ReadingChangeTick>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        return withRuleWindow(readingChangeSignals(await deps.readTick({ asOf: input.asOf })), 1)
      } catch {
        return withRuleWindow(readingChangeUnavailableSignals(input.asOf), 1)
      }
    }
  }
}
