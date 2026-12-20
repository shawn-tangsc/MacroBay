import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type {
  AnalysisSelfReviewContext,
  AnalysisSelfReviewOutcome
} from '@platform/ai/analysis-run/contracts/hooks'

import type { FearGreedLeg } from '../contracts/fearGreedWorkRecord'
import type { AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import { fearGreedLegsOf } from './fearGreedWork'

/**
 * 寅虎的自审回合（用户 2026-12-09）：写完四段之后，把「自己写的」和「本次六路读数」放在一起再问一次——
 * 数字对不对得上、前后方向有没有打架、有没有句子在快照里找不到依据。
 *
 * **它不是校验门**（AGENTS「Never Gate AI Output Behind A Rule」）：只有三种结局，
 * 没有一种是「不发布」——
 * - `pass`：原样发布；
 * - `fixed`：用模型给的改后句子替换那一段，再发布；
 * - `unresolved`：改不动也照发，正文末尾带一句「未通过自检：<原因>」。
 *
 * 解析失败、调用失败同样落 `unresolved`（写清原因），不影响发布。
 */
export type SelfReviewVerdict = 'pass' | 'fixed' | 'unresolved'

export type SelfReviewIssue = Readonly<{
  /** 哪一段：`previous` / `judgement` / `expectation` / `plan`。 */
  where: string
  /** 什么问题（一句话）。 */
  what: string
  /** `fixed` 时给出的改后整段；没有就只算「抓到一条」。 */
  corrected?: string
}>

export type SelfReviewRecord = Readonly<{
  verdict: SelfReviewVerdict
  issueCount: number
  correctedCount: number
  notes?: string
}>

export type SelfReviewResult = Readonly<{
  narrative: Readonly<{ previous: string; judgement: string; expectation: string; plan: string; direction?: AnalysisDirectionTerm; confidence?: '高' | '中' | '低' }>
  record: SelfReviewRecord
  /** 原始审出问题（槽位输出用；不影响 record 的既定形状）。 */
  issues?: readonly SelfReviewIssue[]
}>

const SECTION_KEYS = ['previous', 'judgement', 'expectation', 'plan'] as const

/** 自审那一问的提示词：**只给事实**，让它自己比对，不预先告诉它「哪里错了」。 */
export function buildSelfReviewMessages(input: Readonly<{
  narrative: Readonly<{ previous: string; judgement: string; expectation: string; plan: string }>
  legs: readonly FearGreedLeg[]
  language: 'zh-CN' | 'en-US'
}>): readonly StructuredModelMessage[] {
  const legLines = input.legs.map(leg => `- ${leg.leg}: state=${leg.state}`
    + (leg.direction === null || leg.direction === undefined ? '' : `, 符号=${leg.direction}`)
    + (leg.directionMetric === undefined ? '' : `（来自 ${leg.directionMetric}）`)
    + (leg.value === undefined ? '' : `, 原值=${leg.value}`)
    + (leg.reasonCode === undefined ? '' : `, reason=${leg.reasonCode}`))
  const ask = input.language === 'zh-CN'
    ? [
        '下面是你刚写完的分析（四段）和本次快照里的六路读数。请**对着读数审自己写的这四段**，只回答三件事：',
        '① 每一处数字、符号与方向，是否与给出的读数一致（正号＝流入／走高，负号＝流出／走低）；',
        '② 前后方向与结论是否自相矛盾（例如前一段说某一路偏弱，后一段又把它列进「偏强」）；',
        '③ 有没有句子在给出的读数里找不到依据，或把两条腿的数串用（例如把 BTC 的 ETF 数说成 ETH 的）。',
        '',
        '只输出一个 JSON 对象，不要别的文字：',
        '{"verdict":"pass|fixed|unresolved","issues":[{"where":"previous|judgement|expectation|plan","what":"一句话说清错在哪","corrected":"改后的**整段**文字（只在 fixed 时给）"}],"notes":"一句话说明（可省略）"}',
        '- 没有问题就 `verdict: "pass"`、`issues: []`；',
        '- 有问题且你能改，就 `verdict: "fixed"`，每条 issue 给出那一段的改后整段；',
        '- 有问题但你改不了（读数本身对不上/缺），就 `verdict: "unresolved"`，并用 `notes` 一句话说清原因。'
      ].join('\n')
    : [
        'Below are the four sections you just wrote and the six readings from this snapshot. Audit your own text against the readings, and answer only three things:',
        '(1) does every number, sign and direction match the readings given (plus = inflow / higher, minus = outflow / lower);',
        '(2) do the sections contradict each other (e.g. one calls a leg weak and a later list counts it as strong);',
        '(3) does any sentence have no basis in the readings, or mix one leg’s numbers into another (e.g. BTC ETF figures called ETH’s).',
        '',
        'Reply with one JSON object only:',
        '{"verdict":"pass|fixed|unresolved","issues":[{"where":"previous|judgement|expectation|plan","what":"what is wrong","corrected":"the corrected full section (fixed only)"}],"notes":"one-line note (optional)"}',
        '- No problems: `verdict: "pass"`, `issues: []`;',
        '- Problems you can fix: `verdict: "fixed"`, and each issue carries that section’s corrected full text;',
        '- Problems you cannot fix (readings themselves disagree or are missing): `verdict: "unresolved"` with a one-line `notes`.'
      ].join('\n')
  return [
    { role: 'user', content: `${ask}\n\n## 本次六路读数\n${legLines.join('\n')}\n\n## 你写的四段\n- previous: ${input.narrative.previous}\n- judgement: ${input.narrative.judgement}\n- expectation: ${input.narrative.expectation}\n- plan: ${input.narrative.plan}` }
  ]
}

/** 宽松解析：不是 JSON、字段不对、认不出 → 一律 `unresolved`（照样发布，只是带一句原因）。 */
export function parseSelfReview(text: string): Readonly<{ verdict: SelfReviewVerdict; issues: readonly SelfReviewIssue[]; notes?: string }> {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return { verdict: 'unresolved', issues: [], notes: '自审没有返回可解析的结论' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return { verdict: 'unresolved', issues: [], notes: '自审返回的不是合法 JSON' }
  }
  if (typeof parsed !== 'object' || parsed === null) return { verdict: 'unresolved', issues: [], notes: '自审返回的不是对象' }
  const record = parsed as Record<string, unknown>
  const verdict = record.verdict === 'pass' || record.verdict === 'fixed' || record.verdict === 'unresolved'
    ? record.verdict
    : 'unresolved'
  const issues = Array.isArray(record.issues)
    ? record.issues.flatMap(item => {
        if (typeof item !== 'object' || item === null) return []
        const issue = item as Record<string, unknown>
        const where = typeof issue.where === 'string' ? issue.where : ''
        const what = typeof issue.what === 'string' ? issue.what : ''
        const corrected = typeof issue.corrected === 'string' && issue.corrected.trim() !== '' ? issue.corrected : undefined
        if (where === '' && what === '') return []
        return [{ where, what, ...(corrected === undefined ? {} : { corrected }) }]
      })
    : []
  const notes = typeof record.notes === 'string' && record.notes.trim() !== '' ? record.notes.trim() : undefined
  return { verdict, issues, ...(notes === undefined ? {} : { notes }) }
}

/**
 * 把自审结果落到正文上：`fixed` 用改后句子替换那一段；`unresolved` 在**结论段末尾**加一句
 * 「未通过自检：…」；`pass` 原样。**三种都返回可发布的正文。**
 */
export function applySelfReview(
  narrative: SelfReviewResult['narrative'],
  review: Readonly<{ verdict: SelfReviewVerdict; issues: readonly SelfReviewIssue[]; notes?: string }>
): SelfReviewResult {
  const corrected = new Map<string, string>()
  for (const issue of review.issues) {
    if (issue.corrected === undefined) continue
    const key = SECTION_KEYS.find(candidate => candidate === issue.where.trim())
    if (key !== undefined) corrected.set(key, issue.corrected.trim())
  }
  const next = {
    ...narrative,
    ...Object.fromEntries([...corrected.entries()])
  } as SelfReviewResult['narrative']
  const verdict: SelfReviewVerdict = review.verdict === 'fixed' && corrected.size > 0
    ? 'fixed'
    : review.verdict === 'pass' && corrected.size === 0 ? 'pass' : 'unresolved'
  const noted = verdict === 'unresolved'
    ? { ...next, expectation: `${next.expectation}\n\n未通过自检：${review.notes ?? '自审指出了问题，但这次没能给出可用的改正'}` }
    : next
  return {
    narrative: noted,
    record: {
      verdict,
      issueCount: review.issues.length,
      correctedCount: corrected.size,
      ...(review.notes === undefined ? {} : { notes: review.notes })
    }
  }
}

export type SelfReviewInvokeText = (
  request: Readonly<{
    taskId: string
    messages: readonly StructuredModelMessage[]
    timeoutMs?: number
    abortSignal?: AbortSignal
  }>
) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>

/** 跑一次自审（多一次模型调用，配额仍按一条运行算）。调用面缺了就不跑，返回 undefined。 */
export async function runSelfReview(input: Readonly<{
  invokeText?: SelfReviewInvokeText
  taskId: string
  narrative: SelfReviewResult['narrative']
  legs: readonly FearGreedLeg[]
  language: 'zh-CN' | 'en-US'
  abortSignal?: AbortSignal
}>): Promise<SelfReviewResult | undefined> {
  if (input.invokeText === undefined) return undefined
  const answer = await input.invokeText({
    taskId: input.taskId,
    messages: buildSelfReviewMessages({ narrative: input.narrative, legs: input.legs, language: input.language }),
    ...(input.abortSignal === undefined ? {} : { abortSignal: input.abortSignal })
  }).catch(() => ({ ok: false as const, errorCode: 'threw' }))
  const review = answer.ok
    ? parseSelfReview(answer.text)
    : { verdict: 'unresolved' as const, issues: [], notes: `自审没有完成（${answer.errorCode}）` }
  return { ...applySelfReview(input.narrative, review), issues: review.issues }
}

/**
 * 能力分析钩子的自审槽位上下文：当前平台契约还没有模型调用字段；平台把调用面挂进来时
 * 本槽位执行完整自审，没有调用面时按原 `runSelfReview` 行为返回 undefined（不阻断发布）。
 */
export type FearGreedSelfReviewContext = AnalysisSelfReviewContext & Readonly<{
  invokeText?: SelfReviewInvokeText
}>

function narrativeOf(value: unknown): SelfReviewResult['narrative'] | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const candidate = (typeof record.previous === 'string' && typeof record.judgement === 'string'
    && typeof record.expectation === 'string' && typeof record.plan === 'string')
    ? record
    : (record.narrative !== null && typeof record.narrative === 'object'
      ? record.narrative as Record<string, unknown>
      : undefined)
  if (candidate === undefined
    || typeof candidate.previous !== 'string' || typeof candidate.judgement !== 'string'
    || typeof candidate.expectation !== 'string' || typeof candidate.plan !== 'string') return undefined
  const direction = typeof candidate.direction === 'string' ? candidate.direction as AnalysisDirectionTerm : undefined
  const confidence = candidate.confidence === '高' || candidate.confidence === '中' || candidate.confidence === '低'
    ? candidate.confidence
    : undefined
  return {
    previous: candidate.previous,
    judgement: candidate.judgement,
    expectation: candidate.expectation,
    plan: candidate.plan,
    ...(direction === undefined ? {} : { direction }),
    ...(confidence === undefined ? {} : { confidence })
  }
}

