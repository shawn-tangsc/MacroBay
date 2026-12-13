import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { sharpMoveLegs, sharpMoveTickBucketStart, type SharpMoveLeg } from './marketStateSharpMove'

/**
 * §3 第 5 行「相对强弱换人」：同起点 24 小时归一收益的排序，在这一拍**翻了**。
 *
 * 它判的是顺序，不是涨跌幅：谁涨得多不说明什么，**领涨换人了**才是状态变化。纯判据，只出形状：
 * 不建码、不写账本、不接挂载、不进分析（用户 2026-11-28 定 A 档：只标图 + 发通知）。
 *
 * 四条口径，别处不许再写一份：
 *
 * 1. **只判两种交叉**：①第一名换人；②BTC↔ETH 这一对单独算，不管它俩排第几。其余八对不判——
 *    十条线贴边走时一天能交叉几十次，全报就全是噪声。
 * 2. **键按「对 + 拍桶」**，不按 24 小时窗口。24 小时窗口每拍都在滑动，拿它当键会让同一次交叉在
 *    之后每一拍都重报一次；按拍桶，翻转只发生在某一拍、就在那一拍报一次，翻回来是**再一次**。
 * 3. **没有读数的腿不参与排序**：不拿前值借位、不猜。只在「两拍都读得到」的腿之间比，
 *    一条腿这一拍缺读数时，别的腿之间的翻转照样判。
 * 4. **比不了就不判**：上一拍缺失、或两拍中间漏了一拍，都不是「没翻转」。
 */

/**
 * 换人的两条门槛（Chief 2026-12-13 派工，用户当天批准）：**最小差值 + 两拍确认**。
 *
 * 为什么两条必须一起上：只加门槛，差值刚好在门槛边上来回蹭仍会一次一次报；只加确认，
 * 0.02 个百分点的抖动也会被「确认」成事件。2026-12-13 那两报（18:26 差 0.03、18:41 差 0.02）
 * 正是这两个缺口同时存在的样子。
 *
 * **数字只写在这一处**：图上的标记与手机上的通知读的是同一份结果（快照的
 * `relativeStrengthCrossings` 由 `confirmedRelativeStrengthCrossovers` 产出），
 * 在别处再写一个 0.1 就是第二套事实。
 */
export const relativeStrengthCrossingPolicy = Object.freeze({
  /**
   * 同一对腿的 24 小时归一收益差（百分点）不到这个数，**不算换人**。
   *
   * 比较用的是这一拍的读数（不是两拍的差），取绝对值：谁在前谁在后不影响门槛。
   * 0.10 是观察值，用户 2026-12-13 批准「先 0.10，观察一周再调」。
   */
  minimumGapPercentagePoints: 0.1,
  /**
   * 两拍确认的间隔：翻转当拍只算待确认，**同一对在新顺序上站稳这么久**才成立。
   *
   * 用扫描节拍（15 分钟）而不是曲线网格（5 分钟）：用户要的是「15 分钟内翻回来就不报」。
   */
  confirmationStepMs: analysisSchedulePolicy.tickIntervalMs,
  /**
   * 待确认最多跨几个步长：超过就丢弃（不补发、也不把旧状态当新变化）。
   *
   * 落点在这里是为了「数据缺口」那一类：确认那一拍读不到读数时，往后最多再看 4 个节拍，
   * 仍读不到就丢弃并记一行日志，而不是永远挂着。
   */
  maximumPendingTicks: 4
})

/**
 * 一条交叉。`a` / `b` 按固定腿序排列（不是「谁领先」的顺序），`previousAhead` / `currentAhead`
 * 才说明先后——句子直接用这两个字段，不要从 a、b 反推。
 */
