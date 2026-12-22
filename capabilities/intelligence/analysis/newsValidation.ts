import { newsObservedAtText } from './newsTimeText'

import type { SourceCatalogReader } from '@capabilities/data-sources'
import type { AgentFact, EvidenceSnapshot } from '@capabilities/briefing/browser'
import {
  MARKET_ANALYSIS_POLICY_PATH_METRICS, NEWS_INTERPRETATION_EFFECTS, NEWS_INTERPRETATION_GAP_ITEMS, NEWS_INTERPRETATION_GAP_STATES,
  NEWS_INTERPRETATION_STANCES,
  type NewsInterpretationBody, type NewsInterpretationCheck, type NewsInterpretationInvalidation,
  type NewsInterpretationParagraphs, type NewsInterpretationRecord, type NewsInterpretationStance
} from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import {
  buildAnalysisReferenceMap,
  untracedProsePercentageDefect as platformUntracedProsePercentageDefect
} from '@platform/ai/analysis-run'
import { newsIdentityRuleOf, withNewsIdentityLine } from './analysisNewsIdentityRule'
import { isCalendarFact, isMarketReading } from './analysisNewsReadingPredicate'

/** 新闻线的百分数出处校验策略：机制在平台，码表与政策概率指标由能力注入。 */
const newsNumberCitationPolicy = Object.freeze({
  policyProbabilityMetric: MARKET_ANALYSIS_POLICY_PATH_METRICS.impliedProbability,
  defects: Object.freeze({
    absent: 'policy-probability-absent',
    conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
    proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
  })
})

/**
 * 新闻线必答校验（R39 §4.3，13 条）。
 *
 * 全部只读 id 与结构：引用是不是快照里的、读数是不是市场事实、两条读数是否重复、矛盾是否
 * 说成矛盾、方向/盯什么/作废条件指不指得到、第二段是否逐字包含了每条被引用事实的
 * `observedAtText`、每个百分数是否有快照出处。
 *
 * **不读句子、不解析时刻。** 唯一跟正文有关的两条都是「字符串逐字来自输入」的事实比对：
 * `news-check-time-missing` 只问第二段有没有那个原串，`news-number-not-in-snapshot` 只问数字
 * 有没有出处。写一个自然语言时间解析器是被禁止的那类校验——写法一变就误拒。
 */
export const newsInterpretationRules = Object.freeze({
  whatMissing: 'news-what-missing',
  stanceInvalid: 'news-stance-invalid',
  citationMissing: 'news-citation-missing',
  checksTooFew: 'news-checks-too-few',
  checkNotMarket: 'news-check-not-market',
  checkNotInSnapshot: 'news-check-not-in-snapshot',
  checkDuplicated: 'news-check-duplicated',
  contradictionMismatch: 'news-contradiction-mismatch',
  verdictMismatch: 'news-verdict-mismatch',
  watchUnresolvable: 'news-watch-unresolvable',
  invalidationUnresolvable: 'news-invalidation-unresolvable',
  /** 2026-12-09 退役：不再要求读数句包含时刻串。常量保留给历史运行行读回。 */
  checkTimeMissing: 'news-check-time-missing',
  numberNotInSnapshot: 'news-number-not-in-snapshot'
} as const)

export type NewsInterpretationRule = (typeof newsInterpretationRules)[keyof typeof newsInterpretationRules]

export type NewsValidationContext = Readonly<{
  /** 来源目录读口（产品装配注入）：身份行的来源显示名由此查。 */
  catalog: SourceCatalogReader
  /** 读者设置时区：与界面同一个格式化函数（`formatShellInstant`）算出 `observedAtText`。 */
  timeZone: string
  proseLanguage?: 'zh-CN' | 'en-US'
  /**
   * 身份行：**由编排器算好、随上下文传进来**（2026-12-07）。
   *
   * 为什么不在校验里自己推导：校验拿到的是冻结证据的**窄切片**（`Pick<AgentFact, …>`，没有
   * `subjectLabel`/`publishedAt`/`sourceId`），自己从 facts 推必然推不出来；编排器拿的是完整快照。
   * 两处各推一次、输入还不一样，就是「拼进去的和校验要的不是同一句」。
   */
  identityLine?: string
  /**
   * 「内容对不上」的**记录**出口（用户 2026-12-09：不做引导式提问，只记录）。
   *
   * 原则：内容判断不许挡发布。以前这些判据命中就整条判失败；现在只记下来、正文照发。
   * 形状（必填、键集、闭集）仍能判失败——那是「没有内容可发」，不是「内容说了什么」。
   */
  onUnchecked?: (note: Readonly<{ rule: string; detail?: string }>) => void
}>

