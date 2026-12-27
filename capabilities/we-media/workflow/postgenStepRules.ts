/**
 * §9.38.1 R1：8 棒（§9.47.3，标题并入正文棒）→ 本棒规则文件的单一映射表与提示词注入。
 *
 * 规则文件由 `scripts/generate-postgen-step-rules.mts` 从既有技能唯一内容源生成；
 * 本文件放路径映射、构建期规则/核心读入与提示词，供开场词、各棒交付要求、R2 交接包和守卫共用。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import type { PostgenFlow } from './postgenFlow'

export const POSTGEN_WRITER_CORE_REF = 'capabilities/we-media/skills/postgen/postgen-writer-core.md'
export const POSTGEN_EDITOR_CORE_REF = 'capabilities/we-media/skills/postgen/postgen-editor-core.md'

export const POSTGEN_NEVER_SKILL_READ =
  '不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文'

export type PostgenStepRule = Readonly<{
  index: number
  /** 8 棒交付步名（「三候选」「开工卡」等）。 */
  stepName: string
  /** 本棒规则文件（分段时为索引 SKILL.md）。 */
  rulesRef: string
  /** 本棒使用的常驻核心；没有则不带。 */
  coreRef?: string
}>

/** 本棒规则（含分段）与常驻核心的构建期读入结果；seed/开场直接嵌入全文，不靠路径读取。 */
export type PostgenRuleBundle = Readonly<{
  stepIndex: number
  stepName: string
  rulesRef: string
  ruleFiles: readonly Readonly<{ ref: string; text: string }>[]
  ruleText: string
  coreRef?: string
  coreText?: string
}>

function skillRootCandidates(): readonly string[] {
  const roots: string[] = []
  const resourcesPath = (process as { resourcesPath?: unknown }).resourcesPath
  if (typeof resourcesPath === 'string' && resourcesPath !== '') {
    roots.push(join(resourcesPath, 'skills', 'capabilities', 'we-media'))
  }
  roots.push(join(process.cwd(), 'capabilities', 'we-media', 'skills'))
  return roots
}

function skillRelativeOf(ref: string): string {
  const prefix = 'capabilities/we-media/skills/'
  return ref.startsWith(prefix) ? ref.slice(prefix.length) : ref
}

/** 规则/核心在磁盘上的实际路径（开发期仓库路径或打包后 resources 路径）；找不到返回 undefined。 */
export function postgenSkillFilePathOf(ref: string): string | undefined {
  const rel = skillRelativeOf(ref)
  for (const root of skillRootCandidates()) {
    const candidate = resolve(root, rel)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

function readTextFile(ref: string): string {
  const path = postgenSkillFilePathOf(ref)
  if (path === undefined) throw new Error(`postgen rule/core file missing: ${ref}`)
  return readFileSync(path, 'utf8')
}

/** 读入本棒规则全文（分段按序全部）与对应常驻核心全文；缺失直接抛错（不静默用路径/空内容顶）。 */
export type PostgenRuleLookup = number | Readonly<{ flow?: PostgenFlow; stepIndex?: number; stepName?: string }>

function ruleOfLookup(lookup: PostgenRuleLookup, flow?: PostgenFlow): PostgenStepRule | undefined {
  if (typeof lookup === 'number') return postgenStepRuleOf(lookup, flow ?? 'legacy-8')
  const resolvedFlow = flow ?? lookup.flow ?? 'legacy-8'
  if (lookup.stepName !== undefined) return postgenStepRuleByNameOf(lookup.stepName, resolvedFlow)
  return lookup.stepIndex === undefined ? undefined : postgenStepRuleOf(lookup.stepIndex, resolvedFlow)
}

export function postgenRuleBundleOf(lookup: PostgenRuleLookup, flow?: PostgenFlow): PostgenRuleBundle {
  const rule = ruleOfLookup(lookup, flow)
  if (rule === undefined) {
    const label = typeof lookup === 'number' ? String(lookup) : JSON.stringify(lookup)
    throw new Error(`postgen step rule missing: ${label}`)
  }
  const filePath = postgenSkillFilePathOf(rule.rulesRef)
  if (filePath === undefined) throw new Error(`postgen rule file missing: ${rule.rulesRef}`)
  const fileName = rule.rulesRef.slice(rule.rulesRef.lastIndexOf('/') + 1)
  const ruleFiles = fileName === 'SKILL.md'
    ? (() => {
        // 旧 8 棒：目录入口 SKILL.md（分段时按序读完目录内全部分段文件）。
        const dir = dirname(filePath)
        const prefix = rule.rulesRef.slice(0, rule.rulesRef.lastIndexOf('/') + 1)
        const names = readdirSync(dir)
          .filter((name) => name.endsWith('.md'))
          .sort((left, right) => left === 'SKILL.md' ? -1 : right === 'SKILL.md' ? 1 : left.localeCompare(right, 'en'))
        return names.map((name) => Object.freeze({
          ref: `${prefix}${name}`,
          text: readFileSync(join(dir, name), 'utf8')
        }))
      })()
    // 三棒：单文件源直接只读本文件（同目录下还有另外两棒，不可整目录拼进来）。
    : [Object.freeze({ ref: rule.rulesRef, text: readTextFile(rule.rulesRef) })]
  const ruleText = ruleFiles.map((file) => file.text).join('\n')
  const coreText = rule.coreRef === undefined ? undefined : readTextFile(rule.coreRef)
  return Object.freeze({
    stepIndex: rule.index,
    stepName: rule.stepName,
    rulesRef: rule.rulesRef,
    ruleFiles: Object.freeze(ruleFiles),
    ruleText,
    ...(rule.coreRef === undefined ? {} : { coreRef: rule.coreRef }),
    ...(coreText === undefined ? {} : { coreText })
  })
}

/** 开场/交接里直接嵌入的整块文本（规则全文 + 常驻核心全文）；内容原样，不截断。 */
export function postgenRuleEmbedTextOf(lookup: PostgenRuleLookup, flow?: PostgenFlow): string {
  const bundle = postgenRuleBundleOf(lookup, flow)
  const parts = [
    `【本棒规则全文（${bundle.stepName}，随本条给出，直接执行）】`,
    bundle.ruleText,
  ]
  if (bundle.coreText !== undefined) {
    parts.push('【本角色常驻核心全文（随本条给出，直接执行）】', bundle.coreText)
  }
  return parts.join('\n')
}

/** 步名与 `postGenerationWorkflow.ts` 的 8 棒顺序一一对应（标题并入正文棒，终审 index 7）。 */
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
    index: 7, stepName: '终审',
    rulesRef: 'capabilities/we-media/skills/postgen/8-final-review/SKILL.md',
    coreRef: POSTGEN_EDITOR_CORE_REF
  }
])

