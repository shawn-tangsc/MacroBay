import { marketCalendarCodeTable } from '@capabilities/event-watch/browser'
import type { ClockScheduleMetric } from './clockCardModel'
import { clockDayGap } from './clockCardModel'

/**
 * 时钟卡的挂点输入：**日程给日期、卡片读数给值**。
 *
 * 两样缺一不可，而且各有唯一来源：
 * - **日期与周期 P 只从日程读**（`readCalendarMonth` 那条按月读）。P = 上一期与再上一期的间隔，
 *   这是「同一指标相邻两次发布」的唯一算法；从期次月份推 P 是猜，不做。
 * - **值只从卡片读数读**（`macroIndicatorClient.read(asOf)` 的 facts）——**与抽屉同一次读数**，
 *   两处各读一遍迟早出现「卡上和抽屉里数字不一样」。
 *
 * 政策利率没有「日程 + 值」两份：会议日来自政策读数，值取盘口主推档概率。
 */
/**
 * 环上的指标清单：**不再写死两档**（用户 2026-11-21：一级指标都要有，PCE 也在）。
 *
 * 取码表里 `tier === 1 && status === 'active'` 的全部 metric 码（今天 12 个），概念串走
 * `metricConceptOf`——同一概念的季调/未季调变体对读者是同一个指标，匹配时一律按概念。
 *
 * 名字来自码表（`zhShort` / `enShort`），`clockCardText.names` 只是它的语言投影；
 * 两处不一致会由守卫用例当场红，不靠人记。
 */
/**
 * 每个一级概念的牌面名字键（与 `clockCardText.names` 同名）。
 * **新增一级码必须在这里登记**，否则守卫红——这是「以后加一级指标环不会静默漏掉」的判据。
 */
export const clockRingNameKeys: Readonly<Record<string, string>> = Object.freeze({
  'US.CPI.YOY': 'cpiYoy', 'US.CPI.MOM': 'cpiMom',
  'US.CORE_CPI.YOY': 'coreCpiYoy', 'US.CORE_CPI.MOM': 'coreCpiMom',
  'US.PCE.YOY': 'pceYoy', 'US.PCE.MOM': 'pceMom',
  'US.CORE_PCE.YOY': 'corePceYoy', 'US.CORE_PCE.MOM': 'corePceMom',
  'US.NONFARM.CHANGE': 'nonfarmPayrolls', 'US.UNEMPLOYMENT.RATE': 'unemploymentRate',
  'US.AHE.YOY': 'aheYoy', 'US.AHE.MOM': 'aheMom'
})

/**
 * 码表里全部一级 active 概念（顺序按码排序，稳定）。
 *
 * 概念串由调用方注入的 `metricConceptOf` 给出（概念表留产品，不在能力包内持有）。
 */
export function clockRingConcepts(
  metricConceptOf: (metricKey: string) => string
): readonly Readonly<{ concept: string; nameKey: string }>[] {
  return Object.freeze(
    Object.entries(marketCalendarCodeTable)
      .filter(([, row]) => row.tier === 1 && row.status === 'active')
      .map(([code]) => ({ code, concept: metricConceptOf(code) }))
      .sort((left, right) => left.code.localeCompare(right.code))
      .map(({ concept }) => {
        const nameKey = clockRingNameKeys[concept]
        // 没登记名字就抛：这是开发期契约错误，比「环上少一个指标」更容易被发现。
        if (nameKey === undefined) throw new Error(`一级概念缺少名字键：${concept}`)
        return Object.freeze({ concept, nameKey })
      })
  )
}

/** 日程里这张卡要读的字段；缺 `measureKeys` 的行不参与匹配（不按名字猜）。 */
export type ClockScheduleEvent = Readonly<{ scheduledAt: string; measureKeys?: readonly string[] }>