/** 校验只需要事实的这几个字段（`FrozenAnalysisEvidence` 的投影正好覆盖它们）。 */
type NewsValidationSnapshot = Readonly<{
  facts: readonly Pick<AgentFact, 'factId' | 'evidenceRefId' | 'metric' | 'domain' | 'observedAt' | 'value'>[]
  evidenceRefs: readonly Readonly<{ evidenceRefId: string }>[]
  trigger?: EvidenceSnapshot['trigger']
}>

export type NewsValidationResult =
  | Readonly<{
    ok: true
    value: NewsInterpretationBody
    paragraphs: NewsInterpretationParagraphs
    /** 新闻身份行：校验与发布共用这一份（见 `validateNewsInterpretation`）。 */
    identityLine?: string
    /** 这次运行里「记录而未拦」的项：内容对不上时照发，供内部日志与抽检。 */
    unchecked: readonly Readonly<{ rule: string; detail?: string }>[]
    /** 被丢弃的读数（引用了快照里没有的 id）：不进正文，但要能对账。 */
    droppedReadings: readonly Readonly<{ evidenceRefId: string; reason: string }>[]
    redactions: readonly []
  }>
  | Readonly<{ ok: false; errorCode: string; rule?: string; detail?: string; redactions: readonly [] }>

/** 模型面向的载荷：引用写短句柄（f## / e##），与市场提示词同一套。 */
type NewsModelOutput = Readonly<{
  what: Readonly<{
    evidenceRef: string; actor: string; action: string; whyRelated: string; stance: string
    /** 事件发生时间的原文表述（必填）+ 可选换算时刻；正文没写就不给这个键。 */
    eventTime?: Readonly<{ text: string; instant?: string }>
  }>
  reading: Readonly<{
    checks: readonly Readonly<{ evidenceRef: string; effect: string; statement: string }>[]
    contradiction: boolean
    verdict: string
  }>
  outlook: Readonly<{
    direction: string
    mechanism: string
    watchFor: readonly Readonly<{ refKind: string; ref: string }>[]
    invalidation: Readonly<{ refKind: string; factRef?: string; at?: string }>
  }>
  gaps: readonly Readonly<{ item: string; state: string; note?: string }>[]
}>

/**
 * 缺口三态的读者说法。产品口径（R39 §4.6）：判不了时第二段说「缺哪一项」，第三段说
 * 「无法判断 + 何时能判断」，**不写方向**——判不了却给了判断是需求稿明确禁止的。
 *
 * 这是服务端唯一一处按 `item × state` 拼读者句子的地方；`gaps.note` 有则用它说「何时能判断」，
 * 没有就写一句「等这些信息可读之后再判断」。两语言各一份，随 `proseLanguage` 选。
 */
const GAP_COPY = Object.freeze({
  'zh-CN': {
    summary: '这次能核对的数据不全，先不给方向，判断的可信度偏低。',
    cannotJudge: '先不下判断；',
    fallbackWhen: '等数据齐了再看。'
  },
  'en-US': {
    summary: 'Not enough data to check this one, so there is no call yet.',
    cannotJudge: 'No call yet; ',
    fallbackWhen: 'revisit once the data is there.'
  }
} as const)

/**
 * 三段正文的唯一映射：`what → summary`、`reading → change`、`outlook.mechanism → causalChain`。
 *
 * 正常判读时三个字段各自就是读者句子（提示词要求），这里只做去空与拼接——不替换词、不补模板。
 * **有 `gaps` 就是判不了**（产品口径）：第二段换成缺口句（`item × state` 拼句），第三段换成
 * 「无法判断 + 何时能判断」，`outlook.mechanism` 与方向都不进正文——判不了却给方向是禁止的。
 */
