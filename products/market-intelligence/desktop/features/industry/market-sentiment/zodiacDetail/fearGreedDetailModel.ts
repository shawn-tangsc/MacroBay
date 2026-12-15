/**
 * 十二生肖殿 · 详情抽屉里「寅虎 · 情绪交易所 · 情绪研判」的内容模型。
 *
 * 原型：`docs-private/05-desktop/ui-audit/prototypes/2026-12-12-十二生肖殿-寅虎详情抽屉-v1.html`
 * （用户 2026-12-12 批准 1:1 实现）。这里**只做取数与缺席判定**：不拼句子、不写中文——
 * 每一行的标签与值都只给 i18n 键与参数，由渲染层解析；这样两种语言都不会出现硬编码。
 *
 * 三条口径：
 * 1. **四块顺序固定**：结论 → 读数 → 依据 → 失效条件；块内行序固定。
 * 2. **没有就不画**：哪一路事实缺席就少那一行/那一块，不写「暂无」「—」。
 * 3. **时点各自带**：每行的时点来自它自己的事实（UTC），不共用；格式化在渲染层按读者时区走。
 *
 * 数据来源与工作记录同一份冻结快照：`analysis.facts` 的 metric/value/observedAt；
 * 结论取本次运行第四问首句（expectation 的首句，原样不加工）；
 * 失效条件只取 `analysis.scenarios[].invalidation`；没有它就不画。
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
  /** 标签的 i18n 键。 */
  labelKey: string
  /** 值的 i18n 模板键（模板里的占位由 `params` 填）。 */
  valueKey: string
  params?: Readonly<Record<string, string | number>>
  /** 这一行自己的时点（ISO，UTC）；缺席就不画时点列。 */
  observedAt?: string
  /** 读数块的行是强调行（原型 `.row--strong`：13px/500），依据块是 12px。 */
  strong?: true
}>

export type FearGreedDetailView = Readonly<{
  /** 结论：分数、档位词键、方向键、一句判断；没有判断就是第二态。 */
  verdict: Readonly<{
    score: number
    bandKey?: string
    directionKey?: string
    judgement?: string
  }>
  readings: readonly FearGreedDetailRow[]
  readingsObservedAt?: string
  evidence: readonly FearGreedDetailRow[]
  invalidation?: string
  /** 第二态：这一跑没有结论段时，最上只放「当前状态」（档位/与上次发布/档内连续）。 */
  currentState?: readonly FearGreedDetailRow[]
}>

export const FEAR_GREED_DETAIL_KEY = 'pages.intelligence.portal.dashboard.workLog.detail.tiger'
const KEY = FEAR_GREED_DETAIL_KEY

const BAND_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'extreme-fear': `${KEY}.band.extremeFear`,
  fear: `${KEY}.band.fear`,
  neutral: `${KEY}.band.neutral`,
  greed: `${KEY}.band.greed`,
  'extreme-greed': `${KEY}.band.extremeGreed`
})

const DIRECTION_KEYS: Readonly<Record<string, string>> = Object.freeze({
  偏多: `${KEY}.directionLong`,
  偏空: `${KEY}.directionShort`,
  震荡: `${KEY}.directionRange`,
  long: `${KEY}.directionLong`,
  short: `${KEY}.directionShort`,
  range: `${KEY}.directionRange`
})

const STANCE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  bearish: `${KEY}.stance.bearish`,
  bullish: `${KEY}.stance.bullish`,
  unpriced: `${KEY}.stance.unpriced`
})

/** 结论段的第一句：到第一个句号；取不到就是 undefined（不拼、不换词）。 */
export function firstSentenceOf(text: string | undefined): string | undefined {
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const end = trimmed.indexOf('。')
  return end === -1 ? trimmed : trimmed.slice(0, end + 1)
}

function numericFact(facts: readonly FearGreedDetailFact[], metric: string): FearGreedDetailFact | undefined {
  return facts.find((fact) => fact.metric === metric && typeof fact.value === 'number')
}

function textFact(facts: readonly FearGreedDetailFact[], metric: string): FearGreedDetailFact | undefined {
  return facts.find((fact) => fact.metric === metric && typeof fact.value === 'string' && fact.value !== '')
}