export type RelativeStrengthCrossover = Readonly<{
  a: SharpMoveLeg
  b: SharpMoveLeg
  previousAhead: SharpMoveLeg
  currentAhead: SharpMoveLeg
  /** 为什么会报这一条：第一名换人，还是 BTC↔ETH 那一对单独算。 */
  reason: 'leader-change' | 'btc-eth'
  /**
   * 这两条腿**这一拍**的 24 小时收益，原样带出（Chief 2026-11-28 定）。
   *
   * 通知正文要能直接说「ETH 超过 BTC」，带上这两个数就不必在读侧重算一份——重算就是第二份真值，
   * 归一口径或窗口一改，两处必然对不上。
   */
  returns: Readonly<Partial<Record<SharpMoveLeg, number>>>
  /** 这一对在哪一拍翻转（拍桶起点，规范 UTC）：图上的 x 坐标就用它，读侧不重算。 */
  observedAt: string
  /** 通知去重键：`对@拍桶`。同一拍同一对只有一条。 */
  dedupeKey: string
}>

export type RelativeStrengthTick = Readonly<{
  tickBucketStart: string
  previousTickBucketStart: string | null
  /**
   * 两拍相隔多久才算「相邻两拍」。默认是扫描的 tick（15 分钟）；图上按曲线自己的 5 分钟网格逐格比时
   * 传 5 分钟。**同一个判据，不复制第二份**——窗口宽度是调用方的事，判法只有一套。
   */
  stepMs?: number
  /** 这一拍的 24 小时同起点归一收益，按腿；缺的腿不出现。 */
  currentReturns: Readonly<Partial<Record<SharpMoveLeg, number>>>
  /** 上一拍的同一批读数。 */
  previousReturns: Readonly<Partial<Record<SharpMoveLeg, number>>>
}>

/** 固定腿序：并同时用它当并列时的先后——腿序不随拍变化，所以并列不会自己制造翻转。 */
const legOrder = new Map<SharpMoveLeg, number>(sharpMoveLegs.map((leg, index) => [leg, index]))

function readable(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value)
}

/** 两拍都读得到的腿，按收益从高到低；并列按固定腿序。 */
function ranking(tick: RelativeStrengthTick): readonly SharpMoveLeg[] {
  const comparable = sharpMoveLegs.filter(leg =>
    readable(tick.currentReturns[leg]) && readable(tick.previousReturns[leg]))
  return Object.freeze([...comparable].sort((left, right) => {
    const difference = tick.currentReturns[right]! - tick.currentReturns[left]!
    return difference !== 0 ? difference : legOrder.get(left)! - legOrder.get(right)!
  }))
}

function previousRanking(tick: RelativeStrengthTick): readonly SharpMoveLeg[] {
  const comparable = sharpMoveLegs.filter(leg =>
    readable(tick.currentReturns[leg]) && readable(tick.previousReturns[leg]))
  return Object.freeze([...comparable].sort((left, right) => {
    const difference = tick.previousReturns[right]! - tick.previousReturns[left]!
    return difference !== 0 ? difference : legOrder.get(left)! - legOrder.get(right)!
  }))
}

/** 一对腿的规范写法：按固定腿序，`a` 永远在前。键也从这里出，两处不会分叉。 */
function pair(left: SharpMoveLeg, right: SharpMoveLeg): Readonly<{ a: SharpMoveLeg; b: SharpMoveLeg }> {
  return legOrder.get(left)! <= legOrder.get(right)!
    ? Object.freeze({ a: left, b: right })
    : Object.freeze({ a: right, b: left })
}

function crossoverKey(a: SharpMoveLeg, b: SharpMoveLeg, bucketStart: string): string {
  return `${a}-${b}@${bucketStart}`
}

/**
 * 这一拍这一对腿的收益差（百分点，绝对值）。有一边读不到就返回 undefined——读不到不是「差 0」。
 *
 * 门槛只在这一个函数里用：单拍判据判一次，序列级的确认再判同一件事。
 */
function gapOf(tick: RelativeStrengthTick, left: SharpMoveLeg, right: SharpMoveLeg): number | undefined {
  const a = tick.currentReturns[left]
  const b = tick.currentReturns[right]
  if (!readable(a) || !readable(b)) return undefined
  return Math.abs(a - b)
}

/** 差值不到门槛：这一拍不算换人（零附近来回蹭是噪声，不是事件）。 */
function clearsGap(tick: RelativeStrengthTick, left: SharpMoveLeg, right: SharpMoveLeg): boolean {
  const gap = gapOf(tick, left, right)
  return gap !== undefined && gap >= relativeStrengthCrossingPolicy.minimumGapPercentagePoints
}