export function toSummaryParagraphs(
  record: Pick<NewsInterpretationRecord, 'what' | 'reading' | 'outlook' | 'gaps'>,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): NewsInterpretationParagraphs {
  const join = (parts: readonly (string | undefined)[]): string => parts.map(part => part?.trim() ?? '').filter(Boolean).join('')
  const summary = join([record.what.actor, record.what.action, record.what.whyRelated])
  if (record.gaps.length > 0) {
    const copy = GAP_COPY[language]
    // 一句总括，不逐项铺；`gaps` 的逐项细节留在结构化记录里供排查，不上屏。
    return { summary, change: copy.summary, causalChain: `${copy.cannotJudge}${copy.fallbackWhen}` }
  }
  return {
    summary,
    change: join(record.reading.checks.map(check => check.statement)),
    causalChain: record.outlook.mechanism.trim()
  }
}

export function validateNewsInterpretation(
  raw: string,
  snapshot: NewsValidationSnapshot,
  context: NewsValidationContext
): NewsValidationResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fail(MARKET_ANALYSIS_ERROR_CODES.invalidJson)
  }
  const shape = readModelOutput(parsed)
  if (typeof shape === 'string') return fail(MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, `news-shape:${shape}`)
  const body = resolveBody(shape, snapshot)
  const result = validateBody(body, snapshot, context)
  if (!result.ok) return result
  // 身份行在这里拼进第一段：校验（`checkNewsIdentity`）与发布（`newsAnalysisLine.persist`）都读它，
  // 一处算、一处用。只在 persist 里拼会让校验永远找不到开头（2026-12-02 右键解读的最后一环）。
  const identityLine = context.identityLine ?? newsIdentityRuleOf(
    snapshot.facts as unknown as readonly Readonly<Record<string, unknown>>[],
    context.timeZone,
    context.proseLanguage ?? 'zh-CN',
    context.catalog
  )?.identityLine
  if (identityLine === undefined) return result
  return {
    ...result,
    identityLine,
    // 拼接只这一处（`withNewsIdentityLine`）：稳定分隔、trim、模型已经写了就不重复加。
    paragraphs: { ...result.paragraphs, summary: withNewsIdentityLine(result.paragraphs.summary, identityLine) }
  }
}