/**
 * 恐惧贪婪档的分析钩子 selfReview 槽位。
 *
 * 不改写发布闸门：只返回 pass/fixed/unresolved；`fixed` 把改后四段放进 `output`，
 * `unresolved` 的正文仍带「未通过自检」按原样可发布。当前平台契约没有模型调用字段，
 * 没有调用面时返回 undefined（与产品旧 `runSelfReview` 的调用面缺失行为一致）。
 */
export async function fearGreedSelfReview(
  input: FearGreedSelfReviewContext
): Promise<AnalysisSelfReviewOutcome | undefined> {
  if (input.invokeText === undefined) return undefined
  const narrative = narrativeOf(input.validated) ?? narrativeOf(input.output)
  if (narrative === undefined) return undefined
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const legs = fearGreedLegsOf({
    facts: input.snapshot.facts,
    caveats: input.snapshot.caveats
  })
  const result = await runSelfReview({
    invokeText: input.invokeText,
    taskId: input.run.id,
    narrative,
    legs,
    language,
    ...(input.signal === undefined ? {} : { abortSignal: input.signal })
  })
  if (result === undefined) return undefined
  return Object.freeze({
    verdict: result.record.verdict,
    ...(result.issues === undefined ? {} : { issues: result.issues }),
    ...(result.record.notes === undefined ? {} : { notes: result.record.notes }),
    output: result.narrative
  })
}