/** §9.60.1 三棒规则直接读已提交的三棒技能源（`skills/three-step/*`，自包含无旧核心；不再生成 postgen/0-read）。 */
export const POSTGEN_THREE_STEP_RULES: readonly PostgenStepRule[] = Object.freeze([
  {
    index: 0, stepName: '初判',
    rulesRef: 'capabilities/we-media/skills/three-step/0-initial.md'
  },
  {
    index: 1, stepName: '正文',
    rulesRef: 'capabilities/we-media/skills/three-step/1-body.md'
  },
  {
    index: 2, stepName: '终审',
    rulesRef: 'capabilities/we-media/skills/three-step/2-final.md'
  }
])

/** 两套流程并存的规则表（旧 8 棒在 A/B 期间原样保留）。 */
export const POSTGEN_STEP_RULES_BY_FLOW: Readonly<Record<PostgenFlow, readonly PostgenStepRule[]>> = Object.freeze({
  'legacy-8': POSTGEN_STEP_RULES,
  'three-step': POSTGEN_THREE_STEP_RULES
})

export function postgenStepRulesOf(flow: PostgenFlow): readonly PostgenStepRule[] {
  return POSTGEN_STEP_RULES_BY_FLOW[flow] ?? POSTGEN_STEP_RULES
}

export function postgenStepRuleOf(index: number, flow: PostgenFlow = 'legacy-8'): PostgenStepRule | undefined {
  return postgenStepRulesOf(flow).find((rule) => rule.index === index)
}

export function postgenStepRuleByNameOf(stepName: string, flow: PostgenFlow = 'legacy-8'): PostgenStepRule | undefined {
  return postgenStepRulesOf(flow).find((rule) => rule.stepName === stepName)
}

/** 每棒交付要求末尾的规则读取提示（单一文案，顺序与 8 棒一致）。 */
export function postgenRulesHintOf(lookup: PostgenRuleLookup, flow?: PostgenFlow): string {
  const rule = ruleOfLookup(lookup, flow)
  if (rule === undefined) {
    const label = typeof lookup === 'number' ? String(lookup) : JSON.stringify(lookup)
    throw new Error(`postgen step rule missing: ${label}`)
  }
  const core = rule.coreRef === undefined ? '' : '与常驻核心全文'
  return `；**本棒规则${core}已随本条开场/交接消息给出，直接执行；不要 read 规则/核心文件、不要 find/ls/grep 找规则；${POSTGEN_NEVER_SKILL_READ}；交完停，下一棒由平台叫醒**`
}

/** 按步名取终审规则全文（续单改稿叫审等离散步索引的场景；旧 8 棒/三棒各自取对的那份）。 */
export function postgenRuleEmbedTextByNameOf(stepName: string, flow: PostgenFlow = 'legacy-8'): string {
  return postgenRuleEmbedTextOf({ flow, stepName })
}

/** 开场词里只写一次：规则/核心随消息直接给出，不再 read/搜索文件。 */
export function postgenRulesReadLineOf(): string {
  return '本单规则读法：每棒规则全文与对应常驻核心（若有）全文已随开场（第 0 棒）或平台交接消息（后续棒）直接给出，直接执行；'
    + `不要 read 规则/核心文件、不要 find/ls/grep 找规则；${POSTGEN_NEVER_SKILL_READ}；交完停，下一棒由平台叫醒。`
}

/** 开场词里只写一次：并行只读、去重读、一次交付与工具轮次目标（§9.30.4，纯提示词）。 */
export function postgenToolUseLineOf(): string {
  return '工具使用（提示词，不设内容门禁）：同一轮把互不依赖的只读调用一次并行发出，'
    + '需要看结果才能决定的下一步再开下一轮；交接包/原文包/sourcePack 已给的不再调工具重取，'
    + '不通过 delegate_work 向别的角色追问取数；每棒交付只调一次 submit_delivery；'
    + '全棒目标 ≤3–4 轮工具往返、≤60 次调用。'
}
