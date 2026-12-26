import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { goalOf } from './postGenerationGoal'
import {
  POSTGEN_EDITOR_CORE_REF,
  POSTGEN_STEP_RULES,
  POSTGEN_WRITER_CORE_REF,
  postgenRuleBundleOf,
  postgenRulesHintOf,
  postgenRulesReadLineOf,
  postgenToolUseLineOf
} from './postgenStepRules'
import { renderPostgenStepRules } from './postgenStepRulesSource'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')
const POSTGEN_ROOT = 'capabilities/we-media/skills/postgen'

const bytesOf = (text: string): number => Buffer.byteLength(text, 'utf8')

function filesUnder(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...filesUnder(path))
    else if (name.endsWith('.md')) out.push(path)
  }
  return out
}

function readGenerated(): Readonly<Record<string, string>> {
  const root = resolve(repoRoot, POSTGEN_ROOT)
  const out: Record<string, string> = {}
  for (const abs of filesUnder(root)) {
    out[relative(repoRoot, abs).split('\\').join('/')] = readFileSync(abs, 'utf8')
  }
  return out
}

function stepText(stepIndex: number): string {
  const rule = POSTGEN_STEP_RULES.find((entry) => entry.index === stepIndex)
  if (rule === undefined) throw new Error(`step ${stepIndex} missing`)
  const stepDir = rule.rulesRef.slice(0, rule.rulesRef.lastIndexOf('/'))
  return filesUnder(resolve(repoRoot, stepDir))
    .sort((left, right) => {
      const leftName = left.split('/').at(-1) ?? ''
      const rightName = right.split('/').at(-1) ?? ''
      if (leftName === 'SKILL.md') return -1
      if (rightName === 'SKILL.md') return 1
      return left.localeCompare(right)
    })
    .map((abs) => readFileSync(abs, 'utf8'))
    .join('\n')
}

const writerSteps = [2, 4, 5, 6, 7]
const allSteps = [0, 1, 2, 3, 4, 5, 6, 7, 8]

describe('§9.38.1 R1：按棒规则文件生成与确定性', () => {
  it('脚本重跑逐字节一致；磁盘产物与渲染结果完全相同、没有手改或多余文件', () => {
    const first = renderPostgenStepRules(repoRoot)
    const second = renderPostgenStepRules(repoRoot)
    expect(second).toEqual(first)
    const actual = readGenerated()
    expect(Object.keys(actual).sort()).toEqual(Object.keys(first).sort())
    for (const [path, content] of Object.entries(first)) {
      expect(actual[path], path).toBe(content)
    }
  })

  it('9 棒各有一份 SKILL.md 入口；常驻核心两份存在；映射索引与路径一一对应', () => {
    expect(POSTGEN_STEP_RULES.map((entry) => entry.index)).toEqual(allSteps)
    expect(POSTGEN_STEP_RULES.map((entry) => entry.stepName)).toEqual([
      '初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '标题', '终审'
    ])
    for (const rule of POSTGEN_STEP_RULES) {
      expect(existsSync(resolve(repoRoot, rule.rulesRef)), rule.rulesRef).toBe(true)
    }
    expect(existsSync(resolve(repoRoot, POSTGEN_WRITER_CORE_REF))).toBe(true)
    expect(existsSync(resolve(repoRoot, POSTGEN_EDITOR_CORE_REF))).toBe(true)
  })

  it('大小上限：写手每份 ≤20KB、终审每份 ≤25KB、常驻核心各 ≤8KB', () => {
    for (const abs of filesUnder(resolve(repoRoot, POSTGEN_ROOT))) {
      const path = relative(repoRoot, abs).split('\\').join('/')
      const size = bytesOf(readFileSync(abs, 'utf8'))
      if (path === POSTGEN_WRITER_CORE_REF || path === POSTGEN_EDITOR_CORE_REF) {
        expect(size, path).toBeLessThanOrEqual(8192)
      } else if (path.includes('/8-final-review/')) {
        expect(size, path).toBeLessThanOrEqual(25 * 1024)
      } else {
        expect(size, path).toBeLessThanOrEqual(20 * 1024)
      }
    }
  })

  it('常驻核心不是整本旧技能：不含整本 publish-write/playbook/review 的大段全文', () => {
    const writerCore = readFileSync(resolve(repoRoot, POSTGEN_WRITER_CORE_REF), 'utf8')
    const editorCore = readFileSync(resolve(repoRoot, POSTGEN_EDITOR_CORE_REF), 'utf8')
    for (const [path, core] of [[POSTGEN_WRITER_CORE_REF, writerCore], [POSTGEN_EDITOR_CORE_REF, editorCore]] as const) {
      expect(bytesOf(core), path).toBeLessThanOrEqual(8192)
      expect(core).not.toContain('第 1 章 动笔前')
      expect(core).not.toContain('第 2 章 怎么写')
      expect(core).not.toContain('审稿的八条检查')
      expect(core).not.toContain('5.10 每种情绪怎么写')
    }
    expect(writerCore).toContain('生成前先看：什么能写、什么不能写')
    expect(writerCore).toContain('三条铁律')
    expect(editorCore).toContain('只审对错')
  })

  it('规则产物不再让 bot 读文件或发群回声：无相对路径/read 指令/首行标记要求，全文随 seed 给出', () => {
    const all = Object.values(readGenerated()).join('\n')
    for (const old of [
      '整单只读一次', '整单各 read 一次', '整单常驻', '先 read', 'read 一次',
      '首行标记', '群内交付行', '再在群里发', '同一条消息里写', '交接另起一句', '没带首行标记',
      'capabilities/we-media/skills/postgen', 'capabilities/we-media/agents'
    ]) {
      expect(all, old).not.toContain(old)
    }
    for (const rule of POSTGEN_STEP_RULES) {
      const bundle = postgenRuleBundleOf(rule.index)
      expect(stepText(rule.index)).toContain(bundle.ruleText)
      if (bundle.coreText !== undefined) expect(bundle.coreText.length).toBeGreaterThan(0)
    }
  })
})