/** 卡片读数的一行：值、上一期、下一期与预期。字段名与 `MacroIndicatorCardFact` 一致。 */
export type ClockCardFact = Readonly<{
  metricKey: string
  releasedAt?: string
  value?: number
  previousAsPublished?: number
  unit?: 'percent' | 'thousands'
  /** 本期共识（数据商问卷）：窗口内「已发布」那一态拿它算「高于/低于预期」。 */
  consensus?: Readonly<{ value: number }>
  next?: Readonly<{
    releaseAt: string
    expected?: Readonly<{ value: number; provenance?: 'market-implied' | 'source-survey' }>
  }>
}>

export type ClockPolicyReading = Readonly<{
  meetingDate: string
  /** 主推档与它的概率：标签必须按 `outcome` 生成，不能写死「维持不变」。 */
  probability?: Readonly<{ value?: number; outcome?: string }> | undefined
}>

export function clockScheduleMetrics(input: Readonly<{
  /** 指标码 → 概念串；由调用方注入（概念表留产品）。 */
  metricConceptOf: (metricKey: string) => string
  /** 显示时区的「今天」（`YYYY-MM-DD`），由调用方给。 */
  today: string
  events: readonly ClockScheduleEvent[]
  facts: readonly ClockCardFact[]
  policy?: ClockPolicyReading
  /**
   * **日历源给的市场预期**（概念 → 已格式化的值，用户 2026-12-04）。
   *
   * 与盘口那条**并列**、不互相顶：两个都有就都显示，只有一个就显示那一个，都没有才是「暂无预期」。
   * 它来自同一次月读（与结构日同一份 `asOf`），不是第二遍查询。
   */
  surveyExpectations?: Readonly<Record<string, string>>
}>): readonly ClockScheduleMetric[] {
  const metrics: ClockScheduleMetric[] = []
  for (const metric of clockRingConcepts(input.metricConceptOf)) {
    const isThisConcept = (metricKey: string): boolean => input.metricConceptOf(metricKey) === metric.concept
    const fact = input.facts.find((entry) => isThisConcept(entry.metricKey))
    /**
     * 日程里的每一场发布：**日期算天数、时刻算中央窗口**（42 号文件 §二：按时刻，不按日期）。
     * 两个都留，不许在读取层就把时刻丢掉——丢掉之后中央就只能按日算，窗口会差半天。
     */
    const releases = input.events
      .filter((event) => (event.measureKeys ?? []).some((key) => isThisConcept(key)) && Number.isFinite(Date.parse(event.scheduledAt)))
      .map((event) => ({ date: clockDateOf(event.scheduledAt), at: event.scheduledAt }))
      .sort((left, right) => left.date.localeCompare(right.date) || left.at.localeCompare(right.at))
    const past = releases.filter((entry) => entry.date <= input.today)
    const lastRelease = past.at(-1) ?? (fact?.releasedAt === undefined ? undefined : { date: clockDateOf(fact.releasedAt), at: fact.releasedAt })
    const previousRelease = past.at(-2)
    // 下一期：日程里「今天之后」最近一条；日程没有就用读数里的 `next.releaseAt`（同一份日历的读模型）。
    const scheduleNext = releases.find((entry) => entry.date > input.today)
    const nextRelease = scheduleNext ?? (fact?.next === undefined ? undefined : { date: clockDateOf(fact.next.releaseAt), at: fact.next.releaseAt })
    const periodDays = lastRelease === undefined ? undefined
      : previousRelease !== undefined ? clockDayGap(previousRelease.date, lastRelease.date)
        : nextRelease !== undefined ? clockDayGap(lastRelease.date, nextRelease.date)
          : undefined
    /** 本期实际减本期共识：两个都齐才算，缺一个就不给（不拿上期或盘口顶）。 */
    const delta = fact?.value === undefined || fact.consensus?.value === undefined ? undefined : fact.value - fact.consensus.value
    metrics.push({
      // 牌的身份用概念串：同一概念的两个变体不会在卡上分成两个指标。
      metricKey: metric.concept,
      nameKey: metric.nameKey,
      ...(lastRelease === undefined ? {} : {
        lastRelease: {
          date: lastRelease.date,
          at: lastRelease.at,
          ...(fact === undefined ? {} : formatFactValue(fact))
        }
      }),
      ...(nextRelease === undefined ? {} : {
        nextRelease: {
          date: nextRelease.date,
          at: nextRelease.at,
          ...(fact?.next?.expected === undefined ? {} : { expected: formatNumber(fact.next.expected.value, fact.unit) }),
          /**
           * **这个候选有没有盘口预期**（用户 2026-11-21）：环上只挂「有盘口预期的」那一个；
           * 数据商问卷值不算——那是另一条链，不能顶上去假装有盘口。
           */
          ...(fact?.next?.expected?.provenance === 'market-implied' ? { expectedFromMarket: true as const } : {}),
          // 日历源共识：与盘口并列的第二条预期（有才带，没有不给空串）。
          ...(input.surveyExpectations?.[metric.concept] === undefined
            ? {} : { surveyExpected: input.surveyExpectations[metric.concept]! })
        }
      }),
      ...(periodDays === undefined || !Number.isFinite(periodDays) || periodDays <= 0 ? {} : { periodDays }),
      // 中央「窗口内」那几态要的三个值：本期实际、上一期、本期共识。缺哪个就不给哪个。
      ...(fact?.value === undefined ? {} : { actualValue: formatNumber(fact.value, fact.unit) }),
      ...(fact?.previousAsPublished === undefined ? {} : { previousValue: formatNumber(fact.previousAsPublished, fact.unit) }),
      ...(fact?.consensus === undefined ? {} : { consensusValue: formatNumber(fact.consensus.value, fact.unit) }),
      ...(delta === undefined ? {} : {
        deltaAmount: formatSigned(delta, fact?.unit),
        deltaDirection: delta >= 0 ? 'above' as const : 'below' as const
      })
    })
  }
  const policy = input.policy
  if (policy !== undefined && Number.isFinite(Date.parse(policy.meetingDate))) {
    const probability = policy.probability?.value
    metrics.push({
      metricKey: 'US.TARGET_RATE.DECISION',
      nameKey: 'policyRate',
      nextRelease: {
        date: clockDateOf(policy.meetingDate),
        ...(probability === undefined ? {} : { expected: `${(probability * 100).toFixed(1)}%` })
      },
      ...(policy.probability?.outcome === undefined ? {} : { policyOutcome: policy.probability.outcome })
    })
  }
  return metrics
}

