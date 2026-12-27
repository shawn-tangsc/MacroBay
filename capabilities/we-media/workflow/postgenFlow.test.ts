import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { stepNameOf } from '@platform/ai/agent/capabilities/groupTask'

import { POSTGEN_STEP_MARKERS, POSTGEN_THREE_STEP_MARKERS, markerStepExistsIn } from './postGenerationStepMarkers'
import { threeStepDeliverablesOf } from './postGenerationThreeStep'
import {
  POSTGEN_DEFAULT_FLOW,
  flowOfPayload,
  flowOfRun,
  flowVersionOfRequest,
  trialOfRequest,
  trialSourcePackOfRequest
} from './postgenFlow'
import {
  POSTGEN_STEP_RULES_BY_FLOW,
  postgenRuleBundleOf,
  postgenRuleEmbedTextByNameOf
} from './postgenStepRules'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')

describe('§9.60.1 流程版本与试跑请求字段：默认三棒，旧 8 棒显式传', () => {
  it('POSTGEN_DEFAULT_FLOW=three-step；显式 legacy-8 认；缺省/非法回落默认', () => {
    expect(POSTGEN_DEFAULT_FLOW).toBe('three-step')
    expect(flowVersionOfRequest(undefined)).toBe('three-step')
    expect(flowVersionOfRequest({})).toBe('three-step')
    expect(flowVersionOfRequest({ flowVersion: 'three-step' })).toBe('three-step')
    expect(flowVersionOfRequest({ flowVersion: 'legacy-8' })).toBe('legacy-8')
    expect(flowVersionOfRequest({ flowVersion: 'bogus' })).toBe('three-step')
  })

  it('trial 只认带非空 controlWorkKey 的对象（trim）；trialSourcePack 按 PostSourcePack 归一', () => {
    expect(trialOfRequest({})).toBeUndefined()
    expect(trialOfRequest({ trial: { controlWorkKey: '   ' } })).toBeUndefined()
    expect(trialOfRequest({ trial: { controlWorkKey: ' postgen:a@b ' } })).toEqual({ controlWorkKey: 'postgen:a@b' })
    const pack = { version: 1, items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '全文' }] }
    expect(trialSourcePackOfRequest({ trialSourcePack: pack })).toMatchObject({ version: 1, items: [{ ref: 'news:n1' }] })
    expect(trialSourcePackOfRequest({ trialSourcePack: { version: 1 } })).toBeUndefined()
  })

  it('trial 解析并保留 trial-only frozenInitialConclusion；不合法形状丢弃、不编', () => {
    const frozen = {
      text: '【初判】能写：ETH 永续多头正在平仓离场',
      at: '2026-12-26T10:50:59.691Z',
      revision: 18,
      seq: 19346,
      verdict: '能写',
      reason: null,
      plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false }
    }
    expect(trialOfRequest({ trial: { controlWorkKey: 'postgen:a@b', frozenInitialConclusion: frozen } }))
      .toEqual({ controlWorkKey: 'postgen:a@b', frozenInitialConclusion: frozen })
    expect(trialOfRequest({ trial: { controlWorkKey: 'postgen:a@b', frozenInitialConclusion: { text: 'x', plan: { form: '' } } } }))
      .toEqual({ controlWorkKey: 'postgen:a@b' })
    expect(trialOfRequest({ trial: { controlWorkKey: 'postgen:a@b', frozenInitialConclusion: { text: '  ', plan: { form: 'opinion-comment' } } } }))
      .toEqual({ controlWorkKey: 'postgen:a@b' })
  })
})

describe('§9.60.1 三棒标记沿用旧 8 子集、不新增【初读】', () => {
  it('POSTGEN_STEP_MARKERS 仍是旧 8 个、不含【初读】；三棒交付步名是 初判/正文/终审', () => {
    expect(POSTGEN_STEP_MARKERS).toHaveLength(8)
    expect(POSTGEN_STEP_MARKERS).not.toContain('【初读】')
    expect(POSTGEN_THREE_STEP_MARKERS).toEqual(['【初判】', '【正文】', '【终审】'])
    for (const marker of POSTGEN_THREE_STEP_MARKERS) expect(POSTGEN_STEP_MARKERS).toContain(marker)
    const specs = threeStepDeliverablesOf().map((deliverable) => ({ deliverable }))
    expect(specs.map((spec) => stepNameOf(spec as never))).toEqual(['初判', '正文', '终审'])
    for (const marker of POSTGEN_THREE_STEP_MARKERS) {
      expect(markerStepExistsIn(specs as never, marker), marker).toBe(true)
    }
    expect(markerStepExistsIn(specs as never, '【素材单】')).toBe(false)
    expect(markerStepExistsIn(specs as never, '【三候选】')).toBe(false)
    expect(markerStepExistsIn(specs as never, '【终审】')).toBe(true)
  })
})