/**
 * 这一拍的交叉，按这一次扫描判一次。
 *
 * 返回空数组有三种来由，读者能做的判断不同，但都**不是**「没有换人」以外的第二种含义：
 * 这一拍确实没翻；上一拍比不了；只有不到两条能比的腿。所以调用方要把「比不了」与「没翻」
 * 分开说的时候，得看 `previousTickBucketStart` 有没有，而不是看这个数组空不空。
 */
export function relativeStrengthCrossovers(tick: RelativeStrengthTick): readonly RelativeStrengthCrossover[] {
  // 比不了就不判：没有上一拍，或两拍之间不止一拍（漏拍照 30 分钟判等于换了个问题）。
  if (tick.previousTickBucketStart === null) return Object.freeze([])
  const bucketStart = sharpMoveTickBucketStart(tick.tickBucketStart)
  const previousBucketStart = sharpMoveTickBucketStart(tick.previousTickBucketStart)
  if (bucketStart === undefined || previousBucketStart === undefined) return Object.freeze([])
  if (Date.parse(bucketStart) - Date.parse(previousBucketStart) !== (tick.stepMs ?? analysisSchedulePolicy.tickIntervalMs)) {
    return Object.freeze([])
  }
  const now = ranking(tick)
  const before = previousRanking(tick)
  if (now.length < 2 || before.length < 2) return Object.freeze([])

  /** 一对腿只出一条：同一个事实不许报两遍。 */
  const byPair = new Map<string, RelativeStrengthCrossover>()

  const previousLeader = before[0]!
  const currentLeader = now[0]!
  // 顺序确实换了，但两条腿的 24 小时收益差不到门槛：那是零附近来回蹭，不是换人。
  if (previousLeader !== currentLeader && clearsGap(tick, previousLeader, currentLeader)) {
    const { a, b } = pair(previousLeader, currentLeader)
    const key = crossoverKey(a, b, bucketStart)
    byPair.set(key, Object.freeze({
      a, b,
      previousAhead: previousLeader,
      currentAhead: currentLeader,
      reason: 'leader-change' as const,
      returns: Object.freeze({
        [previousLeader]: tick.currentReturns[previousLeader]!,
        [currentLeader]: tick.currentReturns[currentLeader]!
      }),
      observedAt: bucketStart,
      dedupeKey: key
    }))
  }

  // BTC↔ETH 单独算：它俩是同类资产，交叉说明钱在币内换手，与「币 vs 纳指」是两件事。
  const btcIndex = now.indexOf('btc')
  const ethIndex = now.indexOf('eth')
  if (btcIndex !== -1 && ethIndex !== -1) {
    const currentAhead: SharpMoveLeg = btcIndex < ethIndex ? 'btc' : 'eth'
    const previousAhead: SharpMoveLeg = before.indexOf('btc') < before.indexOf('eth') ? 'btc' : 'eth'
    if (currentAhead !== previousAhead && clearsGap(tick, 'btc', 'eth')) {
      const { a, b } = pair('btc', 'eth')
      const key = crossoverKey(a, b, bucketStart)
      // 若这一翻同时也是第一名换人，上面那条已经记下了这个事实：不重复报。
      if (!byPair.has(key)) {
        byPair.set(key, Object.freeze({
          a, b, previousAhead, currentAhead, reason: 'btc-eth' as const,
          returns: Object.freeze({ btc: tick.currentReturns.btc!, eth: tick.currentReturns.eth! }),
          observedAt: bucketStart,
          dedupeKey: key
        }))
      }
    }
  }

  return Object.freeze([...byPair.values()].sort((left, right) => left.dedupeKey < right.dedupeKey ? -1 : 1))
}

/**
 * 序列上的一拍：这一刻这一批腿的 24 小时同起点归一收益。
 *
 * 与 `RelativeStrengthTick` 的区别：那个是「两拍」的入参，这个是**一条曲线**上的一个点，
 * 确认要往后看，所以得有整条序列。
 */
