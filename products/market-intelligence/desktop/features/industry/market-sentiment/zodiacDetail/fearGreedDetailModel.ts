/**
 * 十二生肖殿 · 详情抽屉里「寅虎 · 情绪交易所 · 情绪研判」的内容模型。
 *
 * 原型：`docs-private/05-desktop/ui-audit/prototypes/2026-12-12-十二生肖殿-寅虎详情抽屉-v1.html`
 * （用户 2026-12-12 批准 1:1 实现）。这里**只做取数与缺席判定**，不含任何样式；
 * 四块的顺序与「没有就不画」写在这一层，界面照它渲染。
 *
 * 三条口径：
 * 1. **四块顺序固定**：结论 → 读数 → 依据 → 失效条件；每块内部行序固定。
 * 2. **没有就不画**：哪一路事实缺席，就少那一行/那一块，不写「暂无」「—」。
 * 3. **时点各自带**：每一条读数的时点来自它自己的事实，不共用、不合并。
 *    这里是原始时刻（UTC），格式化由渲染层按读者时区走统一格式化。
 *
 * 数据来源（与工作记录同一份冻结快照）：`analysis.facts` 的 metric/value/observedAt，
 * 结论取本次运行的第四问首句（`analysis.narrative.expectation` 的首句，原样、不加工），
 * 失效条件只取 `analysis.scenarios[].invalidation`（结构化那条），都没有就不画。
 */
export type FearGreedDetailFact = Readonly<{
  metric: string
  value: string | number | null
  observedAt?: string
}>

export type FearGreedDetailAnalysis = Readonly<{
  narrative?: Readonly<{ expectation?: string; direction?: string; confidence?: string }>
  facts: readonly FearGreedDetailFact[]
  scenarios?: readonly Readonly<{ invalidation?: string }>[]
}>

export type FearGreedDetailRow = Readonly<{
  /** i18n 键：标签。 */
  labelKey: string
  /** 已格式化的值（数字与单位在本层拼好，渲染层不再算）。 */
  value: string
  /** 这一行自己的时点（ISO，UTC）；没有就不给，渲染层不画时点列。 */
  observedAt?: string
  /** 读数块的行是强调行（原型 `.row--strong`：13px/500），依据块是 12px。 */
  strong?: true
}>

export type FearGreedDetailView = Readonly<{
  /** 结论：分数 + 档位 + 方向 + 一句判断；`judgement` 缺席就是一跑没有结论段（第二态）。 */
  verdict: Readonly<{
    score: number
    band?: string
    directionKey?: string
    judgement?: string
  }>
  /** 读数块：指数、档位、与上次发布。数据时点写在块头（同一份快照的同一时刻）。 */
  readings: readonly FearGreedDetailRow[]
  readingsObservedAt?: string
  /** 依据块：跨档变化、期权情绪、（有背离事实时的）价格与情绪背离。 */
  evidence: readonly FearGreedDetailRow[]
  /** 失效条件：只有结构化那条存在时才给。 */
  invalidation?: string
  /**
   * 第二态（这一跑没有结论段时）：最上只放「当前状态」——档位、与上一次发布的差、档内连续天数。
   * 依据照给，失效条件不画（没有判断可失效）。
   */
  currentState?: readonly FearGreedDetailRow[]
}>

const BAND_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'extreme-fear': '极端恐惧',
  fear: '恐惧',
  neutral: '中性',
  greed: '贪婪',
  'extreme-greed': '极端贪婪'
})

const DIRECTION_KEYS: Readonly<Record<string, string>> = Object.freeze({
  '偏多': 'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionLong',
  '偏空': 'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionShort',
  '震荡': 'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionRange',
  long: 'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionLong',
  short: 'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionShort',
  range: 'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionRange'
})

const KEY = 'pages.intelligence.portal.dashboard.workLog.detail.tiger'

/** 结论段的第一句：到第一个句号；取不到就是 undefined（不拼、不换词）。 */
export function firstSentenceOf(text: string | undefined): string | undefined {
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const end = trimmed.indexOf('。')
  return end === -1 ? trimmed : trimmed.slice(0, end + 1)
}

/** 一条事实的数值：数字照收，字符串里的数不抽（那是渲染层的事，模型层不猜）。 */
function numericFact(facts: readonly FearGreedDetailFact[], metric: string): FearGreedDetailFact | undefined {
  return facts.find((fact) => fact.metric === metric && typeof fact.value === 'number')
}

function textFact(facts: readonly FearGreedDetailFact[], metric: string): FearGreedDetailFact | undefined {
  return facts.find((fact) => fact.metric === metric && typeof fact.value === 'string' && fact.value !== '')
}

