import { readerWordsOf } from '@platform/ai/analysis-run/contracts/readerWords'
import { ANALYSIS_DIRECTION_KEY_OF_TERM, ANALYSIS_DIRECTION_TERMS, type AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import type { AnalysisConclusionDirection } from '@capabilities/briefing/browser'
import type { SessionDialogueOutcome } from './analysisSessionDialogueExecution'
import type { SessionNarrativeSectionKey, SessionProfile } from '@capabilities/shared-contracts'
import { parseSessionChip } from '@platform/ai/analysis-run/prompt/sessionDialogueMessages'
import { dragonGapsOf, dragonPricingOf, dragonSectionSources, dragonSurpriseOf, dragonWorkOf } from '@capabilities/macro-research'

import { readRunTriggerEvidence } from '@platform/ai/analysis-run/run/dialogueTriggerInputs'
import { parseSignalEvidence, type SignalEvidence } from '@capabilities/intelligence'
import { decideSignalRevision } from '@platform/ai/analysis-run/run/analysisSignalRevisionPolicy'
import type { AnalysisOrchestratorRepository as PlatformAnalysisOrchestratorRepository } from '@platform/ai/analysis-run/run/orchestratorRepository'
import type { AnalysisRun, AnalysisSummary, EvidenceSnapshot, Prediction, TimelineEntry } from '@capabilities/briefing/browser'

type AnalysisOrchestratorRepository = PlatformAnalysisOrchestratorRepository<
  AnalysisRun,
  EvidenceSnapshot,
  AnalysisSummary,
  Prediction,
  TimelineEntry
>
import { signalBasisOfKey } from '@capabilities/market-open'

/**
 * 多轮问答的答案 → 这次运行要落库的记录片段（用户 2026-12-06 18:4x / 22:2x）。
 *
 * 从产品编排器抽出来：编排器只决定「这一档走哪条路」，而「七问/五问怎么映射成
 * 结论三段与四段人话」是这一件事自己的细节；编排器那份文件贴着体积上限，这里独立更好读。
 *
 * 两档的形状：
 * - **盘口**（`session-open`）：`summary` 是「这一盘怎么打」那一句（推送正文第一行），
 *   `change` 是过去 8 小时，`causalChain` 是原因，四段全文在 `sessionNarrative`；
 * - **发布解读**（`calendar-event`，辰龙）：`summary` 是这场发布的事实首句，
 *   四段映射成「这场发布 / 关键变量 / 传导与定价 / 情景与动作」——
 *   传导与定价并进第三段，情景进第四段前半，建议/避免在 `sessionPlan`。
 */
export type DialogueKind = 'session-open' | 'calendar-event' | 'capital'

/** 首句：时间轴那一行只放第一句，不把整段搬上去。 */
function firstSentenceOf(text: string): string | undefined {
  const sentences = text.split(/(?<=[。！？!?])|\n/u).map(part => part.trim()).filter(part => part !== '')
  return sentences[0]
}

export type DialogueRecord = Readonly<{
  /** 本档没有方向题时不写（不是 undecided）。 */
  direction?: AnalysisConclusionDirection
  value: Readonly<{
    conclusion: Readonly<{
      direction?: AnalysisConclusionDirection
      summary: string
      change: string
      causalChain: string
      conditions: readonly string[]
      macro: null
      evidenceStrength: null
      dataGaps: readonly string[]
    }>
    knownFacts: readonly never[]
    transmissionHypotheses: readonly never[]
    marketReaction: readonly never[]
    supportingEvidence: readonly never[]
    counterEvidence: readonly never[]
    scenarios: readonly never[]
    directions: readonly never[]
    nextCatalysts: readonly never[]
    dataCaveats: readonly never[]
    evidenceRefs: readonly never[]
    sessionPlan?: Readonly<{ avoid: string; suggested: string }>
    /** 逐问痕迹与判读状态（2026-12-15）：与 `conclusion` / `sessionNarrative` 同层，形状见契约。 */
    sessionTrace?: readonly Readonly<{ questionId: string; text: string }>[]
    judged?: Readonly<{ state: 'judged' | 'undecided'; reasonCode?: string }>
    /** 模型写的那句「钱贵不贵、松不松」；没有就不带。 */
    fundsStory?: string
    dragonWork?: import('@capabilities/briefing/browser').DragonWork
    /** 可选观点卡（对话档 `postCard` 问）：回答非空且不是「不送」才带；缺席＝不送。 */
    postCard?: Readonly<{ text: string }>
    sessionNarrative: Readonly<Record<string, unknown>>
  }>
}>

/** 段→问 的映射反过来：问→段，好把执行层回传的证据挂到段上。 */
function invertSectionSources(
  evidence: Readonly<Partial<Record<string, readonly string[]>>>,
  sources: Readonly<Partial<Record<string, string>>> = dragonSectionSources
): Readonly<Partial<Record<string, readonly string[]>>> {
  const byQuestion: Record<string, readonly string[]> = {}
  for (const question of Object.values(sources)) {
    if (question === undefined) continue
    const refs = evidence[question]
    if (refs !== undefined) byQuestion[question] = refs
  }
  return byQuestion
}

/** 这一档的六段来源：档位自己配了就按它，没配沿用全局（发布解读即此）。 */
function sectionSourcesOf(profile: SessionProfile): Readonly<Partial<Record<string, string>>> {
  return profile.dragonSectionSources ?? dragonSectionSources
}

/**
 * 传给 `dragonWorkOf` / `dragonGapsOf` 的 `sources`（契约 §12.3）：两函数补可选 `sources`
 * 形参后立即生效；未补前被忽略、沿用其自身解析，不改变其它档行为。
 */
function sectionSourcesParamOf(profile: SessionProfile): { sources: Readonly<Partial<Record<string, string>>> } {
  return { sources: sectionSourcesOf(profile) }
}

/** 七问里某段没答：按缺口三态写一句，不留空段（与四段渲染的缺口句同一口径）。 */
/**
 * 一条结构化缺口给读者的那句话：**哪一问、为什么**。
 *
 * 不写原因码本身（读者不认识 `slice-empty`），但必须能对上正文里那一段：问名取配置给的那句
 * 「这一问在问什么」的短标题（用问题 id 的稳定词），原因取缺口原因的白话。
 */
function gapTextOf(gap: Readonly<{ questionId: string; reason: string }>): string {
  // **不印问题 id、也不复制整段题面**：id 是内部话，题面是给模型的指令、对读者太长。
  // 只留一句人话说明「为什么这一块没出来」；缺的是哪条腿由正文写（模型拿得到缺腿信息）。
  return gapReasonText(gap.reason)
}

/** 缺口原因的白话；认不出来就说「这一问没完成」，不编具体原因。 */
function gapReasonText(reason: string): string {
  switch (reason) {
    case 'slice-empty': return '这一段要的读数一条都没读到'
    case 'empty-answer': return '这次没有给出回答'
    case 'empty-answer-after-retry': return '重试一次后仍没有回答'
    case 'answer-not-prose': return '这一段的回答不是一段话，按缺口处理'
    case 'number-not-traced': return '引用的数字在本次读数里找不到出处'
    case 'trigger-brief-missing': return '这次运行的触发证据没有拿到'
    default: return '这次没有完成'
  }
}

/**
 * 四段的键与读者能读的名字：**一处**。
 *
 * 记录层用它给缺段写具名缺口；各档配置的 `narrative.sections` 覆盖同一组键——
 * 少一段就少一条缺口，也就等于悄悄发布了一份三段的分析。
 */
export const PROFILE_SECTION_KEYS = Object.freeze(['previous', 'judgement', 'expectation', 'plan'] as const)
export const PROFILE_SECTION_LABELS: Readonly<Record<SessionNarrativeSectionKey, string>> = Object.freeze({
  previous: '结论',
  judgement: '论据',
  expectation: '判断',
  plan: '操作建议',
  report: '正文'
})

/**
 * 各档自己的四段标题（只给缺段落那条缺口句用）：按 `profile.narrative.labels` 取。
 *
 * 没有登记的档沿用 `PROFILE_SECTION_LABELS`；戌狗的四段是「建议 / 依据 / 要盯的三件事 / 什么情况下改口」。
 */
const PROFILE_SECTION_LABELS_BY_KIND: Readonly<Record<string, Readonly<Record<SessionNarrativeSectionKey, string>>>> = Object.freeze({
  positioning: Object.freeze({
    previous: '建议',
    judgement: '依据',
    expectation: '要盯的三件事',
    plan: '什么情况下改口',
    report: '正文'
  }),
  /** 辰龙宏观解读（`ust-rates`，2026-12-25）：四段标题按读者顺序（契约 §12.3）。 */
  'ust-rates': Object.freeze({
    previous: '结论',
    judgement: '为什么',
    expectation: '已定价多少与什么情况推翻',
    plan: '接下来看什么、怎么做',
    report: '正文'
  })
})

function sectionLabelsOf(profile: SessionProfile): Readonly<Record<SessionNarrativeSectionKey, string>> {
  return PROFILE_SECTION_LABELS_BY_KIND[profile.narrative.labels] ?? PROFILE_SECTION_LABELS
}

export function gapOr(value: string | undefined): string {
  const text = (value ?? '').trim()
  return text === '' ? '这次没拿到。' : text
}

/**
 * 芯片没回来就不猜方向（不把「没答」写成「震荡」）：落 undecided，界面说未定。
 *
 * 芯片写了两个「没有说话方向」的词时**不许并成一个**：暂不判断 → undecided（这次判不出），
 * 信号冲突 → mixed（证据互相打架）。映射只这一处，词表在共用渲染契约里。
 */
function directionOf(narrative: Readonly<{ direction?: AnalysisDirectionTerm }>): DialogueRecord['direction'] {
  return narrative.direction === undefined ? 'undecided' : ANALYSIS_DIRECTION_KEY_OF_TERM[narrative.direction]
}

/**
 * 读数触发才有的一句「刚刚发生了什么」的依据：规则 id + 数据日 + 关键读数。
 *
 * 手动/盘口没有触发事件 → `undefined`（正文里也不许写「手动发起」）。证据读不出来时只带规则 id，
 * 由渲染层只写规则名 + 数据日，**不补数**。
 */
function narrativeTriggerBasisOf(
  repository: AnalysisOrchestratorRepository | undefined,
  run: Readonly<{ id: string; eventGroupId: string; triggerKey?: string | null }> | undefined
): Readonly<{
  ruleId: string
  dataDay?: string
  readings: readonly Readonly<{ key: string; value: number }>[]
  /** 这一跑是「数据修订」那一档：带上被改的那一键与前后两个值。 */
  revision?: Readonly<{ key: string; previous: number; current: number }>
  /** 这一跑是「补跑」那一档：上次没跑成（失败/被中断），这次重来一次。 */
  retry?: boolean
}> | undefined {
  if (repository === undefined || run === undefined) return undefined
  const triggerKey = run.triggerKey ?? ''
  if (!triggerKey.startsWith('signal.')) return undefined
  const evidence = readRunTriggerEvidence(repository, run, parseSignalEvidence)
  const basis = signalBasisOfKey(triggerKey, evidence)
  if (basis === undefined) return undefined
  return { ...basis, ...revisionOf(repository, run, evidence) }
}

/**
 * 「这次是因为数被改了才重跑」——只看账本：这一跑那一行的 `change_hash` 带 `:rev1` 后缀，
 * 说明它是修订档；再把上一版（同一 `change_hash` 去掉后缀的那行）的读数拿来比一次，
 * 就得到正文那句「从 X 修到 Y」。查不到就整块不出现，不编前后值。
 */
function revisionOf(
  repository: AnalysisOrchestratorRepository,
  run: Readonly<{ id: string; eventGroupId: string }>,
  evidence: SignalEvidence | null
): Readonly<{ revision?: Readonly<{ key: string; previous: number; current: number }>; retry?: boolean }> {
  if (evidence === null || !('signals' in evidence)) return {}
  const rows = repository.listTriggerLedger?.(run.eventGroupId) ?? []
  const own = rows.find(row => row.analysisRunId === run.id)
  const changeHash = own?.changeHash
  if (typeof changeHash !== 'string') return {}
  // 补跑那一档：正文要写明「上次没跑成、这次补跑」，别让读者以为又来了新数据。
  if (changeHash.endsWith(':retry1')) return { retry: true }
  if (!changeHash.endsWith(':rev1')) return {}
  const base = rows.find(row => row.changeHash === changeHash.slice(0, -':rev1'.length))
  if (base?.evidenceJson === null || base?.evidenceJson === undefined) return {}
  const previous = parseSignalEvidence('queued', base.evidenceJson)
  if (previous === null || !('signals' in previous)) return {}
  const decision = decideSignalRevision({ previousValues: previous.signals[0]?.values, currentValues: evidence.signals[0]?.values ?? {} })
  return decision.revision ? { revision: { key: decision.change.key, previous: decision.change.previous, current: decision.change.current } } : {}
}

/**
 * 「一句话故事」只取模型那一问的原话：**不按阈值拼、不兜底**。
 *
 * 空串、纯空白、或那一问没答 → 不带字段（卡上整行不画）。这里刻意没有任何「如果收紧就写…」
 * ——那是替模型写内容（用户 2026-12-13 定的边界）。
 *
 * 注意「没答」在会话层会落成一句**缺口话术**（「这次没拿到…」）写进 `answers`，所以判据是
 * **那一问在 `gaps` 里**，不是「答案是不是空串」——否则卡片会把缺口话术当成故事上屏。
 */
function storyIsAnswered(dialogue: Readonly<{
  answers: Readonly<Partial<Record<string, string | undefined>>>
  gaps?: readonly Readonly<{ questionId: string }>[]
}>): boolean {
  if ((dialogue.gaps ?? []).some(gap => gap.questionId === 'story')) return false
  const text = (dialogue.answers.story ?? '').trim()
  return text !== ''
}

function fundsStoryOf(answer: string | undefined): string | undefined {
  const text = (answer ?? '').trim()
  return text === '' ? undefined : text
}

/** 对话档观点卡问：空 /「不送」（含句末标点）/ 没回答都不送；其余原文照收，不改写。 */
function postCardOfDialogue(answer: string | undefined): Readonly<{ text: string }> | undefined {
  const text = (answer ?? '').trim()
  if (text === '') return undefined
  if (text.replace(/[。.!！]+$/u, '') === '不送') return undefined
  return Object.freeze({ text })
}

export function dialogueRecordOf(input: Readonly<{
  dialogue: Extract<SessionDialogueOutcome, { kind: 'ok' }>
  profile: SessionProfile
  /**
   * 读数触发时的依据（规则 id + 数据日 + 关键读数）：正文最开头要写一句「刚刚发生了什么」
   * （用户 2026-12-07）。手动触发没有它——也不许写「手动发起」占正文。
   *
   * 传 `repository` + `run` 时由本层自己读账本：编排器只多传两个已有变量，
   * 不再为此长三行（那份文件贴着 500 行门禁）。
   */
  triggerBasis?: Readonly<{ ruleId: string; dataDay?: string; readings: readonly Readonly<{ key: string; value: number }>[] }>
  repository?: AnalysisOrchestratorRepository
  run?: Readonly<{ id: string; eventGroupId: string; triggerKey?: string | null }>
  /** 本次快照的事实（辰龙六段的结构化量与每段证据都从这里取；别的档不用）。 */
  facts?: readonly Readonly<{ metric: string; value: unknown; observedAt?: string | null }>[]
  /** 段的观测时刻（缺口用）：取本次运行的 asOf。 */
  observedAt?: string
}>): DialogueRecord {
  const triggerBasis = input.triggerBasis ?? narrativeTriggerBasisOf(input.repository, input.run)
  const { dialogue, profile } = input
  // 没有方向题的档不写方向（不落 undecided）；有芯片的档照旧：数据不够判方向时，芯片一律
  // 「暂不判断」——不让模型用一句话把不确定性说成方向。
  // 芯片就是模型给的那一行，代码不改写它（用户 2026-12-09：不许用固定规则卡 AI 输出）。
  // 判不出方向这件事写在题面里（「判不出方向写『暂不判断』」），不靠这里兜。
  const direction = profile.chipQuestionId === undefined ? undefined : directionOf(dialogue.narrative)
  /**
   * 四段由**配置**合成（2026-12-06 23:0x 参数化）：一段可以由一问或多问组成
   * （发布解读的「传导与定价」就是两问拼的），拼法是配置里的 `sections.from`。
   */
  /**
   * 自审改过的**基问**（用户 2026-12-09）：`fixed` 是改后整段、`unresolved` 是原段加一句
   * 「未通过自检：…」。这里按基问粒度替换，再按配置拼段——不能整段整个换掉，
   * 因为一段可能由两问拼成（`judgement` = judgement + divergence，见档位配置）。
   */
  const reviewedSections = dialogue.selfReview === undefined
    ? undefined
    : (dialogue.narrative as unknown as Readonly<Record<string, string | undefined>>)
  const sectionKeys = profile.narrative.sections.map(section => section.key)
  const composed = Object.fromEntries(profile.narrative.sections.map((section) => [
    section.key,
    section.from.map(id => reviewedSections?.[id] ?? gapOr(dialogue.answers[id])).join('\n\n')
  ])) as Partial<Record<SessionNarrativeSectionKey, string>>
  /**
   * 平静日短版（用户 2026-12-08）：只有两段。
   *
   * 后两段**必须是空串而不是缺口句**——缺口句会说「这次没拿到」，而短版里那两段是我们故意
   * 没写，不是没拿到；把两件事写成同一句就是骗读者。
   */
  const quiet = profile.quiet === true
  const calendarEvent = profile.narrative.labels === 'calendar-event'
  /**
   * 辰龙六段记录（2026-12-09）：只记录、不拦——没有答案的段就不写这一段，缺了不影响落库；
   * 缺口只接具名闭集，由调用方给（这里不造缺口）。
   */
  const dragonWork = profile.dragonSectionOrder === undefined
    ? undefined
    : dragonWorkOf({
      order: profile.dragonSectionOrder,
      answers: dialogue.answers as Readonly<Partial<Record<string, string>>>,
      // 每一段挂它自己那一问引用的证据（执行层回传），同一个数只挂它自己的。
      ...(dialogue.sectionEvidence === undefined ? {} : { evidenceRefsByQuestion: invertSectionSources(dialogue.sectionEvidence, sectionSourcesOf(profile)) }),
      ...(dialogue.gaps === undefined ? {} : { gaps: dragonGapsOf({ gaps: dialogue.gaps, observedAt: input.observedAt ?? new Date().toISOString(), ...sectionSourcesParamOf(profile) }) }),
      ...sectionSourcesParamOf(profile),
      ...(input.facts === undefined ? {} : { surprise: dragonSurpriseOf(input.facts), pricing: dragonPricingOf(input.facts) })
    })
  /**
   * 四段属于哪一档（写进记录，渲染按它选标题）：**每一档都写**（用户 2026-12-07 11:3x）。
   *
   * 原来只写发布解读与资金面，市场状态/恐惧贪婪/持仓不写 kind，渲染就回落到盘口那套标题——
   * 子鼠的正文前面因此挂上「过去 8 小时」，读起来像结巴。档位标签本来就由配置给
   * （`profile.narrative.labels`），没有理由在记录里丢掉它；旧记录没有 kind 的仍按盘口那套显示。
   */
  const narratedKind = profile.narrative.labels
  /**
   * 短版：四段里只填两段，另外两段**显式清空**。
   *
   * 直接展开 `dialogue.narrative` 会把缺口句带进来（`judgement` 在没有这一问时就是缺口句），
   * 于是短版正文里会冒出「这次没拿到」——那是「读不到」，不是「故意没写」。
   */
  /**
   * 逐问答案（2026-12-15，形状由市场状态定）：按**步骤 id** 落，不按调用序号。
   *
   * 步骤 id 只有八个（顺序即读者面顺序）：move / nature / sync / watch / direction /
   * conclusion / action / report——问题 id 的 `chip→direction`、`plan→action` 在**这里**映射一次，
   * 记录里不写 chip/plan，读者面也不写 call_index（重试会整体挪位）。
   * 空答案不落：那一步没产出就不占一行（宁缺不凑，不拿别的步骤文本顶替）。
   */
  const STEP_ID_OF: Readonly<Record<string, string>> = {
    ...(profile.chipQuestionId === undefined ? {} : { [profile.chipQuestionId]: 'direction' }),
    ...(profile.planQuestionId === undefined ? {} : { [profile.planQuestionId]: 'action' })
  }
  // 观点卡问不进逐问痕迹：它不是读者看到的正文段，只是可选的送池决定。
  const sessionTrace = profile.questions
    .filter(question => String(question.id) !== 'postCard')
    .map(question => ({
      questionId: STEP_ID_OF[String(question.id)] ?? String(question.id),
      text: (dialogue.answers[question.id] ?? '').trim()
    }))
    .filter(entry => entry.text !== '')
  /** 这次有没有下判断：模型在方向那一行自己标的；没标就整项不写（不按方向推断）。 */
  const judgedState = profile.chipQuestionId === undefined
    ? undefined
    : parseSessionChip(dialogue.answers[profile.chipQuestionId] ?? '', ANALYSIS_DIRECTION_TERMS).judged
  const judged = judgedState === undefined ? undefined : { state: judgedState }
  const composedSections = Object.fromEntries(sectionKeys.map(key => [key, composed[key] ?? '']))
  const eventNarrative = quiet
    ? { ...composedSections, kind: narratedKind, quiet: true as const }
    : { ...composedSections, kind: narratedKind }
  /**
   * 时间轴那一行（也是推送正文第一行）：配置说取哪一问的首句，配置没说就沿用旧口径——
   * 盘口取动作那句、发布解读取第一段。首句取不到（那一问是缺口句）就落回第一段。
   */
  const summarySource = profile.summaryFrom === undefined ? undefined : dialogue.answers[profile.summaryFrom]
  const firstSectionKey = sectionKeys[0]
  const firstSectionText = firstSectionKey === undefined ? '' : (composed[firstSectionKey] ?? '')
  const summary = summarySource === undefined
    ? (calendarEvent ? (composed.previous ?? firstSectionText) : (dialogue.narrative.plan ?? firstSectionText))
    : firstSentenceOf(summarySource) ?? composed.previous ?? firstSectionText
  const postCard = postCardOfDialogue(dialogue.answers.postCard)
  return {
    ...(direction === undefined ? {} : { direction }),
    value: {
      // 逐问痕迹与判读状态是**payload 顶层**字段（形状由市场状态定，2026-12-15）：
      // 与 conclusion / sessionNarrative 并列，读者面的八步折叠与状态牌直接读它们。
      sessionTrace,
      ...(judged === undefined ? {} : { judged }),
      conclusion: {
        ...(direction === undefined ? {} : { direction }),
        summary,
        // 短版的「论证」就是因果：落到 causalChain；「变化」那一栏没有，留空串。
        change: quiet ? '' : (composed.previous ?? firstSectionText),
        causalChain: quiet ? (composed.judgement ?? '') : (composed.judgement ?? firstSectionText),
        conditions: [], macro: null, evidenceStrength: null,
        // 正文写缺口时，这一栏必须有对应条目：空数组会让界面上「缺口」那栏显示「没有缺口」，
        // 而正文正在讲三条腿没读数（2026-12-07 真机）。缺口一条对应「哪一问、为什么没答」。
        // 四段齐全的硬约束也在这里：某段拼出来是空的，就补一条**点名那一段**的缺口。
        dataGaps: [
          ...dialogue.gaps.map(gapTextOf),
          /**
           * 这一跑「要了、但没给到」的读数（2026-12-14 真机 `mi-ar-3dede523`）。
           *
           * 正文写着「纳指、黄金、美元三条腿没有三天读数」，而结构化缺口是空数组——界面上「缺口」
           * 那一栏于是显示「没有缺口」。只点名读数本身（哪一档、哪条腿），不转述模型的说法、不评价。
           */
          ...((dialogue.missingReadings ?? []).length === 0
            ? []
            : [`这次没给到的读数：${(dialogue.missingReadings ?? []).join('、')}`]),
          ...sectionKeys
            // 判据是「这一段没有任何一问给出回答」——缺口分支也会往 answers 里写缺口句，
            // 所以「拼出来是空串」永远不成立，不能拿它当判据。
            .filter(key => (profile.narrative.sections.find(section => section.key === key)?.from ?? []).every(questionId => dialogue.answers[questionId] === undefined))
            .map(key => `「${sectionLabelsOf(profile)[key]}」这一段这次没有内容`)
        ]
      },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [],
      // 短版不给动作两行：空串让渲染层的 `readSessionPlan` 判成「没有这一段」，而不是印出兜底句。
      // 没有动作问的档不写这个键（不是两行空串）。
      ...(quiet
        ? { sessionPlan: { suggested: '', avoid: '' } }
        : dialogue.sessionPlan === undefined ? {} : { sessionPlan: dialogue.sessionPlan }),
      /**
       * 资金面卡上那句「一句话故事」：**模型原话**，这里一个字都不改、不拼。
       * 那一问没答（或这档没有这一问）就不带字段——卡上「有就画、没有就不画」。
       */
      ...(storyIsAnswered(dialogue) ? { fundsStory: fundsStoryOf(dialogue.answers.story)! } : {}),
      ...(dragonWork === undefined ? {} : { dragonWork }),
      ...(postCard === undefined ? {} : { postCard }),
      // 触发句是**结构化**的：正文那一句由渲染层按语言拼，服务端不写死中文；手动触发没有它。
      sessionNarrative: readerWordsInNarrative({
        ...eventNarrative,
        ...(dialogue.narrative.direction === undefined ? {} : { direction: dialogue.narrative.direction }),
        ...(dialogue.narrative.confidence === undefined ? {} : { confidence: dialogue.narrative.confidence }),
        ...(triggerBasis === undefined ? {} : { trigger: triggerBasis })
      }, input.run?.id ?? 'unknown-run', sectionKeys)
    }
  }
}

/**
 * 落库前换一次读者词（用户 2026-12-10：「我哪看得懂什么这一拍那一拍」）。
 *
 * **存进去的就是读者读到的**：三面（详情 / 时间轴 / 推送）读同一份，不再各换一次。
 * 只换词：不删句、不改发不发、不判内容；换了几处记一行日志，事后能对账。
 */
function readerWordsInNarrative<T extends Readonly<Record<string, unknown>>>(
  narrative: T,
  runId: string,
  sectionKeys: readonly string[]
): T {
  let changed = 0
  const out: Record<string, unknown> = { ...narrative }
  for (const key of sectionKeys) {
    const value = out[key]
    if (typeof value !== 'string' || value === '') continue
    const { text, replaced } = readerWordsOf(value)
    if (replaced.length === 0) continue
    changed += replaced.reduce((sum, item) => sum + item.count, 0)
    out[key] = text
  }
  if (changed > 0) {
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_READER_WORDS', runId, replaced: changed }))
  }
  return out as T
}