describe('§9.60.1 双 flow 规则：三棒直接读 skills/three-step/*，旧 8 生成物不变', () => {
  it('POSTGEN_STEP_RULES_BY_FLOW 两表并存；三棒三条 rulesRef 指向 three-step/0-initial|1-body|2-final', () => {
    expect(POSTGEN_STEP_RULES_BY_FLOW['legacy-8'].map((rule) => rule.stepName)).toEqual([
      '初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审'
    ])
    expect(POSTGEN_STEP_RULES_BY_FLOW['three-step'].map((rule) => ({ index: rule.index, stepName: rule.stepName }))).toEqual([
      { index: 0, stepName: '初判' },
      { index: 1, stepName: '正文' },
      { index: 2, stepName: '终审' }
    ])
    expect(POSTGEN_STEP_RULES_BY_FLOW['three-step'].map((rule) => rule.rulesRef)).toEqual([
      'capabilities/we-media/skills/three-step/0-initial.md',
      'capabilities/we-media/skills/three-step/1-body.md',
      'capabilities/we-media/skills/three-step/2-final.md'
    ])
    for (const rule of POSTGEN_STEP_RULES_BY_FLOW['three-step']) {
      expect(rule.coreRef).toBeUndefined()
    }
  })

  it('三棒规则只读对应单文件（不把同目录另外两棒拼进来），逐字节等于源文件归一结果', () => {
    const cases: Array<readonly [number, string]> = [
      [0, 'capabilities/we-media/skills/three-step/0-initial.md'],
      [1, 'capabilities/we-media/skills/three-step/1-body.md'],
      [2, 'capabilities/we-media/skills/three-step/2-final.md']
    ]
    for (const [stepIndex, sourceRef] of cases) {
      const expected = `${readFileSync(resolve(repoRoot, sourceRef), 'utf8').replace(/\r\n/gu, '\n').trim()}\n`
      const bundle = postgenRuleBundleOf({ flow: 'three-step', stepIndex })
      expect(bundle.ruleText).toBe(expected)
      expect(bundle.ruleFiles).toHaveLength(1)
      expect(bundle.rulesRef).toBe(sourceRef)
      expect(bundle.coreText).toBeUndefined()
    }
    const bodyRule = postgenRuleBundleOf({ flow: 'three-step', stepIndex: 1 }).ruleText
    expect(bodyRule).toContain('好帖子的唯一标准')
    expect(bodyRule).not.toContain('# 终审（三棒')
    expect(bodyRule).not.toContain('# 初判（三棒')
  })

  it('按步名取终审规则：三棒取 three-step/2-final.md，旧 8 仍取旧终审生成物', () => {
    const three = postgenRuleEmbedTextByNameOf('终审', 'three-step')
    expect(three).toContain('读者试读')
    expect(three).not.toContain('审稿的八条检查')
    const legacy = postgenRuleEmbedTextByNameOf('终审', 'legacy-8')
    expect(legacy).toContain('审稿的八条检查')
    expect(legacy).not.toContain('读者试读')
  })
})

describe('§9.60 flowOfRun / flowOfPayload 识别（同名初判不靠步名猜）', () => {
  const legacyWorkflow = { steps: ['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审'].map((name) => ({ deliverable: `${name}：x` })) }
  const threeWorkflow = { steps: ['初判', '正文', '终审'].map((name) => ({ deliverable: `${name}：x` })) }

  it('按工作流步骤表认：8 步含素材单 → legacy-8；恰 3 步 初判/正文/终审 → three-step', () => {
    expect(flowOfRun({ workflow: legacyWorkflow })).toBe('legacy-8')
    expect(flowOfRun({ workflow: threeWorkflow })).toBe('three-step')
  })

  it('没给工作流时按已交步骤结构认：旧 8 正文6/终审7 是 legacy；三棒正文1/终审2 是 three-step', () => {
    expect(flowOfRun({
      steps: [
        { name: '正文', index: 6 },
        { name: '终审', index: 7 }
      ]
    } as never)).toBe('legacy-8')
    expect(flowOfRun({
      steps: [
        { name: '初判', index: 0 },
        { name: '正文', index: 1 },
        { name: '终审', index: 2 }
      ]
    } as never)).toBe('three-step')
    expect(flowOfRun({ steps: [{ name: '初判', index: 0 }] } as never)).toBe('legacy-8')
  })

  it('flowOfPayload 按 schema：5 三棒、4/缺省 旧 8 棒', () => {
    expect(flowOfPayload({ schema: 5, steps: [] })).toBe('three-step')
    expect(flowOfPayload({ schema: 4, steps: [] })).toBe('legacy-8')
    expect(flowOfPayload(undefined)).toBe('legacy-8')
  })
})
