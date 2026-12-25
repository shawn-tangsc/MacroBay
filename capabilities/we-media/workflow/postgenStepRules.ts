/**
 * §9.38.1 R1：9 棒 → 本棒规则文件的单一映射表与提示词注入。
 *
 * 规则文件由 `scripts/generate-postgen-step-rules.mts` 从既有技能唯一内容源生成；
 * 本文件只放路径与提示词，供开场词、各棒交付要求、R2 交接包和守卫共用。
 */
export const POSTGEN_WRITER_CORE_REF = 'capabilities/we-media/skills/postgen/postgen-writer-core.md'
export const POSTGEN_EDITOR_CORE_REF = 'capabilities/we-media/skills/postgen/postgen-editor-core.md'

export const POSTGEN_NEVER_SKILL_READ =
  '不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文'

export type PostgenStepRule = Readonly<{
  index: number
  /** 9 棒交付步名（「三候选」「开工卡」等）。 */
  stepName: string
  /** 本棒规则文件（分段时为索引 SKILL.md）。 */
  rulesRef: string
  /** 本棒使用的常驻核心；没有则不带。 */
  coreRef?: string
}>

/** 步名与 `postGenerationWorkflow.ts` 的 9 棒顺序一一对应。 */
export const POSTGEN_STEP_RULES: readonly PostgenStepRule[] = Object.freeze([
  {
    index: 0, stepName: '初判',
    rulesRef: 'capabilities/we-media/skills/postgen/0-initial/SKILL.md',
    coreRef: POSTGEN_EDITOR_CORE_REF
  },
  {
    index: 1, stepName: '素材单',
    rulesRef: 'capabilities/we-media/skills/postgen/1-material/SKILL.md'
  },
  {
    index: 2, stepName: '三候选',
    rulesRef: 'capabilities/we-media/skills/postgen/2-topics/SKILL.md',
    coreRef: POSTGEN_WRITER_CORE_REF
  },
  {
    index: 3, stepName: '选观点',
    rulesRef: 'capabilities/we-media/skills/postgen/3-select/SKILL.md',
    coreRef: POSTGEN_EDITOR_CORE_REF
  },
  {
    index: 4, stepName: '开工卡',
    rulesRef: 'capabilities/we-media/skills/postgen/4-prep/SKILL.md',
    coreRef: POSTGEN_WRITER_CORE_REF
  },
  {
    index: 5, stepName: '逻辑大纲',
    rulesRef: 'capabilities/we-media/skills/postgen/5-outline/SKILL.md',
    coreRef: POSTGEN_WRITER_CORE_REF
  },
  {
    index: 6, stepName: '正文',
    rulesRef: 'capabilities/we-media/skills/postgen/6-body/SKILL.md',
    coreRef: POSTGEN_WRITER_CORE_REF
  },
  {
    index: 7, stepName: '标题',
    rulesRef: 'capabilities/we-media/skills/postgen/7-title/SKILL.md',
    coreRef: POSTGEN_WRITER_CORE_REF
  },
  {
    index: 8, stepName: '终审',
    rulesRef: 'capabilities/we-media/skills/postgen/8-final-review/SKILL.md',
    coreRef: POSTGEN_EDITOR_CORE_REF
  }
])

export function postgenStepRuleOf(index: number): PostgenStepRule | undefined {
  return POSTGEN_STEP_RULES.find((rule) => rule.index === index)
}

/** 每棒交付要求末尾的规则读取提示（单一文案，顺序与 9 棒一致）。 */
export function postgenRulesHintOf(stepIndex: number): string {
  const rule = postgenStepRuleOf(stepIndex)
  if (rule === undefined) throw new Error(`postgen step rule missing: ${String(stepIndex)}`)
  const core = rule.coreRef === undefined
    ? ''
    : `；常驻核心 \`${rule.coreRef}\`（本棒先 read 一次；换段后不保留上一棒读过的核心）`
  return `；**本棒规则文件：\`${rule.rulesRef}\`（先 read 一次再动笔${core}；${POSTGEN_NEVER_SKILL_READ}）；交完停，下一棒由平台叫醒**`
}

/** 开场词里只写一次：规则读法 + 常驻核心。 */
export function postgenRulesReadLineOf(): string {
  return `本单规则读法：每棒交付要求里给了本棒规则文件路径，先 read 一次再动笔；${POSTGEN_NEVER_SKILL_READ}；`
    + `常驻核心：写手 \`${POSTGEN_WRITER_CORE_REF}\`、巳蛇 \`${POSTGEN_EDITOR_CORE_REF}\`；每棒换段后先 read 一次本角色常驻核心（不依赖上一棒读过的上下文）。`
}

/** 开场词里只写一次：并行只读、去重读、一次交付与工具轮次目标（§9.30.4，纯提示词）。 */
export function postgenToolUseLineOf(): string {
  return '工具使用（提示词，不设内容门禁）：同一轮把互不依赖的只读调用一次并行发出，'
    + '需要看结果才能决定的下一步再开下一轮；交接包/原文包/sourcePack 已给的不再调工具重取，'
    + '不通过 delegate_work 向别的角色追问取数；每棒交付只调一次 submit_delivery；'
    + '全棒目标 ≤3–4 轮工具往返、≤60 次调用。'
}