/** 带符号的点数：正数带 +，负数保留 -（与原型一致）。 */
function signedPoints(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`
}

/** 有解析源才出这一页；连指数都没有就整页不画（空态由外壳决定）。 */
export function fearGreedDetailOf(analysis: FearGreedDetailAnalysis | undefined): FearGreedDetailView | undefined {
  if (analysis === undefined) return undefined
  const index = numericFact(analysis.facts, 'fear-greed-index')
  if (index === undefined) return undefined
  const score = Number(index.value)

  const bandFact = textFact(analysis.facts, 'fear-greed-band')
  const bandKey = bandFact === undefined ? undefined : BAND_KEYS[String(bandFact.value)]
  const previousFact = textFact(analysis.facts, 'fear-greed-previous-band')
  const previousKey = previousFact === undefined ? undefined : BAND_KEYS[String(previousFact.value)]
  const change = numericFact(analysis.facts, 'fear-greed-change-points')
  const streak = numericFact(analysis.facts, 'fear-greed-band-streak-days')

  const judgement = firstSentenceOf(analysis.narrative?.expectation)
  const directionKey = analysis.narrative?.direction === undefined ? undefined : DIRECTION_KEYS[analysis.narrative.direction]

  const at = (fact: FearGreedDetailFact | undefined) => (fact?.observedAt === undefined ? {} : { observedAt: fact.observedAt })

  const readings: FearGreedDetailRow[] = [
    { labelKey: `${KEY}.index`, valueKey: `${KEY}.value.number`, params: { value: score }, strong: true, ...at(index) }
  ]
  if (bandKey !== undefined) readings.push({ labelKey: `${KEY}.bandLabel`, valueKey: bandKey, strong: true, ...at(bandFact) })
  if (change !== undefined) {
    readings.push({
      labelKey: `${KEY}.change`,
      valueKey: `${KEY}.value.points`,
      params: { points: signedPoints(Number(change.value)) },
      strong: true,
      ...at(change)
    })
  }

  const evidence: FearGreedDetailRow[] = []
  if (bandKey !== undefined && previousKey !== undefined && change !== undefined) {
    const crossed = bandKey !== previousKey
    evidence.push({
      labelKey: `${KEY}.bandMove`,
      valueKey: crossed ? `${KEY}.value.bandCross` : `${KEY}.value.bandSame`,
      params: crossed
        ? { previous: previousKey, band: bandKey, points: signedPoints(Number(change.value)) }
        : { points: signedPoints(Number(change.value)) },
      ...at(change)
    })
  }
  const skew = numericFact(analysis.facts, 'option-skew-risk-reversal-points')
  if (skew !== undefined) {
    const skewChange = numericFact(analysis.facts, 'option-skew-change-5d-points')
    evidence.push({
      labelKey: `${KEY}.skew`,
      valueKey: skewChange === undefined ? `${KEY}.value.skewOnly` : `${KEY}.value.skew`,
      params: {
        points: Number(skew.value),
        ...(skewChange === undefined ? {} : { change: signedPoints(Number(skewChange.value)) })
      },
      ...at(skew)
    })
  }
  // 价格与情绪背离：只认快照里的 divergence-* 事实，且只在立场有词时才画（没有就不画）。
  const divergence = analysis.facts.find((fact) => fact.metric.startsWith('divergence-') && typeof fact.value === 'string')
  const stanceKey = divergence === undefined ? undefined : STANCE_KEYS[String(divergence.value)]
  if (divergence !== undefined && stanceKey !== undefined) {
    evidence.push({ labelKey: `${KEY}.divergence`, valueKey: stanceKey, ...at(divergence) })
  }

  // 没有判断就没有可失效的东西：第二态不画失效条件。
  const invalidation = judgement === undefined
    ? undefined
    : analysis.scenarios
        ?.map((scenario) => scenario.invalidation)
        .find((statement) => typeof statement === 'string' && statement.trim() !== '')
        ?.trim()

  const currentState: FearGreedDetailRow[] | undefined = judgement === undefined
    ? [
        ...(bandKey === undefined ? [] : [{ labelKey: `${KEY}.bandLabel`, valueKey: bandKey, ...at(bandFact) }]),
        ...(change === undefined
          ? []
          : [{ labelKey: `${KEY}.change`, valueKey: `${KEY}.value.points`, params: { points: signedPoints(Number(change.value)) }, ...at(change) }]),
        ...(streak === undefined ? [] : [{ labelKey: `${KEY}.streak`, valueKey: `${KEY}.value.days`, params: { days: Number(streak.value) } }])
      ]
    : undefined

  return Object.freeze({
    verdict: Object.freeze({
      score,
      ...(bandKey === undefined ? {} : { bandKey }),
      ...(directionKey === undefined ? {} : { directionKey }),
      ...(judgement === undefined ? {} : { judgement })
    }),
    readings: Object.freeze(readings),
    ...(index.observedAt === undefined ? {} : { readingsObservedAt: index.observedAt }),
    evidence: Object.freeze(evidence),
    ...(invalidation === undefined ? {} : { invalidation }),
    ...(currentState === undefined ? {} : { currentState: Object.freeze(currentState) })
  })
}