describe('§9.38.1 R1：规则覆盖锚点与 9 棒映射', () => {
  it('写手/审稿/初判关键必留条目在对应步骤规则中命中', () => {
    const anchors: ReadonlyArray<readonly [number, readonly string[]]> = [
      [0, ['你自己判，不套固定门槛', '未来预期', '评分表与「最合适」', '受众面 20', '同题三层', '初判之前，先算时效', '巳蛇初读结论']],
      [1, ['sourcePack', '素材单', '梳理素材', '铁律', '确认状态']],
      [2, ['观点评论', '3 个观点候选', '六段骨架', '说人话', 'R126']],
      [3, ['选哪一条', '先答钱', '只选不改', 'B3', '这条不出', 'B6']],
      [4, ['开工卡', '痛点', '痒点', '爽点', '传导链', '经济价值', 'R133', '写之前五问']],
      [5, ['逻辑大纲', '判断', '数据', '换算', '行动', '成本与门槛', '情绪落点', '第 0.5 步', 'R132']],
      [6, ['六段骨架', 'R84', 'R88', 'R106', 'R120', '合规括注', '回执', 'R114', '自拟观点', '别把话说满', 'R127', 'sourcePack', 'R119', '模板腔']],
      [7, ['标题', 'R84', '≤20 字', '候选1', '【标题】', '固定感叹', '最近已发']],
      [8, ['终审', '只审对错', '不审风格', '平台形态', 'argument-unsound', 'number-unsourced', '稿定稿 → 收成稿 → 上报', 'report_finished', '成稿', '审稿的八条检查', '素材以《梳理素材》那份为准']]
    ]
    for (const [index, list] of anchors) {
      const text = stepText(index)
      for (const anchor of list) expect(text, `step ${index} 缺 ${anchor}`).toContain(anchor)
    }
  })

  it('终审规则只带终审：不带旧初判/派活/时效重判段', () => {
    const finalReview = stepText(8)
    expect(finalReview).not.toContain('初判那一棒')
    expect(finalReview).not.toContain('派活的是你')
    expect(finalReview).not.toContain('初判之前，先算时效')
    expect(finalReview).not.toContain('开工卡与大纲由写手按规则自查，不设审核棒')
    expect(finalReview).not.toContain('5.10 每种情绪怎么写')
  })

  it('不删规则：源技能必留锚点全部仍在源文件，并在生成物中至少命中一次', () => {
    const sources = [
      'capabilities/we-media/skills/publish-write/SKILL.md',
      'capabilities/we-media/skills/publish-playbook/SKILL.md',
      'capabilities/we-media/skills/publish-review/SKILL.md',
      'capabilities/we-media/skills/publish-candidate-gate/SKILL.md',
      'capabilities/we-media/skills/publish-material/SKILL.md',
      'capabilities/we-media/skills/publish-angle/SKILL.md',
      'capabilities/shared-skills/plain-speech/SKILL.md'
    ]
    const sourceText = sources.map((path) => readFileSync(resolve(repoRoot, path), 'utf8')).join('\n')
    const generated = Object.values(readGenerated()).join('\n')
    const corpus = [
      '生成前先看：什么能写、什么不能写', '三条铁律', 'R84 标题＝谁 + 做了什么 + 代价/冲突', 'R88 结尾自然收住',
      'R106', 'R110', 'R112', 'R113', 'R114', 'R119', 'R120', 'R121', 'R125', 'R126', 'R127', 'R132', 'R133',
      '六段骨架', '合规括注', '重交正文', '自拟观点与反共识', '与审稿的接口',
      '5.5 结尾怎么写', '5.6 标题怎么写', '5.7 正面范例', '5.8 痛点击穿', '5.9 验收', '5.10 每种情绪怎么写',
      '10. 终审对错码与写手自查', '审稿的八条检查', '只审对错', '平台形态', 'argument-unsound', 'number-unsourced',
      'internals-leaked', '稿定稿 → 收成稿 → 上报', 'report_finished',
      '评分表与「最合适」', '受众面 20', '爆点强度 20', '钱包相关 20', '时效与势能 25', '来源硬度 10', '可写度 5', '同题三层',
      'sourcePack', '梳理素材', '素材单',
      '八条基本要求', 'AI 味长什么样', '改稿腔与对仗句', '观点评论要避免的雷'
    ]
    for (const anchor of corpus) {
      expect(sourceText, `源技能缺锚点 ${anchor}`).toContain(anchor)
      expect(generated, `生成物缺锚点 ${anchor}`).toContain(anchor)
    }
  })
})