export type RelativeStrengthSeriesPoint = Readonly<{
  at: string
  returns: Readonly<Partial<Record<SharpMoveLeg, number>>>
}>

/** 一条翻转没被确认的原因：翻回来了，或等到上限仍读不到可以确认的一拍。 */
export type DroppedRelativeStrengthCrossing = Readonly<{
  a: SharpMoveLeg
  b: SharpMoveLeg
  /** 翻转发生在哪一拍（拍桶起点，UTC）。 */
  at: string
  /**
   * 三个丢弃原因：
   * - `reverted`：确认拍翻回了原顺序（噪声）；
   * - `gap-too-small`：确认拍顺序还在，但两条腿的差已经缩到门槛以下——翻转当拍的 0.15 到了
   *   确认拍只剩 0.01，那是一次擦边而不是换人（Chief 2026-12-13 从真机那条反推出来的缺口）；
   * - `unconfirmed`：确认拍一直读不到读数，等满上限仍确认不了。
   */
  reason: 'reverted' | 'gap-too-small' | 'unconfirmed'
}>

/** 这一刻这一对腿的收益差（百分点，绝对值）；有一条读不到就返回 undefined。 */
function gapAtPoint(point: RelativeStrengthSeriesPoint, a: SharpMoveLeg, b: SharpMoveLeg): number | undefined {
  const left = point.returns[a]
  const right = point.returns[b]
  if (!readable(left) || !readable(right)) return undefined
  return Math.abs(left - right)
}

/** 这一刻这一对谁在前面；有一条读不到就返回 undefined（读不到不是「顺序没变」）。 */
function aheadOf(point: RelativeStrengthSeriesPoint, a: SharpMoveLeg, b: SharpMoveLeg): SharpMoveLeg | undefined {
  const left = point.returns[a]
  const right = point.returns[b]
  if (!readable(left) || !readable(right)) return undefined
  return left >= right ? a : b
}

/**
 * 从一条序列里判出**已确认**的换人（两拍确认 + 最小差值，两个门槛只在这一处生效）。
 *
 * 判法是确定性的**回看**，不是进程内的待确认表：
 * - 翻转当拍只算候选，不发；
 * - 同一对在 `confirmationStepMs` 之后**仍是新顺序、且差值仍过门槛**才算成立，事件时刻取**确认拍**；
 * - 中途任何一拍翻回原顺序 → 丢弃（`reverted`），不发；
 * - 确认拍读不到读数时往后最多再等 `maximumPendingTicks` 个步长，仍读不到 → 丢弃（`unconfirmed`）。
 *
 * 为什么不用「落一张待确认表」：图上的标记与手机上的通知都读快照的同一批记录，而图是从曲线
 * 重算的，它看不到进程内的表——那样就会出现「图上有标记、手机没响」的两套事实。回看是确定性的，
 * 重启后同一条曲线算出同一批事件；跨重启不重复报由平台去重键（`对@确认拍桶`）兜住。
 */