function validateBody(
  body: NewsInterpretationBody,
  snapshot: NewsValidationSnapshot,
  context: NewsValidationContext
): NewsValidationResult {
  const { what, reading, outlook, gaps } = body
  const unchecked: { rule: string; detail?: string }[] = []
  /** 被丢掉的读数：引用了快照里没有的 id。留痕方便对账「这条解读少了一条印证」。 */
  const droppedReadings: { evidenceRefId: string; reason: string }[] = []
  /** 记录一条「内容对不上」并继续：不判失败、不改写、不回问（用户 2026-12-09）。 */
  const note = (rule: string, detail?: string): void => {
    unchecked.push(detail === undefined ? { rule } : { rule, detail })
    context.onUnchecked?.(detail === undefined ? { rule } : { rule, detail })
  }
  // 1. 第一段三件缺一不可。
  // 2026-12-09 拍板：缺件只让首段短一点，不判失败（内容判断不挡发布）。
  if (!what.actor.trim() || !what.action.trim() || !what.whyRelated.trim()) note(newsInterpretationRules.whatMissing)
  // 2. 偏向是闭集。
  if (!NEWS_INTERPRETATION_STANCES.includes(what.stance as NewsInterpretationStance)) return failMissing(newsInterpretationRules.stanceInvalid)
  // 3. 第一段必须带触发这条新闻的证据，且与快照触发指针一致。
  if (!snapshot.trigger || what.evidenceRefId !== snapshot.trigger.evidenceRefId) {
    note(newsInterpretationRules.citationMissing, what.evidenceRefId)
  }
  // 4. 第二段读数条数：**只记录**（有几条写几条，2026-12-09 拍板）。
  // 2026-12-09 拍板：有几条写几条；逼它凑第二条才是造假。
  if (reading.checks.length < 2) note(newsInterpretationRules.checksTooFew, String(reading.checks.length))

  const evidenceIds = new Set(snapshot.evidenceRefs.map(ref => ref.evidenceRefId))
  const factByEvidence = new Map(snapshot.facts.filter(fact => fact.evidenceRefId).map(fact => [fact.evidenceRefId!, fact]))
  // 2026-12-09 拍板：引用了快照里没有的 id → **丢掉那一条读数**、记下来、正文照发。
  // 保留「id 必须存在」这个结构检查，只把处置从「整篇拒发」降成「丢那条」。
  const keptChecks = reading.checks.filter(check => {
    if (evidenceIds.has(check.evidenceRefId)) return true
    droppedReadings.push({ evidenceRefId: check.evidenceRefId, reason: newsInterpretationRules.checkNotInSnapshot })
    note(newsInterpretationRules.checkNotInSnapshot, check.evidenceRefId)
    return false
  })
  const marketChecks = keptChecks.map(check => ({ check, fact: factByEvidence.get(check.evidenceRefId) }))
  // 5/6. 每条读数必须是快照里的市场事实（不是新闻舆情、不是事件摘录）。
  // 2026-12-15：这两条原来是 `return failMissing`——内容对不上就把整条解读作废。按团队原则改成
  // 与相邻几条同样的「记录 + 照发」：读者看到模型原文，我们在 `unchecked` 里留下是哪一处。
  for (const { check, fact } of marketChecks) {
    if (!fact || !isMarketReading(fact)) note(newsInterpretationRules.checkNotMarket, check.evidenceRefId)
  }
  // 7. 同一条读数重复引用充数：只记录。
  if (new Set(reading.checks.map(check => check.evidenceRefId)).size !== reading.checks.length) {
    note(newsInterpretationRules.checkDuplicated)
  }
  // 8. `contradiction` 与「两种 effect 是否同时出现」一致。
  const effects = new Set(reading.checks.map(check => check.effect))
  const bothSides = effects.has('supports') && effects.has('contradicts')
  if (reading.contradiction !== bothSides) note(newsInterpretationRules.contradictionMismatch)
  // 9. `verdict` 与 effects 集合一致：单边读数只能给单边结论；两边都有时不许说「无关」。
  if (!verdictMatches(reading.verdict, effects)) note(newsInterpretationRules.verdictMismatch, reading.verdict)
  // 10. 盯什么必须指得到：事实句柄，或日历事实（指标属于日历身份集）。
  if (outlook.watchFor.length === 0) note(newsInterpretationRules.watchUnresolvable, 'empty')
  const factsById = new Map(snapshot.facts.map(fact => [fact.factId, fact]))
  for (const watch of outlook.watchFor) {
    const fact = factsById.get(watch.ref)
    if (!fact) { note(newsInterpretationRules.watchUnresolvable, watch.ref); continue }
    if (watch.refKind === 'calendar' && !isCalendarFact(fact)) note(newsInterpretationRules.watchUnresolvable, watch.ref)
  }
  // 11. 失效条件只能指到快照里真的有的东西。
  if (!invalidationResolves(outlook.invalidation, snapshot)) note(newsInterpretationRules.invalidationUnresolvable)
  const paragraphs = toSummaryParagraphs(body, context.proseLanguage ?? 'zh-CN')
  // 12. **2026-12-09 删掉这条闸**：原判据要求读数句逐字包含它引用事实的 `observedAtText`。
  //    用户同日立的团队原则是「不许用固定规则卡 AI 的正文」——「正文必须包含这个时刻串」正是
  //    被点名的一类；模型换个时间说法就该被判失败，那是把措辞当事实。时刻对不对交给读者看原文。
  //    理由码 `news-check-time-missing` 保留只给历史运行行读回，不再产生。
  // 13. 三段里的每个百分数都要有快照出处（复用市场同一条判据）。
  const numberDefect: string | undefined = platformUntracedProsePercentageDefect({
    conclusion: { direction: 'undecided', summary: paragraphs.summary, change: paragraphs.change, causalChain: paragraphs.causalChain,
      conditions: [], macro: null, evidenceStrength: null, dataGaps: [] },
    scenarios: [], transmissionHypotheses: [], nextCatalysts: [], directions: []
  }, snapshot, newsNumberCitationPolicy)
  if (numberDefect) note(newsInterpretationRules.numberNotInSnapshot, numberDefect)
  // 缺口是闭集里的那一项；不在闭集里是形状问题，不是句子问题。
  for (const gap of gaps) {
    if (!NEWS_INTERPRETATION_GAP_ITEMS.includes(gap.item) || !NEWS_INTERPRETATION_GAP_STATES.includes(gap.state)) {
      return fail(MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema, 'news-shape:gaps')
    }
  }
  return { ok: true, value: { ...body, reading: { ...reading, checks: keptChecks } }, paragraphs, unchecked, droppedReadings, redactions: [] }
}

