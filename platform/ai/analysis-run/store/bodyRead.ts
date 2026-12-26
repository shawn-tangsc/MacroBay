import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisSummary } from '../contracts/analysisOutput'
import { analysisNarrativeSectionOrder } from '../contracts/sessionDialogue'

/**
 * 「这次分析写了什么、为什么跑」的读口（Chief 2026-12-12）。
 *
 * 殿的详情抽屉只渲染「结论 + 对象 + 可见字段」，读者看不到分析正文那一大块——而它其实在库里
 * （`mi_analysis_summaries.payload_json.conclusion`）。这个读口只做两件事：**按读者顺序取段落**、
 * **把触发键翻成人话**，不造句、不翻译、不补空段。
 *
 * 三条边界：
 * 1. **有哪段给哪段**：`change` → `causalChain` → `conditions` → `summary`；空串与空数组跳过。
 * 2. **原文照给**：文案就是模型写的（`proseLanguage` 那一份），这里不翻译、不改写、不截断。
 * 3. **翻不出就中性说法**：绝不把 `signal.capital.stablecoin-daily-arrival` 这种内部 id 印给读者。
 */

export type AnalysisBody = Readonly<{
  /** 读者顺序的分析段落（只有非空段）。 */
  paragraphs: readonly string[]
  /** 结构化的数据缺口（与正文分开；只在有内容时给）。 */
  dataGaps?: readonly string[]
  /** 「这次为什么跑」的人话；翻不出来是中性说法，不是 id。 */
  triggerReason?: string
}>

export type AnalysisBodyReader = Readonly<{
  getSummaryForRun: (runId: string) => AnalysisSummary | undefined
  getRun: (runId: string) => AnalysisRun | undefined
}>

type Language = 'zh-CN' | 'en-US'

/** 规则/触发键 → 人话。键是内部名，**只做查表**，绝不上屏；查不到走中性说法。 */
const TRIGGER_REASON: Readonly<Record<Language, Readonly<Record<string, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({
    'signal.capital.stablecoin-daily-arrival': '稳定币日频数据到货',
    'signal.capital.stablecoin-daily-jump': '稳定币单日跳变',
    'signal.capital.stablecoin-flow-7d': '稳定币 7 日净流',
    'signal.capital.stablecoin-direction-flip': '稳定币流向翻转',
    'signal.etf-flows.etf-flow-anomaly': 'ETF 资金流异常',
    'signal.market-state.sharp-move': '市场急动',
    'signal.market-state.range-break': '区间突破',
    'signal.market-state.reading-flip': '读数翻面',
    'signal.ust-rates.curve-shift': '美债曲线变化',
    'signal.ust-rates.policy-path-repricing': '利率路径重定价',
    'signal.news-sentiment.strong-story': '重点舆情',
    'signal.open-interest.oi-liquidation-proxy': '持仓骤降',
    'signal.open-interest.oi-short-liquidation-proxy': '空头被清',
    'signal.open-interest.crowd-buildup': '拥挤度累积',
    'signal.open-interest.liq-band-near': '临近强平带',
    'signal.open-interest.new-long': '新多进场',
    'signal.open-interest.new-short': '新空在堆',
    'signal.open-interest.short-covering': '空头回补',
    'signal.open-interest.divergence': '大户与散户背离',
    'signal.open-interest.oi-flush': '多头被清确认',
    'signal.open-interest.positioning-reading-cross': '日常读数跨档',
    'signal.funding-rate.funding-sign-flip': '资金费率符号反转',
    'signal.funding-rate.funding-pre-settlement': '结算前预估费率',
    'schedule.positioning.settlement': '资金费率结算点快评',
    'calendar.refresh': '日历数据更新',
    'manual.refresh': '你手动触发',
    'manual.initial': '你手动触发',
    'schedule.asia.open': '亚洲盘开盘',
    'schedule.europe.open': '欧洲盘开盘',
    'schedule.us.open': '美洲盘开盘'
  }),
  'en-US': Object.freeze({
    'signal.capital.stablecoin-daily-arrival': 'Stablecoin data day arrived',
    'signal.capital.stablecoin-daily-jump': 'Stablecoin one-day jump',
    'signal.capital.stablecoin-flow-7d': 'Stablecoin 7-day net flow',
    'signal.capital.stablecoin-direction-flip': 'Stablecoin flow reversal',
    'signal.etf-flows.etf-flow-anomaly': 'ETF flow anomaly',
    'signal.market-state.sharp-move': 'Sharp market move',
    'signal.market-state.range-break': 'Range break',
    'signal.market-state.reading-flip': 'Reading flip',
    'signal.ust-rates.curve-shift': 'Treasury curve shift',
    'signal.ust-rates.policy-path-repricing': 'Policy path repricing',
    'signal.news-sentiment.strong-story': 'Top story',
    'signal.open-interest.oi-liquidation-proxy': 'Open interest slide',
    'signal.open-interest.oi-short-liquidation-proxy': 'Shorts flushed',
    'signal.open-interest.crowd-buildup': 'Crowding building',
    'signal.open-interest.liq-band-near': 'Liquidation band nearby',
    'signal.open-interest.new-long': 'New longs entering',
    'signal.open-interest.new-short': 'New shorts building',
    'signal.open-interest.short-covering': 'Short covering',
    'signal.open-interest.divergence': 'Large traders vs crowd divergence',
    'signal.open-interest.oi-flush': 'Long flush confirmed',
    'signal.open-interest.positioning-reading-cross': 'Daily reading crossed a tier',
    'signal.funding-rate.funding-sign-flip': 'Funding sign flip',
    'signal.funding-rate.funding-pre-settlement': 'Pre-settlement funding',
    'schedule.positioning.settlement': 'Funding settlement flash',
    'calendar.refresh': 'Calendar updated',
    'manual.refresh': 'You triggered it',
    'manual.initial': 'You triggered it',
    'schedule.asia.open': 'Asian open',
    'schedule.europe.open': 'European open',
    'schedule.us.open': 'US open'
  })
})