describe('§9.38.1 R1：开场/各棒提示词注入规则路径、并行与去重口径', () => {
  it('每棒规则提示写明规则/核心随交接全文给出、无 read 路径指令，禁整本 skill', () => {
    for (const rule of POSTGEN_STEP_RULES) {
      const hint = postgenRulesHintOf(rule.index)
      expect(hint, rule.stepName).toContain('已随本条开场/交接消息给出，直接执行')
      if (rule.coreRef === undefined) {
        expect(hint, rule.stepName).not.toContain('常驻核心全文')
      } else {
        expect(hint, rule.stepName).toContain('本棒规则与常驻核心全文')
      }
      expect(hint, rule.stepName).toContain('不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文')
      expect(hint, rule.stepName).not.toContain('先 read')
      expect(hint, rule.stepName).not.toContain('capabilities/we-media/skills')
    }
  })

  it('开场词与工具提示含并行只读、不重读、一次 submit_delivery、≤3–4 轮与不通过 delegate_work 追问取数', () => {
    const readLine = postgenRulesReadLineOf()
    expect(readLine).toContain('不要 read 规则/核心文件')
    expect(readLine).not.toContain('先 read')
    expect(readLine).not.toContain('capabilities/we-media/skills/postgen')
    expect(readLine).toContain('不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文')
    const toolLine = postgenToolUseLineOf()
    for (const needle of ['并行', '不再调工具重取', 'submit_delivery', '≤3–4 轮', '≤60 次', 'delegate_work']) {
      expect(toolLine, needle).toContain(needle)
    }
    const goal = goalOf(
      {
        itemId: 'item-1', title: '标题', body: '正文', publishedAt: '2026-12-15T00:00:00.000Z', url: 'https://example.com/a'
      },
      { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' },
      { state: 'unavailable', source: 'get_news_material', itemId: '', message: '读不到', text: '' },
      undefined,
      '2026-12-15T00:00:00.000Z'
    )
    expect(goal).toContain(readLine)
    expect(goal).toContain(toolLine)
    const initial = postgenRuleBundleOf(0)
    expect(goal).toContain(initial.ruleText)
    expect(goal).toContain(initial.coreText!)
    expect(goal).not.toContain('capabilities/we-media/skills/postgen')
  })
})