/** 读者格式的观测时刻：与提示词/任务消息读同一个函数（`newsTimeText`），不在这里另写一份。 */
function observedAtText(fact: Pick<AgentFact, 'observedAt'>, context: NewsValidationContext): string {
  return newsObservedAtText(fact, { timeZone: context.timeZone, language: context.proseLanguage ?? 'zh-CN' })
}


function verdictMatches(verdict: string, effects: ReadonlySet<string>): boolean {
  if (!NEWS_INTERPRETATION_EFFECTS.includes(verdict as never)) return false
  const hasSupports = effects.has('supports')
  const hasContradicts = effects.has('contradicts')
  // 两种都有：结论必须落在其中一边（记录里另有 `contradiction: true` 说清冲突），
  // 不许把一条同时有支持和反驳的解读说成「无关」。
  if (hasSupports && hasContradicts) return verdict === 'supports' || verdict === 'contradicts'
  if (hasSupports) return verdict === 'supports'
  if (hasContradicts) return verdict === 'contradicts'
  return verdict === 'unrelated'
}

function invalidationResolves(
  invalidation: NewsInterpretationInvalidation,
  snapshot: NewsValidationSnapshot
): boolean {
  if (invalidation.refKind === 'fact') return snapshot.facts.some(fact => fact.factId === invalidation.factId)
  return snapshot.facts.some(fact => fact.observedAt === invalidation.at)
}

function fail(errorCode: string, rule?: string, detail?: string): NewsValidationResult {
  return { ok: false, errorCode, ...(rule === undefined ? {} : { rule }), ...(detail === undefined ? {} : { detail }), redactions: [] }
}

function failMissing(rule: NewsInterpretationRule, detail?: string): NewsValidationResult {
  return fail(MARKET_ANALYSIS_ERROR_CODES.missingEvidence, rule, detail)
}

/** 形状：键集与类型；具体业务判据留给 13 条规则。 */
function readModelOutput(value: unknown): NewsModelOutput | string {
  if (!isRecord(value) || !hasExactKeys(value, ['what', 'reading', 'outlook', 'gaps'])) return 'top-level'
  const { what, reading, outlook, gaps } = value
  if (!isRecord(what) || !hasExactKeys(what, ['evidenceRef', 'actor', 'action', 'whyRelated', 'stance'], ['eventTime']) ||
    typeof what.evidenceRef !== 'string' || typeof what.actor !== 'string' || typeof what.action !== 'string' ||
    typeof what.whyRelated !== 'string' || typeof what.stance !== 'string') return 'what'
  // 事件发生时间：有就给**原文表述**（必填、非空）；能确定才给 instant，且必须是规范 UTC。
  // 代码只校验「有表述」，不替模型换算、也不拿发布时间顶上。
  if (what.eventTime !== undefined) {
    const eventTime = what.eventTime
    if (!isRecord(eventTime) || !hasExactKeys(eventTime, ['text'], ['instant']) ||
      typeof eventTime.text !== 'string' || eventTime.text.trim().length === 0) return 'what'
    if (eventTime.instant !== undefined &&
      (typeof eventTime.instant !== 'string' || !Number.isFinite(Date.parse(eventTime.instant)))) return 'what'
  }
  if (!isRecord(reading) || !hasExactKeys(reading, ['checks', 'contradiction', 'verdict']) ||
    !Array.isArray(reading.checks) || typeof reading.contradiction !== 'boolean' || typeof reading.verdict !== 'string') return 'reading'
  for (const check of reading.checks) {
    if (!isRecord(check) || !hasExactKeys(check, ['evidenceRef', 'effect', 'statement']) ||
      typeof check.evidenceRef !== 'string' || typeof check.effect !== 'string' || typeof check.statement !== 'string') return 'reading'
  }
  if (!isRecord(outlook) || !hasExactKeys(outlook, ['direction', 'mechanism', 'watchFor', 'invalidation']) ||
    typeof outlook.direction !== 'string' || typeof outlook.mechanism !== 'string' ||
    !Array.isArray(outlook.watchFor) || !isRecord(outlook.invalidation) || typeof outlook.invalidation.refKind !== 'string') return 'outlook'
  for (const watch of outlook.watchFor) {
    if (!isRecord(watch) || !hasExactKeys(watch, ['refKind', 'ref']) || typeof watch.refKind !== 'string' || typeof watch.ref !== 'string') return 'outlook'
  }
  if (outlook.invalidation.refKind === 'fact') {
    if (typeof outlook.invalidation.factRef !== 'string') return 'outlook'
  } else if (typeof outlook.invalidation.at !== 'string') return 'outlook'
  if (!Array.isArray(gaps)) return 'gaps'
  for (const gap of gaps) {
    if (!isRecord(gap) || typeof gap.item !== 'string' || typeof gap.state !== 'string' ||
      (gap.note !== undefined && typeof gap.note !== 'string')) return 'gaps'
  }
  return value as unknown as NewsModelOutput
}