/** 模块档兜底：精确规则名不在表里时按模块给一句话，仍然不是 id。 */
const MODULE_REASON: Readonly<Record<Language, Readonly<Record<string, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({
    capital: '资金面规则触发', 'etf-flows': 'ETF 资金流规则触发', 'market-state': '市场状态规则触发',
    'ust-rates': '美债利率规则触发', 'news-sentiment': '重点舆情触发', 'open-interest': '永续持仓规则触发',
    'funding-rate': '资金费率规则触发', 'macro-calendar': '日历发布触发'
  }),
  'en-US': Object.freeze({
    capital: 'Capital rule fired', 'etf-flows': 'ETF flow rule fired', 'market-state': 'Market state rule fired',
    'ust-rates': 'Treasury rate rule fired', 'news-sentiment': 'Top story', 'open-interest': 'Positioning rule fired',
    'funding-rate': 'Funding rate rule fired', 'macro-calendar': 'Calendar release'
  })
})

const NEUTRAL: Readonly<Record<Language, string>> = Object.freeze({ 'zh-CN': '规则触发', 'en-US': 'Rule fired' })

/**
 * 触发键 / 原因码 → 人话。
 *
 * 顺序：精确键 → 模块档 → 原因码档 → 中性说法。**任何情况下都不返回内部 id**——翻不出来时
 * 少说一句，而不是把 `signal.capital.x` 印给读者。
 */
export function analysisTriggerReasonOf(input: Readonly<{
  triggerKey?: string | undefined
  reasonCode?: string | undefined
  language?: Language
}>): string {
  const language = input.language ?? 'zh-CN'
  const table = TRIGGER_REASON[language]
  const key = input.triggerKey?.trim() ?? ''
  const exact = table[key]
  if (exact !== undefined) return exact
  // `signal.<module>.<rule>`：规则名没登记时按模块给一句。
  const segments = key.split('.')
  if (segments[0] === 'signal' && segments[1] !== undefined) {
    const byModule = MODULE_REASON[language][segments[1]]
    if (byModule !== undefined) return byModule
  }
  // 原因码档：只认「为什么跑」，不把拒绝码翻成「跑了」。
  if (input.reasonCode === 'signal-high-triggered' || input.reasonCode === 'signal-medium-triggered') return NEUTRAL[language]
  return NEUTRAL[language]
}

/**
 * 这次分析的正文段落与触发原因。
 *
 * 没有摘要（那次运行没产出结论，或记录已清理）→ `undefined`：调用方写「没有记录内容」，
 * 而不是把一段空数组画成一个空块。
 */
export function analysisBodyOf(
  reader: AnalysisBodyReader,
  runId: string,
  options: Readonly<{ language?: Language; reasonCode?: string }> = {}
): AnalysisBody | undefined {
  const summary = reader.getSummaryForRun(runId)
  if (summary === undefined) return undefined
  // 摘要是 `AnalysisSummary`，`conclusion` 在契约上可缺（旧记录/别的档）：缺就当没有段落。
  const conclusion: Partial<AnalysisSummary['conclusion']> = summary.conclusion ?? {}
  const paragraphs: string[] = []
  const push = (value: unknown): void => {
    if (typeof value === 'string' && value.trim() !== '') paragraphs.push(value.trim())
  }
  /**
   * 多轮问答那几档的正文在 `sessionNarrative` 里：旧四段按读者顺序读，
   * 单段档（如戌狗）只落 `report`，正文就是这一段；`conclusion.change/causalChain`
   * 只是其中部分的副本，只读它会把整段丢掉。
   */
  // `sessionNarrative` 是能力扩展字段，平台摘要信封不声明它：只读存在性，不把它写进平台契约。
  const narrative = (summary as AnalysisSummary & Readonly<{ sessionNarrative?: Readonly<Record<string, unknown>> }>).sessionNarrative
  const hasNarrative = narrative !== undefined && analysisNarrativeSectionOrder.some(
    key => typeof narrative[key] === 'string' && String(narrative[key]).trim() !== ''
  )
  if (hasNarrative) {
    for (const key of analysisNarrativeSectionOrder) push(narrative[key])
  } else {
    // 结构化那几档：读者顺序 变化 → 因果 → 条件 → 结论摘要，不另造句子。
    push(conclusion.change)
    push(conclusion.causalChain)
    for (const condition of conclusion.conditions ?? []) push(condition)
    push(conclusion.summary)
  }
  const run = reader.getRun(runId)
  const dataGaps = (conclusion.dataGaps ?? []).filter((gap): gap is string => typeof gap === 'string' && gap.trim() !== '')
  return Object.freeze({
    paragraphs: Object.freeze(paragraphs),
    ...(dataGaps.length === 0 ? {} : { dataGaps: Object.freeze(dataGaps) }),
    ...(run === undefined && options.reasonCode === undefined
      ? {}
      : { triggerReason: analysisTriggerReasonOf({ triggerKey: run?.triggerKey, reasonCode: options.reasonCode, ...(options.language === undefined ? {} : { language: options.language }) }) })
  })
}