/** 有解析源才出这一页；连指数都没有就整页不画（由调用方决定空态）。 */
export function fearGreedDetailOf(analysis: FearGreedDetailAnalysis | undefined): FearGreedDetailView | undefined {
  if (analysis === undefined) return undefined
  const index = numericFact(analysis.facts, 'fear-greed-index')
  if (index === undefined) return undefined
  const score = Number(index.value)

  const bandKey = textFact(analysis.facts, 'fear-greed-band')
  const band = bandKey === undefined ? undefined : BAND_NAMES[String(bandKey.value)]
  const previousBandKey = textFact(analysis.facts, 'fear-greed-previous-band')
  const previousBand = previousBandKey === undefined ? undefined : BAND_NAMES[String(previousBandKey.value)]
  const change = numericFact(analysis.facts, 'fear-greed-change-points')
  const streak = numericFact(analysis.facts, 'fear-greed-band-streak-days')

  const judgement = firstSentenceOf(analysis.narrative?.expectation)
  const directionKey = analysis.narrative?.direction === undefined ? undefined : DIRECTION_KEYS[analysis.narrative.direction]

  const readings: FearGreedDetailRow[] = [{ labelKey: `${KEY}.index`, value: String(score), strong: true, ...(index.observedAt === undefined ? {} : { observedAt: index.observedAt }) }]
  if (band !== undefined) {
    readings.push({ labelKey: `${KEY}.band`, value: band, strong: true, ...(bandKey?.observedAt === undefined ? {} : { observedAt: bandKey.observedAt }) })
  }
  if (change !== undefined) {
    const points = Number(change.value)
    readings.push({
      labelKey: `${KEY}.change`,
      value: `${points > 0 ? '+' : ''}${points} 点`,
      strong: true,
      ...(change.observedAt === undefined ? {} : { observedAt: change.observedAt })
    })
  }

  const evidence: FearGreedDetailRow[] = []
  if (band !== undefined && previousBand !== undefined && change !== undefined) {
    const points = Number(change.value)
    const crossed = band !== previousBand
    evidence.push({
      labelKey: `${KEY}.bandMove`,
      value: crossed ? `${previousBand}→${band} · ${points > 0 ? '+' : ''}${points} 点` : `未跨档 · ${points > 0 ? '+' : ''}${points} 点`,
      ...(change.observedAt === undefined ? {} : { observedAt: change.observedAt })
    })
  }
  const skew = numericFact(analysis.facts, 'option-skew-risk-reversal-points')
  if (skew !== undefined) {
    const skewChange = numericFact(analysis.facts, 'option-skew-change-5d-points')
    const delta = skewChange === undefined ? '' : ` · 5 日 ${Number(skewChange.value) > 0 ? '+' : ''}${Number(skewChange.value)} 点`
    evidence.push({
      labelKey: `${KEY}.skew`,
      value: `25Δ 偏斜 ${Number(skew.value)} 点${delta}`,
      ...(skew.observedAt === undefined ? {} : { observedAt: skew.observedAt })
    })
  }
  // 价格与情绪背离：只认快照里的 divergence-* 事实（没有就不画，不在渲染层自己比价格）。
  const divergence = analysis.facts.find((fact) => fact.metric.startsWith('divergence-') && typeof fact.value === 'string')
  if (divergence !== undefined) {
    const stance = String(divergence.value)
    const words = stance === 'bearish' ? '看空' : stance === 'bullish' ? '看多' : stance === 'unpriced' ? '未定价' : stance
    evidence.push({
      labelKey: `${KEY}.divergence`,
      value: `${divergence.metric.slice('divergence-'.length)} · ${words}`,
      ...(divergence.observedAt === undefined ? {} : { observedAt: divergence.observedAt })
    })
  }

  // 没有判断就没有可失效的东西：第二态不画失效条件（Chief 2026-12-12）。
  const invalidation = judgement === undefined ? undefined : analysis.scenarios
    ?.map((scenario) => scenario.invalidation)
    .find((statement) => typeof statement === 'string' && statement.trim() !== '')
    ?.trim()

  return Object.freeze({
    verdict: Object.freeze({
      score,
      ...(band === undefined ? {} : { band }),
      ...(directionKey === undefined ? {} : { directionKey }),
      ...(judgement === undefined ? {} : { judgement })
    }),
    readings: Object.freeze(readings),
    ...(index.observedAt === undefined ? {} : { readingsObservedAt: index.observedAt }),
    evidence: Object.freeze(evidence),
    ...(invalidation === undefined ? {} : { invalidation }),
    ...(judgement === undefined
      ? {
          currentState: Object.freeze([
            ...(band === undefined ? [] : [{ labelKey: `${KEY}.band`, value: band, ...(bandKey?.observedAt === undefined ? {} : { observedAt: bandKey.observedAt }) }]),
            ...(change === undefined ? [] : [{ labelKey: `${KEY}.change`, value: `${Number(change.value) > 0 ? '+' : ''}${Number(change.value)} 点`, ...(change.observedAt === undefined ? {} : { observedAt: change.observedAt }) }]),
            ...(streak === undefined ? [] : [{ labelKey: `${KEY}.streak`, value: `${Number(streak.value)} 天` }])
          ])
        }
      : {})
  })
}

/** 档内连续天数：读数块没有这一行时，第二态的当前状态要用它；独立给出，避免包里再解析一次。 */
export function streakDaysOf(analysis: FearGreedDetailAnalysis | undefined): number | undefined {
  if (analysis === undefined) return undefined
  const streak = numericFact(analysis.facts, 'fear-greed-band-streak-days')
  return streak === undefined ? undefined : Number(streak.value)
}
