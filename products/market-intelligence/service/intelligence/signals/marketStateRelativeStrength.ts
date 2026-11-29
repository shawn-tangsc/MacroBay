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
  if (previousLeader !== currentLeader) {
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
    if (currentAhead !== previousAhead) {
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