/** 把模型写的短句柄换回存储 id；换不回来的原样留着，让上面的规则报「不在快照里」。 */
function resolveBody(output: NewsModelOutput, snapshot: NewsValidationSnapshot): NewsInterpretationBody {
  const map = buildAnalysisReferenceMap({ facts: snapshot.facts, evidenceRefs: snapshot.evidenceRefs })
  const resolveEvidence = (value: string): string => map.evidenceIdByHandle.get(value.trim().toLowerCase()) ?? value
  const resolveFact = (value: string): string => map.factIdByHandle.get(value.trim().toLowerCase()) ?? value
  /**
   * `checks[].evidenceRef` 允许填**事实句柄**（提示词原话「例如 e2、f3」），但下游按
   * `evidenceRefId` 找读数。f 句柄先还原成事实、再取它自己的 `evidenceRefId`——只按 e 句柄查
   * 会把合法输出判成「引用不在快照里」（2026-12-02 用户右键解读从未成功，detail 就是 `f1`）。
   */
  const evidenceRefByFactId = new Map(
    snapshot.facts
      .filter((fact): fact is typeof fact & { evidenceRefId: string } => Boolean(fact.evidenceRefId))
      .map(fact => [fact.factId, fact.evidenceRefId] as const)
  )
  const resolveCheckEvidence = (value: string): string => {
    const handle = value.trim().toLowerCase()
    const direct = map.evidenceIdByHandle.get(handle)
    if (direct !== undefined) return direct
    const factId = map.factIdByHandle.get(handle)
    if (factId !== undefined) return evidenceRefByFactId.get(factId) ?? factId
    return value
  }
  const invalidation = output.outlook.invalidation.refKind === 'fact'
    ? { refKind: 'fact' as const, factId: resolveFact(output.outlook.invalidation.factRef!) }
    : { refKind: 'instant' as const, at: output.outlook.invalidation.at! }
  return {
    analysisKind: 'news', schemaVersion: 1,
    what: {
      evidenceRefId: resolveEvidence(output.what.evidenceRef),
      actor: output.what.actor, action: output.what.action, whyRelated: output.what.whyRelated,
      stance: output.what.stance as NewsInterpretationStance
    },
    reading: {
      checks: output.reading.checks.map((check): NewsInterpretationCheck => ({
        evidenceRefId: resolveCheckEvidence(check.evidenceRef),
        effect: check.effect as NewsInterpretationCheck['effect'],
        statement: check.statement
      })),
      contradiction: output.reading.contradiction,
      verdict: output.reading.verdict as NewsInterpretationCheck['effect']
    },
    outlook: {
      direction: output.outlook.direction as NewsInterpretationRecord['outlook']['direction'],
      mechanism: output.outlook.mechanism,
      watchFor: output.outlook.watchFor.map(watch => ({ refKind: watch.refKind as 'calendar' | 'fact', ref: resolveFact(watch.ref) })),
      invalidation
    },
    gaps: output.gaps.map(gap => ({
      item: gap.item as never, state: gap.state as never, ...(gap.note === undefined ? {} : { note: gap.note })
    }))
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean {
  const present = Object.keys(value)
  // 必填一个不少、可选可以缺席；多出来的键一律算形状错（模型自造字段）。
  if (!keys.every(key => Object.prototype.hasOwnProperty.call(value, key))) return false
  return present.every(key => keys.includes(key) || optional.includes(key))
}