/** 牌的数值：这一期有值就写这一期；没有就写上一期（并标明是「之前那次的结果」由文案层决定）。 */
function formatFactValue(fact: ClockCardFact): Readonly<{ value?: string }> {
  const value = fact.value ?? fact.previousAsPublished
  return value === undefined ? {} : { value: formatNumber(value, fact.unit) }
}

/** 数值格式只有一处：百分比两位小数、千人一位千分位带符号；不是这两档就不加单位。 */
export function formatNumber(value: number, unit: ClockCardFact['unit']): string {
  if (unit === 'percent') return `${value.toFixed(2)}%`
  if (unit === 'thousands') return `${value >= 0 ? '+' : '−'}${Math.abs(Math.round(value))}K`
  return String(value)
}

/**
 * 与共识的差：百分比按**百分点**写（`+0.10pp`），千人按 `±K`。
 * 这里只给数值差，方向（高于/低于）由文案表决定，模型不碰句子。
 */
export function formatSigned(value: number, unit: ClockCardFact['unit']): string {
  const sign = value < 0 ? '−' : '+'
  if (unit === 'percent') return `${sign}${Math.abs(value).toFixed(2)}pp`
  if (unit === 'thousands') return `${sign}${Math.abs(Math.round(value))}K`
  return `${sign}${Math.abs(value)}`
}

/** `2026-11-13T13:30:00.000Z` → `2026-11-13`：日期来自日程，按日程自己的日历日算天数。 */
export function clockDateOf(instant: string): string {
  return instant.slice(0, 10)
}
