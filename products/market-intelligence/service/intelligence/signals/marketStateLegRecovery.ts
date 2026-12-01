import { sharpMoveLegs, sharpMoveTickBucketStart, type SharpMoveIndexSource, type SharpMoveLeg } from './marketStateSharpMove'

/**
 * §3 第 4 行「缺腿恢复」：一条腿读不到、后来恢复了，这一拍要说得出来。
 *
 * 为什么需要它：另外三条规则都靠「五条腿都读得到」。一条腿缺的时候它们不判——这是对的，缺读数
 * 不许拿前值顶替。但如果连**为什么没判**都不留，读者看到的就是那条线的状态一直停在缺腿，
 * 分不清是「数据还没回来」还是「回来了但没重新判」。
 *
 * 四条口径，别处不许再写一份：
 *
 * 1. **缺腿期间不判**（沿用既有行为），但要留下「哪条腿缺、缺成什么样」：`gap`（那一刻没有交易）
 *    与 `failed`（这次读取本身失败）是两件事，读者该做的事不同。
 * 2. **恢复后的第一次采样就判**：只认「上一个已落地状态」，不要求连着两拍都读到；也不等下一个
 *    周期。这样即使中间漏了几拍，恢复也立刻反映出来。
 * 3. **键 = 腿 + 拍桶**：同一拍同一条腿只有一条；抖动时刻落到拍桶上，不因为 job 晚了几百毫秒
 *    多出一条。
 * 4. **纳指走真实指数不是缺腿**：那是取数粒度（十五分钟一根），报成「腿丢了」等于把数据源的事
 *    说错了。它单独记 `index-real`，既不进判定集合，也不产生状态翻转。
 *
 * 本片只出形状：不建码、不写账本、不接挂载——这一行按用户定的 A 档只发通知、标图，不花分析额度。
 */

/** 一条腿这一拍读到了没有；缺的两种原因分开，因为它们指向不同的补救动作。 */
export type MarketStateLegRead =
  | Readonly<{ state: 'read' }>
  | Readonly<{ state: 'missing'; reason: 'gap' | 'failed' }>

export type MarketStateLegAvailability = 'available' | 'missing'

export type MarketStateLegRecoveryTick = Readonly<{
  /** 这一拍的拍桶起点（规范 UTC）；抖动由落桶吸收，规则不认触发时刻。 */
  tickBucketStart: string
  /** 纳指这一拍走哪条腿：`real` 下 5 分钟网格有缺口，那条腿不参与判定。 */
  indexSource: SharpMoveIndexSource
  /** 这一拍五条腿各自的读数状态。缺的腿不出现 = 这一拍照样没读到它。 */
  legs: Readonly<Partial<Record<SharpMoveLeg, MarketStateLegRead>>>
  /**
   * 上一个**已落地**的腿状态；从未落地过是 `null`。
   *
   * 由账本/记录提供，不存在进程内存里：重启后把「一直读到」当成「刚恢复」会发一条假通知，
   * 而且很难复现。
   */
  previousLanded: Readonly<Partial<Record<SharpMoveLeg, MarketStateLegAvailability>>> | null
}>

/** 一次状态翻转。恢复没有 `reason`：那是「数据回来了」，不是某一种缺失。 */
export type MarketStateLegChange = Readonly<{
  leg: SharpMoveLeg
  kind: 'lost' | 'recovered'
  reason?: 'gap' | 'failed'
  observedAt: string
  /** 通知去重键：`腿@拍桶`。同一拍同一条腿只有一条。 */
  dedupeKey: string
}>

export type MarketStateLegRecoveryJudgment = Readonly<{
  /** 这一拍**判了**的腿。恢复后的第一次采样就在这一批里。 */
  judged: readonly SharpMoveLeg[]
  /** 这一拍**没判**的腿与原因——判定记录据此回答「为什么这一拍没跑」。 */
  unjudged: readonly Readonly<{ leg: SharpMoveLeg; reason: 'gap' | 'failed' | 'index-real' }>[]
  changes: readonly MarketStateLegChange[]
}>

const emptyJudgment: MarketStateLegRecoveryJudgment = Object.freeze({
  judged: Object.freeze([]),
  unjudged: Object.freeze([]),
  changes: Object.freeze([])
})

function changeKey(leg: SharpMoveLeg, observedAt: string): string {
  return `${leg}@${observedAt}`
}

export function judgeMarketStateLegRecovery(tick: MarketStateLegRecoveryTick): MarketStateLegRecoveryJudgment {
  const observedAt = sharpMoveTickBucketStart(tick.tickBucketStart)
  // 拍桶读不出来就没有能去重、能放置的记录：交给调用方按「窗口不连续」处置，不在这里猜。
  if (observedAt === undefined) return emptyJudgment

  const judged: SharpMoveLeg[] = []
  const unjudged: { leg: SharpMoveLeg; reason: 'gap' | 'failed' | 'index-real' }[] = []
  const changes: MarketStateLegChange[] = []

  for (const leg of sharpMoveLegs) {
    // 真实纳指先判：那一拍本来就可能没有 5 分钟 K，把它报成缺腿是在说数据源的事说错了。
    if (leg === 'index' && tick.indexSource === 'real') {
      unjudged.push({ leg, reason: 'index-real' })
      continue
    }

    const reading = tick.legs[leg]
    if (reading?.state === 'read') {
      judged.push(leg)
      // 上一次落地是缺的 → 这第一次读到就报恢复，不等下一拍。
      if (tick.previousLanded?.[leg] === 'missing') {
        changes.push(Object.freeze({
          leg,
          kind: 'recovered' as const,
          observedAt,
          dedupeKey: changeKey(leg, observedAt)
        }))
      }
      continue
    }

    // 没读到：缺的腿不出现同样算缺（调用方漏填不当作「读到了」）。
    const reason = reading?.state === 'missing' ? reading.reason : 'gap'
    unjudged.push({ leg, reason })
    if (tick.previousLanded?.[leg] === 'available') {
      changes.push(Object.freeze({
        leg,
        kind: 'lost' as const,
        reason,
        observedAt,
        dedupeKey: changeKey(leg, observedAt)
      }))
    }
  }

  return Object.freeze({
    judged: Object.freeze(judged),
    unjudged: Object.freeze(unjudged),
    changes: Object.freeze(changes)
  })
}
