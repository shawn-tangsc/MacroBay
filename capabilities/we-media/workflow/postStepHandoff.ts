/**
 * §9.38.2 R2：按棒结构化交接包（纯函数，从本单已有结构化字段构建）。
 *
 * 每棒只给该棒必需字段：原文/读数完整不截断，缺项如实 null，不编；
 * 不带整群消息数组、旧工具原始返回、非本棒原文。说明部分（不含必留原文与规则文件）≤8KB。
 * 平台 `wakeNextStep` 只收 `{ text }`；规则路径写在 text 内，平台不解析、不另收规则字段。
 */
import type { GroupTaskRun, GroupTaskStep } from '@platform/ai/agent/capabilities/groupTask'
import { eventTimeOf, type PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'

import { sourcePackHandoffTextOf, sourcePackOfSteps } from '../contracts/postSourcePack'
import type { PostGenerationJudgement } from './postGenerationJudgement'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import type { PostAnalysisEvidence } from '../contracts/postAnalysisEvidence'
import { seedCandidatesContainInternalAnalysis } from '../contracts/postGenerationSeedSource'
import { frozenEvidenceHandoffTextOf } from './postGenerationFrozenEvidence'
import { recentPostsBlockOf } from './postGenerationGoal'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { gateConclusionBlockOf, seedCandidatesBlockOf } from './postGenerationSeeds'
import { postgenRuleBundleOf, postgenStepRuleOf, POSTGEN_NEVER_SKILL_READ } from './postgenStepRules'
import { RECEIPT_NAMES, receiptSnapshotOfStep } from './postGenerationTraceFields'
import { briefHandoffTextOf, normalizeBrief, type PostGenerationBrief } from '../contracts/postGenerationBrief'
import type { PostSourcePack } from '../contracts/postSourcePack'
import type { PostgenFlow, PostgenFrozenInitialConclusion } from './postgenFlow'
import type { RecentPublishedPromptPost } from '../store/recentPublished'

export type PostStepHandoffContext = Readonly<{
  material: PostGenerationMaterial
  judgement: PostGenerationJudgement
  originPool?: 'material' | 'view'
  readerMessage?: string
  seedCandidates?: readonly PostGenerationSeedCandidate[]
  /** §9.45.4 素材单专属冻结证据；只在第 1 棒交接呈现，不进常驻 seed/seedCandidates payload。 */
  frozenAnalysisEvidence?: readonly PostAnalysisEvidence[]
  recentPosts?: readonly RecentPublishedPromptPost[]
  nowMs?: number
  /** 交接构建时读书：sourcePack 读取时已过 expiresAt 标 stale。 */
  now?: () => Date
  /** §9.60 流程版本：缺省旧 8 棒（三棒交接按初判 brief/sourcePack 组织）。 */
  flow?: PostgenFlow
  /** §9.60.4 A/B 试跑冻结的 sourcePack：初判原样写入，正文/终审交接直接用它。 */
  trialSourcePack?: PostSourcePack
  /** §9.60.4 trial-only：对照单缺 gate 结论时沿用旧单初判结论 + plan（不补造分数/有效期）。 */
  frozenInitialConclusion?: PostgenFrozenInitialConclusion
}>

export type PostStepHandoffSection = Readonly<{ key: string; text: string }>

export type PostStepHandoff = Readonly<{
  stepIndex: number
  stepName: string
  rulesRef: string
  coreRef?: string
  ruleText: string
  coreText?: string
  text: string
  textBytes: number
  explanation: string
  explanationBytes: number
  sections: readonly PostStepHandoffSection[]
}>

/** seed 体积记录与防失控上限：超限直接报错（不截断原文/规则/核心）。 */
export const MAX_POST_STEP_HANDOFF_BYTES = 1024 * 1024

const MAX_EXPLANATION_BYTES = 8192

function textOrNull(value: string | undefined | null): string {
  return value === undefined || value === null || value === '' ? 'null' : value
}

function sectionOf(key: string, title: string, body: string): PostStepHandoffSection {
  return Object.freeze({ key, text: `【${title}】\n${body.trim() === '' ? 'null' : body}\n` })
}

function stepNamed(run: GroupTaskRun, name: string): GroupTaskStep | undefined {
  return run.steps.find((step) => step.name === name)
}

function rawDataOf(run: GroupTaskRun, name: string): string | null {
  const data = stepNamed(run, name)?.data
  return typeof data === 'string' && data.trim() !== '' ? data : null
}

function materialSection(context: PostStepHandoffContext): PostStepHandoffSection {
  const material = context.material
  const lines = [
    `标题：${textOrNull(material.title)}`,
    `素材原文（逐字，必留，不截断）：\n${textOrNull(material.body)}`,
    `链接：${textOrNull(material.url)}`,
    `素材发布时间：${textOrNull(material.publishedAt)}`,
    `事件发生时间：${textOrNull(eventTimeOf(material.body))}`,
    `素材 id：${textOrNull(material.itemId)}`
  ]
  return sectionOf('material', '本单素材（必留原文，不截断）', lines.join('\n'))
}

function readerSection(context: PostStepHandoffContext): PostStepHandoffSection {
  return sectionOf(
    'reader',
    '读者自己说的话（逐字，必留，不截断）',
    textOrNull(context.readerMessage)
  )
}

function seedsSection(context: PostStepHandoffContext): PostStepHandoffSection {
  const block = seedCandidatesBlockOf(context.seedCandidates).join('\n')
  return sectionOf('seeds', '本单候选来源与用户口头要求（原样）', block === '' ? 'null' : block)
}

function judgementSection(context: PostStepHandoffContext): PostStepHandoffSection {
  const judgement = context.judgement
  if (context.originPool === 'view' || judgement.source === 'candidate-view') {
    return sectionOf(
      'judgement',
      '主内容来源说明',
      judgement.message ?? 'null'
    )
  }
  if (judgement.state === 'available') {
    return sectionOf('judgement', '申猴判读（已落库，原样，必留）', judgement.text === '' ? 'null' : judgement.text)
  }
  return sectionOf('judgement', '申猴判读（读不到，不许编）', judgement.message ?? 'null')
}

function frozenEvidenceSection(context: PostStepHandoffContext, flow: PostgenFlow = 'legacy-8'): PostStepHandoffSection | undefined {
  const evidence = context.frozenAnalysisEvidence ?? []
  const internalOrigin = seedCandidatesContainInternalAnalysis(context.seedCandidates)
  if (!internalOrigin && evidence.length === 0) return undefined
  const threeStep = flow === 'three-step'
  const text = evidence.length === 0
    ? `未随请求带入冻结证据：本单主内容来自内部分析，${threeStep ? '初判' : '素材单'}不取数、不上网、不重搜；按缺证据如实写 sourcePack 缺口，不重试、不猜、不编。`
    : frozenEvidenceHandoffTextOf(evidence, threeStep ? { threeStep: true } : {})
  return sectionOf(
    'frozenEvidence',
    `${threeStep ? '初判' : '素材单'}专属冻结证据（内部分析，原样写进 fields.sourcePack）`,
    text
  )
}

function gateSection(context: PostStepHandoffContext): PostStepHandoffSection {
  const gate = gateConclusionBlockOf(context.seedCandidates).join('\n')
  if (gate === '' && context.frozenInitialConclusion !== undefined) {
    return sectionOf(
      'gate',
      '巳蛇初读结论（已落库，原样，不重判）',
      'null（本单无初读 gate 结论；试跑沿用旧单初判结论，见下一段「旧单初判结论（试跑冻结）」，按接旧结论处理、不重判）'
    )
  }
  return sectionOf(
    'gate',
    '巳蛇初读结论（已落库，原样，不重判）',
    gate === '' ? 'null（未走过初读 gate，本棒按规则做唯一一次完整初判）' : gate
  )
}

function frozenInitialSection(context: PostStepHandoffContext): PostStepHandoffSection | undefined {
  const frozen = context.frozenInitialConclusion
  if (frozen === undefined) return undefined
  return sectionOf(
    'frozenInitial',
    '旧单初判结论（试跑冻结，接结论不重判；原文与 plan 原样）',
    [
      `旧单初判原文：\n${frozen.text}`,
      `旧单初判 verdict：${frozen.verdict ?? 'null'} · reason：${frozen.reason ?? 'null'}`,
      `旧单 plan：form=${frozen.plan.form} · writer=${frozen.plan.writer ?? 'null'} · defaulted=${frozen.plan.defaulted === null ? 'null' : String(frozen.plan.defaulted)}`,
      `来源：revision=${frozen.revision === null ? 'null' : String(frozen.revision)} · seq=${frozen.seq === null ? 'null' : String(frozen.seq)} · at=${frozen.at ?? 'null'}`,
      '本棒按旧单初判结论处理：不再重判能不能写/时效/评分，不写「不写：…」；只交 fields.brief（四样）+ fields.sourcePack。'
    ].join('\n')
  )
}

function briefOfRun(run: GroupTaskRun): PostGenerationBrief | null {
  const step = stepNamed(run, '初判')
  return step === undefined ? null : normalizeBrief(step.fields?.brief)
}

function briefSection(run: GroupTaskRun): PostStepHandoffSection {
  return sectionOf('brief', '初判 brief（四样，给写手的开工依据）', briefHandoffTextOf(briefOfRun(run)))
}

function sourcePackSection(run: GroupTaskRun, context: PostStepHandoffContext): PostStepHandoffSection {
  const flow = context.flow ?? 'legacy-8'
  const pack = flow === 'three-step' && context.trialSourcePack !== undefined
    ? context.trialSourcePack
    : sourcePackOfSteps(run.steps, flow)
  if (pack === undefined) {
    return sectionOf(
      'sourcePack',
      '本单原文/素材包（sourcePack）',
      flow === 'three-step'
        ? 'null（本单还没有 sourcePack：等初判交 fields.sourcePack）'
        : 'null（旧单没有 sourcePack：回退开场素材、素材单与申猴判读，不重取新来源）'
    )
  }
  const nowMs = context.nowMs ?? context.now?.().getTime()
  const text = sourcePackHandoffTextOf(pack, nowMs === undefined ? {} : { nowMs })
  return sectionOf('sourcePack', '本单原文/素材包（sourcePack，ok 原文/读数完整不截断）', text)
}

function recentSection(context: PostStepHandoffContext): PostStepHandoffSection {
  const block = recentPostsBlockOf(context.recentPosts).join('\n')
  return sectionOf('recent', '最近已发（只作别重复参考，必留）', block === '' ? 'null' : block)
}

function receiptSection(run: GroupTaskRun): PostStepHandoffSection {
  const step = stepNamed(run, '正文')
  if (step === undefined) return sectionOf('receipt', '回执六项（fields.回执）', 'null')
  const receipt = receiptSnapshotOfStep(step)
  if (receipt === null) return sectionOf('receipt', '回执六项（fields.回执）', 'null')
  return sectionOf(
    'receipt',
    '回执六项（fields.回执，必留，不进正文）',
    RECEIPT_NAMES.map((name) => `${name}：${receipt[name] ?? 'null'}`).join('\n')
  )
}

function stepBodySection(run: GroupTaskRun): PostStepHandoffSection {
  const snapshot = postSnapshotOfRunStepsOf(run.steps)
  return sectionOf('body', '正文全文（必留，不截断）', textOrNull(snapshot.body))
}

function titleSection(run: GroupTaskRun): PostStepHandoffSection {
  const snapshot = postSnapshotOfRunStepsOf(run.steps)
  return sectionOf('title', '标题（成品）', textOrNull(snapshot.title))
}

function explanationFor(stepIndex: number, flow: PostgenFlow): string {
  const rule = postgenStepRuleOf(stepIndex, flow)
  if (rule === undefined) throw new Error(`postgen step rule missing: ${String(stepIndex)}`)
  const lines = [
    `# 上一棒交接：请处理第 ${String(stepIndex)} 棒（${rule.stepName}）`,
    '',
    `${rule.coreRef === undefined ? '本棒规则全文' : '本棒规则全文与常驻核心全文'}已随本条给出，直接执行；不要 read 规则/核心文件、不要 find/ls/grep 找规则；${POSTGEN_NEVER_SKILL_READ}。`,
    '本棒只处理这一棒：交接包已给的不再调工具重取，不重放旧群消息或旧工具返回；交接包里的必留原文完整不截断，缺项如实 null 不编；交完停，下一棒由平台叫醒。'
  ]
  if ((flow === 'legacy-8' && stepIndex === 6) || (flow === 'three-step' && stepIndex === 1)) {
    lines.push('本棒同次交成品正文与成品标题：正文放 `fields.正文`（整篇干净正文，逐字）；成品标题放 `fields.title`，并在交付里另起一行 `【标题】<成品>`；回执六项（爆点／判断／依据／反证／失效条件／身份）放 `fields.回执`，不写进正文。最后一段随正文一次成文、不单拆、不单独生成。')
  }
  if ((flow === 'legacy-8' && stepIndex === 7) || (flow === 'three-step' && stepIndex === 2)) {
    lines.push('本棒只审对错、不审风格/AI 味；不改稿代笔，结论只给过 / 不过（改正文或改标题，只交审稿结论）/ 不发；不过等平台退回正文棒改稿（最多 3 轮），不要报 failed。')
  }
  if (flow === 'three-step' && stepIndex === 0) {
    lines.push('本棒交 `fields.brief`（thesis/evidence/reader/numbers.allow·forbid 四样）与 `fields.sourcePack`；未 gated 的原始素材可交「不写：<原因>」拒绝，已过初读 gate 的候选不重判。')
  }
  return `${lines.join('\n')}\n`
}

function requiredSections(
  run: GroupTaskRun,
  context: PostStepHandoffContext,
  stepIndex: number,
  flow: PostgenFlow
): readonly PostStepHandoffSection[] {
  const initial = (): PostStepHandoffSection => sectionOf('initial', '初判结论（上一棒原文，必留）', rawDataOf(run, '初判') ?? 'null')
  const materialSheet = (): PostStepHandoffSection => sectionOf('materialSheet', '素材单（上一棒原文）', rawDataOf(run, '素材单') ?? 'null')
  const topics = (): PostStepHandoffSection => sectionOf('topics', '三候选全文（上一棒原文，必留）', rawDataOf(run, '三候选') ?? 'null')
  const selected = (): PostStepHandoffSection => sectionOf('selected', '选观点（上一棒原文）', rawDataOf(run, '选观点') ?? 'null')
  const prep = (): PostStepHandoffSection => sectionOf('prep', '开工卡（上一棒原文）', rawDataOf(run, '开工卡') ?? 'null')
  const outline = (): PostStepHandoffSection => sectionOf('outline', '逻辑大纲（上一棒原文）', rawDataOf(run, '逻辑大纲') ?? 'null')
  const brief = (): PostStepHandoffSection => briefSection(run)
  const body = (): PostStepHandoffSection => stepBodySection(run)
  const title = (): PostStepHandoffSection => titleSection(run)
  const material = (): PostStepHandoffSection => materialSection(context)
  const reader = (): PostStepHandoffSection => readerSection(context)
  const seeds = (): PostStepHandoffSection => seedsSection(context)
  const judgement = (): PostStepHandoffSection => judgementSection(context)
  const gate = (): PostStepHandoffSection => gateSection(context)
  const sourcePack = (): PostStepHandoffSection => sourcePackSection(run, context)
  const recent = (): PostStepHandoffSection => recentSection(context)
  const receipt = (): PostStepHandoffSection => receiptSection(run)
  if (flow === 'three-step') {
    switch (stepIndex) {
      case 0: {
        const frozen = frozenEvidenceSection(context, flow)
        const frozenInitial = frozenInitialSection(context)
        return [
          material(), reader(), seeds(), judgement(), gate(),
          ...(frozenInitial === undefined ? [] : [frozenInitial]),
          ...(frozen === undefined ? [] : [frozen]),
          ...(context.trialSourcePack === undefined ? [] : [sourcePack()])
        ]
      }
      case 1:
        return [brief(), sourcePack(), material(), reader(), seeds(), judgement(), gate(), recent()]
      case 2:
        return [body(), title(), brief(), sourcePack(), material(), reader(), seeds(), judgement(), gate(), receipt()]
      default:
        throw new Error(`unknown three-step postgen step: ${String(stepIndex)}`)
    }
  }
  switch (stepIndex) {
    case 0:
      return [material(), reader(), seeds(), judgement(), gate()]
    case 1: {
      const frozen = frozenEvidenceSection(context)
      return [initial(), material(), reader(), seeds(), judgement(), gate(), ...(frozen === undefined ? [] : [frozen])]
    }
    case 2:
      return [initial(), materialSheet(), sourcePack(), material(), reader(), seeds(), judgement(), gate()]
    case 3:
      return [topics(), initial(), material(), reader(), seeds(), judgement(), gate(), materialSheet(), sourcePack()]
    case 4:
      return [selected(), materialSheet(), initial(), material(), reader(), seeds(), judgement(), gate(), sourcePack()]
    case 5:
      return [prep(), selected()]
    case 6:
      return [
        prep(), outline(), selected(), materialSheet(), sourcePack(),
        initial(), material(), reader(), seeds(), judgement(), gate(), recent()
      ]
    case 7:
      return [
        body(), title(), materialSheet(), sourcePack(), initial(),
        material(), reader(), seeds(), judgement(), gate(), receipt()
      ]
    default:
      throw new Error(`unknown postgen step: ${String(stepIndex)}`)
  }
}

export function postStepHandoffOf(input: Readonly<{
  stepIndex: number
  run: GroupTaskRun
  context: PostStepHandoffContext
  flow?: PostgenFlow
}>): PostStepHandoff {
  const flow = input.flow ?? input.context.flow ?? 'legacy-8'
  const rule = postgenStepRuleOf(input.stepIndex, flow)
  if (rule === undefined) throw new Error(`postgen step rule missing: ${String(input.stepIndex)}`)
  const bundle = postgenRuleBundleOf(input.stepIndex, flow)
  const explanation = explanationFor(input.stepIndex, flow)
  const explanationBytes = Buffer.byteLength(explanation, 'utf8')
  if (explanationBytes > MAX_EXPLANATION_BYTES) {
    throw new Error(`post step handoff explanation exceeds 8KB: ${String(input.stepIndex)}`)
  }
  const sections = requiredSections(input.run, input.context, input.stepIndex, flow)
  const ruleBlock = `【本棒规则全文（${bundle.stepName}，随本条给出，直接执行）】\n${bundle.ruleText}`
  const coreBlock = bundle.coreText === undefined ? '' : `【本角色常驻核心全文（随本条给出，直接执行）】\n${bundle.coreText}`
  const text = [`${explanation}`, ruleBlock, ...(coreBlock === '' ? [] : [coreBlock]), ...sections.map((section) => section.text)].join('\n')
  const textBytes = Buffer.byteLength(text, 'utf8')
  if (textBytes > MAX_POST_STEP_HANDOFF_BYTES) {
    throw new Error(`post-step handoff seed exceeds ${String(MAX_POST_STEP_HANDOFF_BYTES)} bytes (got ${String(textBytes)})`)
  }
  return Object.freeze({
    stepIndex: input.stepIndex,
    stepName: rule.stepName,
    rulesRef: rule.rulesRef,
    ...(rule.coreRef === undefined ? {} : { coreRef: rule.coreRef }),
    ruleText: bundle.ruleText,
    ...(bundle.coreText === undefined ? {} : { coreText: bundle.coreText }),
    text,
    textBytes,
    explanation,
    explanationBytes,
    sections: Object.freeze(sections)
  })
}

/** 平台 `wakeNextStep` 只收 `{ text }`；规则路径已写在 text 内。 */
export function postStepWakeOf(input: Readonly<{
  stepIndex: number
  run: GroupTaskRun
  context: PostStepHandoffContext
  flow?: PostgenFlow
}>): Readonly<{ text: string }> | undefined {
  const flow = input.flow ?? input.context.flow ?? 'legacy-8'
  if (!Number.isInteger(input.stepIndex) || postgenStepRuleOf(input.stepIndex, flow) === undefined) return undefined
  const handoff = postStepHandoffOf(input)
  return Object.freeze({ text: handoff.text })
}

export function postgenWakeNextStepHookOf(
  context: PostStepHandoffContext
): (input: Readonly<{ stepIndex: number; run: GroupTaskRun }>) => Readonly<{ text: string }> | undefined {
  return (input) => postStepWakeOf({ stepIndex: input.stepIndex, run: input.run, context })
}