export function confirmedRelativeStrengthCrossings(input: Readonly<{
  points: readonly RelativeStrengthSeriesPoint[]
  /** 曲线自己的网格宽度（图上 5 分钟、扫描 15 分钟）。 */
  stepMs: number
  confirmationStepMs?: number
  maximumPendingTicks?: number
}>): Readonly<{ crossings: readonly RelativeStrengthCrossover[]; dropped: readonly DroppedRelativeStrengthCrossing[] }> {
  const confirmationStepMs = input.confirmationStepMs ?? relativeStrengthCrossingPolicy.confirmationStepMs
  const maximumPendingTicks = input.maximumPendingTicks ?? relativeStrengthCrossingPolicy.maximumPendingTicks
  const points = input.points
  const crossings: RelativeStrengthCrossover[] = []
  const dropped: DroppedRelativeStrengthCrossing[] = []

  for (let index = 1; index < points.length; index += 1) {
    const current = points[index]!
    const previous = points[index - 1]!
    const candidates = relativeStrengthCrossovers({
      tickBucketStart: current.at,
      previousTickBucketStart: previous.at,
      stepMs: input.stepMs,
      currentReturns: current.returns,
      previousReturns: previous.returns
    })
    if (candidates.length === 0) continue
    const flipAtMs = Date.parse(current.at)

    for (const candidate of candidates) {
      let outcome: Readonly<{ kind: 'confirmed'; at: string }> | Readonly<{ kind: 'dropped'; reason: DroppedRelativeStrengthCrossing['reason'] }> | undefined
      for (let look = index + 1; look < points.length && look <= index + maximumPendingTicks; look += 1) {
        const point = points[look]!
        const elapsed = Date.parse(point.at) - flipAtMs
        const ahead = aheadOf(point, candidate.a, candidate.b)
        // 还没到确认时刻：只看「有没有翻回去」——翻回去就是噪声。
        if (elapsed < confirmationStepMs) {
          if (ahead !== undefined && ahead !== candidate.currentAhead) {
            outcome = { kind: 'dropped', reason: 'reverted' }
            break
          }
          continue
        }
        if (ahead === undefined) {
          // 确认拍读不到：往后继续等，等满上限就丢弃。
          continue
        }
        if (ahead !== candidate.currentAhead) {
          outcome = { kind: 'dropped', reason: 'reverted' }
          break
        }
        /**
         * 确认拍**也要过同一条门槛**（Chief 2026-12-13）：只查顺序会放过「翻转当拍差 0.15、
         * 到确认拍差 0.01」这一类——顺序还在，但那已经不是换人，只是两条腿在零附近擦边。
         * 通知正文念的正是确认拍这两个数，所以这类一旦放行，读者看到的就是 0.01 对 −0.00。
         */
        const gapAtConfirmation = gapAtPoint(point, candidate.a, candidate.b)
        if (gapAtConfirmation === undefined) continue
        if (gapAtConfirmation < relativeStrengthCrossingPolicy.minimumGapPercentagePoints) {
          outcome = { kind: 'dropped', reason: 'gap-too-small' }
          break
        }
        outcome = { kind: 'confirmed', at: point.at }
        break
      }
      if (outcome === undefined) {
        dropped.push(Object.freeze({ a: candidate.a, b: candidate.b, at: current.at, reason: 'unconfirmed' }))
        continue
      }
      if (outcome.kind === 'dropped') {
        dropped.push(Object.freeze({ a: candidate.a, b: candidate.b, at: current.at, reason: outcome.reason }))
        continue
      }
      // 事件时刻取**确认拍**（用户口径：确认后要用确认拍作为事件时刻），键跟着它走。
      const key = crossoverKey(candidate.a, candidate.b, outcome.at)
      crossings.push(Object.freeze({
        ...candidate,
        observedAt: outcome.at,
        dedupeKey: key
      }))
    }
  }
  return Object.freeze({
    crossings: Object.freeze(crossings.sort((left, right) => left.dedupeKey < right.dedupeKey ? -1 : 1)),
    dropped: Object.freeze(dropped)
  })
}

/**
 * 窗口里画哪几条交叉：**每对只留最近一次**。
 *
 * 24 小时窗口约 96 格、图宽约 700px 时每格约 7px——全画会叠成一片，既读不出是哪一拍，也会盖住曲线。
 * 所以按 `reason`（对）各留最新一条：`leader-change` 至多一枚、`btc-eth` 至多一枚；同一拍同一对重复
 * 出现时收敛成一条。
 *
 * 输出按时间从新到旧：图例与图下那句「最近一次：…」都取第一条，两处不再各自挑一遍。
 */
export function latestCrossingsPerKind(
  crossings: readonly RelativeStrengthCrossover[]
): readonly RelativeStrengthCrossover[] {
  const latest = new Map<RelativeStrengthCrossover['reason'], RelativeStrengthCrossover>()
  for (const crossing of crossings) {
    const current = latest.get(crossing.reason)
    if (current === undefined || Date.parse(crossing.observedAt) > Date.parse(current.observedAt)) {
      latest.set(crossing.reason, crossing)
    }
  }
  return Object.freeze([...latest.values()].sort((left, right) =>
    Date.parse(right.observedAt) - Date.parse(left.observedAt)))
}
