import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import type { PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { POSTGEN_STEP_RULES, postgenRuleBundleOf } from './postgenStepRules'
import {
  postgenWakeNextStepHookOf,
  postStepHandoffOf,
  postStepWakeOf,
  type PostStepHandoffContext
} from './postStepHandoff'
import { goalOf } from './postGenerationGoal'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')

const MATERIAL_BODY = `素材原文完整句子：2026-12-13 算力创高，成本线上移。\n${'素'.repeat(9000)}`
const SOURCE_LONG = `sourcePack 原文完整不截断：\n${'源'.repeat(9000)}`
const BODY_TEXT = `今早 9 点前再不看一眼仓位，做空这三只美股 ETF 永续的人，可能连怎么爆的都不知道。\n${'稿'.repeat(240)}`
const TITLE = '算力新高不是利好，是成本线在抬'
const READER = '读者原话：别写太猛，按事实写。'
const JUDGEMENT_TEXT = `申猴判读完整原文：\n${'判'.repeat(600)}`
const RECENT = [{
  title: '旧标题', firstSentence: '旧首句。', lastSentence: '旧末句。', emojis: ['😅'], excerpt: '旧摘录'
}] as const
const SEEDS: readonly PostGenerationSeedCandidate[] = [{
  candidateId: 'cand-1', role: 'primary', pool: 'material', title: 'BTC 算力创新高',
  text: '候选原文完整：素材原文', url: 'https://example.com/news-1',
  userRequest: '候选里的用户口头要求原话',
  gateConclusion: {
    canWrite: 'writable', validityKind: 'none', reason: '可写',
    scoreTotal: 88, scoreDims: { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 },
    decidedAt: 1
  }
} as unknown as PostGenerationSeedCandidate]

const STEP_NAMES = ['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '标题', '终审'] as const
const STEP_TEXTS: readonly string[] = [
  '初判：能。判断是成本抬升压价，钱上是先别加仓。',
  '素材单：\n事实句：算力创高\n原文引句：「算力 1,050 EH/s」\n读数明细：成本 48,000 美元\n来源与链接：https://example.com/news-1\n发布时间：2026-12-13T01:00:00.000Z\n传导：算力→成本→价格\n失效条件：算力跌破 800 EH/s',
  '三候选：\n1 算力成本抬升｜理由：单位成本曲线在抬\n2 价格还没反映｜理由：合约持仓背离\n3 算力外溢｜理由：同业扩产',
  '选观点：选第 2 条，理由是价格与成本背离最直接。',
  '开工卡：素材：BTC 算力创新高\n问题：对持币的人意味着什么\n受众与标的：BTC 持有者\n传导：算力 → 成本 → 价格\n关键读数：算力 1,050 EH/s\n论证：成本抬升压制抛压\n简报：一页纸\n钱怎么办：窗口 1 月；触发 48,000 跌破；不满足就不动\n身份：持仓读者\n心情：观望\n体裁：观点评论\n痛点：怕成本线一到就被迫减仓\n痒点：别人提前动手\n爽点：一句话知道该不该加仓',
  '逻辑大纲：\n判断：还不到卖的时候\n数据：算力 1,050 EH/s，成本 48,000 美元\n换算：每枚浮亏约 3,000 美元\n行动：窗口 1 月；触发 48,000 跌破；不满足就不动\n成本与门槛：费率 0.3%\n情绪落点：成本线就在脚下',
  `【正文】\n${BODY_TEXT}`,
  `【标题】${TITLE}\n候选1（惊）：完了，算力新高是成本线在抬\n候选2（悟）：算力新高，其实是矿工在替算力买单\n候选3（痛）：算力新高，白白多掏了多少电费\n选定：候选1`,
  '【终审】\n结论：过\n理由：事实、数字、来源、逻辑、身份、合规、六段齐；标题成品且与正文一致'
]

const stepFields: Readonly<Record<number, Readonly<Record<string, unknown>>>> = {
  0: { verdict: '能', reason: '可写', form: 'opinion-comment' },
  1: {
    materialSheet: {
      '事实句': '算力创高', '原文引句': '「算力 1,050 EH/s」', '读数明细': '成本 48,000 美元',
      '来源与链接': 'https://example.com/news-1', '发布时间': '2026-12-13T01:00:00.000Z',
      '传导': '算力→成本→价格', '失效条件': '算力跌破 800 EH/s'
    },
    sourcePack: {
      version: 1,
      items: [
        {
          ref: 'news:n1', kind: 'article', title: '原文标题', url: 'https://example.com/src',
          publishedAt: '2026-12-13T01:00:00.000Z', fetchedAt: '2026-12-13T02:00:00.000Z',
          expiresAt: '2027-01-01T00:00:00.000Z', status: 'ok', reason: null,
          content: SOURCE_LONG, data: { price: 12345, asOf: '2026-12-13T01:00:00.000Z' }
        },
        {
          ref: 'news:n2', kind: 'reading', title: '读不到的读数', url: null,
          publishedAt: null, fetchedAt: null, expiresAt: null,
          status: 'failed', reason: 'timeout', content: null, data: null
        }
      ]
    }
  },
  3: { pickedIndex: '2', pickedReason: '价格与成本背离最直接' },
  6: {
    正文: BODY_TEXT,
    回执: {
      爆点: '爆点原句：9 点前再看一眼', 判断: '判断原句：先别加仓', 依据: '依据原句：算力 1,050',
      反证: '反证原句：同业扩产', 失效条件: '失效条件原句：算力跌破 800', 身份: '身份原句：做空的人'
    }
  },
  7: { title: TITLE },
  8: { verdict: '过', reason: '只审对错全过', round: 1, title: TITLE }
}

function stepOf(index: number): Readonly<{ index: number; name: string; actor: string; data: string; at: string; ms: number; fields: Readonly<Record<string, unknown>> }> {
  return {
    index, name: STEP_NAMES[index]!, actor: index % 2 === 0 ? '巳蛇 · 新闻编辑部' : '墨鳞 · 观点评论',
    data: STEP_TEXTS[index]!, at: '2026-12-13T02:00:00.000Z', ms: 1000, fields: stepFields[index] ?? {}
  }
}

function runBefore(nextStep: number, overrides?: Readonly<{ withoutSourcePack?: boolean }>): GroupTaskRun {
  const steps = []
  for (let index = 0; index < nextStep; index += 1) {
    const base = stepOf(index)
    if (index === 1 && overrides?.withoutSourcePack === true) {
      steps.push({ ...base, fields: { ...base.fields, sourcePack: null } })
    } else {
      steps.push(base)
    }
  }
  return {
    workKey: 'postgen:test@2026-12-25T00:00:00.000Z',
    workflow: {} as GroupTaskRun['workflow'],
    roomId: 'room-1', roomName: '测试群', steps, ok: false, detail: '进行中', seconds: 1,
    nudges: 0, redos: 0, cursor: nextStep, stuckAt: null
  } as GroupTaskRun
}

const context = (overrides?: Partial<PostStepHandoffContext>): PostStepHandoffContext => ({
  material: {
    itemId: 'news-1', title: 'BTC 算力创新高', body: MATERIAL_BODY,
    url: 'https://example.com/news-1', publishedAt: '2026-12-13T01:00:00.000Z'
  },
  judgement: {
    state: 'available', source: 'get_news_material', itemId: 'news-1', text: JUDGEMENT_TEXT,
    message: '申猴判读可用'
  },
  originPool: 'material',
  readerMessage: READER,
  seedCandidates: SEEDS,
  recentPosts: RECENT,
  nowMs: Date.parse('2026-12-13T02:00:00.000Z'),
  ...overrides
})

const handoffAt = (stepIndex: number, overrides?: Readonly<{ withoutSourcePack?: boolean }>) =>
  postStepHandoffOf({ stepIndex, run: runBefore(stepIndex, overrides), context: context() })

describe('§9.38.2 R2 we-media 按棒结构化交接（9 步白名单）', () => {
  it('1→8 每一棒的 seed 含本棒规则全文与常驻核心全文（逐字节）、无 read 路径指令、说明 ≤8KB；第 8 棒后不调', () => {
    for (let stepIndex = 1; stepIndex <= 8; stepIndex += 1) {
      const handoff = handoffAt(stepIndex)
      const rule = POSTGEN_STEP_RULES.find((entry) => entry.index === stepIndex)!
      const bundle = postgenRuleBundleOf(stepIndex)
      expect(handoff.rulesRef, String(stepIndex)).toBe(rule.rulesRef)
      expect(handoff.ruleText, String(stepIndex)).toBe(bundle.ruleText)
      expect(handoff.text, String(stepIndex)).toContain(bundle.ruleText)
      for (const file of bundle.ruleFiles) {
        expect(handoff.text, `${stepIndex}:${file.ref}`).toContain(file.text)
      }
      expect(handoff.coreRef, String(stepIndex)).toBe(rule.coreRef)
      expect(handoff.coreText, String(stepIndex)).toBe(bundle.coreText)
      if (bundle.coreText !== undefined) expect(handoff.text, String(stepIndex)).toContain(bundle.coreText)
      expect(handoff.explanationBytes, String(stepIndex)).toBeLessThanOrEqual(8192)
      expect(handoff.textBytes, String(stepIndex)).toBe(Buffer.byteLength(handoff.text, 'utf8'))
      expect(handoff.textBytes, String(stepIndex)).toBeLessThanOrEqual(1024 * 1024)
      expect(handoff.explanation, String(stepIndex)).not.toContain('素材原文完整句子')
      expect(handoff.explanation, String(stepIndex)).not.toContain('sourcePack 原文完整不截断')
      expect(handoff.explanation, String(stepIndex)).not.toContain('capabilities/we-media/skills')
      expect(handoff.explanation, String(stepIndex)).not.toContain('先 read')
      expect(handoff.text, String(stepIndex)).not.toContain('整单只读一次')
      if (rule.coreRef === undefined) {
        expect(handoff.text, String(stepIndex)).not.toContain('常驻核心全文')
      } else {
        expect(handoff.text, String(stepIndex)).toContain('【本角色常驻核心全文（随本条给出，直接执行）】')
      }
      expect(handoff.text, String(stepIndex)).toContain('不要 read 规则/核心文件')
      expect(handoff.text, String(stepIndex)).not.toContain('capabilities/we-media/skills/postgen')
    }
    expect(postStepWakeOf({ stepIndex: 9, run: runBefore(1), context: context() })).toBeUndefined()
    expect(postStepWakeOf({ stepIndex: -1, run: runBefore(1), context: context() })).toBeUndefined()
    const wake = postStepWakeOf({ stepIndex: 6, run: runBefore(6), context: context() })
    expect(wake).toBeDefined()
    expect(Object.keys(wake!).sort()).toEqual(['text'])
    expect(wake!.text).toContain('【本棒规则全文（正文，随本条给出，直接执行）】')
    expect(wake!.text).not.toContain('capabilities/we-media/skills')
  })

  it('0 初判 → 1 素材单：带初判结论、素材原文/链接/时间、读者原话、申猴判读与 gate 结论', () => {
    const handoff = handoffAt(1)
    for (const needle of [
      STEP_TEXTS[0]!, 'BTC 算力创新高', MATERIAL_BODY, 'https://example.com/news-1',
      '2026-12-13T01:00:00.000Z', READER, JUDGEMENT_TEXT, '巳蛇初读结论', '总分 88',
      '候选里的用户口头要求原话', '【本棒规则全文（素材单，随本条给出，直接执行）】'
    ]) {
      expect(handoff.text, needle).toContain(needle)
    }
  })

  it('1 素材单 → 2 三候选：带初判、素材单/sourcePack（ok 原文与读数全文、失败项只给 ref/status/reason）', () => {
    const handoff = handoffAt(2)
    for (const needle of [
      STEP_TEXTS[0]!, STEP_TEXTS[1]!, SOURCE_LONG, '"price":12345', 'news:n1',
      'news:n2', 'failed', 'timeout', '【本棒规则全文（三候选，随本条给出，直接执行）】'
    ]) {
      expect(handoff.text, needle).toContain(needle)
    }
    expect(handoff.text).not.toContain('读不到的读数原文不存在')
  })

  it('2 三候选 → 3 选观点：带三候选全文、素材必要项与读者/初判', () => {
    const handoff = handoffAt(3)
    for (const needle of [STEP_TEXTS[2]!, '素材原文完整句子', READER, STEP_TEXTS[0]!]) {
      expect(handoff.text, needle).toContain(needle)
    }
  })

  it('3 选观点 → 4 开工卡：带选中观点/角度、素材单、初判结论与规则', () => {
    const handoff = handoffAt(4)
    for (const needle of [STEP_TEXTS[3]!, STEP_TEXTS[1]!, STEP_TEXTS[0]!, '【本棒规则全文（开工卡，随本条给出，直接执行）】']) {
      expect(handoff.text, needle).toContain(needle)
    }
  })

  it('4 开工卡 → 5 逻辑大纲：带开工卡与选观点；不带整群历史与工具原始返回', () => {
    const handoff = handoffAt(5)
    expect(handoff.text).toContain(STEP_TEXTS[4]!)
    expect(handoff.text).toContain(STEP_TEXTS[3]!)
    expect(handoff.text).not.toContain('三候选：')
  })

  it('5 逻辑大纲 → 6 正文：带开工卡、大纲、选观点、素材单/必留原文、最近已发块、回执格式与规则', () => {
    const handoff = handoffAt(6)
    for (const needle of [
      STEP_TEXTS[4]!, STEP_TEXTS[5]!, STEP_TEXTS[3]!, STEP_TEXTS[1]!, MATERIAL_BODY,
      READER, SOURCE_LONG, '【最近已发', '旧标题', '回执', 'fields.回执', '爆点', '身份',
      '【本棒规则全文（正文，随本条给出，直接执行）】'
    ]) {
      expect(handoff.text, needle).toContain(needle)
    }
  })

  it('6 正文 → 7 标题：带正文全文、开工卡（可选）、最近已发块；不带三候选/大纲/素材单', () => {
    const handoff = handoffAt(7)
    expect(handoff.text).toContain(BODY_TEXT)
    expect(handoff.text).toContain(STEP_TEXTS[4]!)
    expect(handoff.text).toContain('【最近已发')
    expect(handoff.text).not.toContain('三候选：')
    expect(handoff.text).not.toContain('逻辑大纲：')
    expect(handoff.text).toContain('【本棒规则全文（标题，随本条给出，直接执行）】')
  })

  it('7 标题 → 8 终审：带正文全文、标题、素材单/必留原文、必要回执与终审规则；不重发已判步原文', () => {
    const handoff = handoffAt(8)
    for (const needle of [
      BODY_TEXT, TITLE, STEP_TEXTS[1]!, STEP_TEXTS[0]!, MATERIAL_BODY, SOURCE_LONG,
      '爆点原句：9 点前再看一眼', '失效条件原句：算力跌破 800', '身份原句：做空的人',
      '【本棒规则全文（终审，随本条给出，直接执行）】'
    ]) {
      expect(handoff.text, needle).toContain(needle)
    }
    expect(handoff.text).not.toContain('三候选：')
    expect(handoff.text).not.toContain('开工卡：')
    expect(handoff.text).not.toContain('逻辑大纲：')
    expect(handoff.text).not.toContain('选观点：')
  })

  it('缺项如实 null、不编；旧单没有 sourcePack 时走旧回退提示', () => {
    const missing = postStepHandoffOf({
      stepIndex: 1,
      run: runBefore(1),
      context: context({
        judgement: { state: 'unavailable', source: 'get_news_material', itemId: '', message: '读不到判读', text: '' },
        readerMessage: undefined,
        seedCandidates: undefined
      })
    })
    expect(missing.text).toContain('读不到判读')
    expect(missing.text).toContain('null')
    expect(missing.text).not.toContain('候选里的用户口头要求原话')
    const old = handoffAt(6, { withoutSourcePack: true })
    expect(old.text).toContain('sourcePack')
    expect(old.text).toContain('null')
    expect(old.text).toContain('素材单')
    expect(old.text).toContain('【本棒规则全文（正文，随本条给出，直接执行）】')
  })

  it('同执行者连续棒（正文→标题→终审）也各自构建；hook 形状只返回 { text }', () => {
    const hook = postgenWakeNextStepHookOf(context())
    const a = hook({ stepIndex: 6, run: runBefore(6) })
    const b = hook({ stepIndex: 7, run: runBefore(7) })
    const c = hook({ stepIndex: 8, run: runBefore(8) })
    expect(a).toBeDefined(); expect(b).toBeDefined(); expect(c).toBeDefined()
    for (const wake of [a!, b!, c!]) expect(Object.keys(wake).sort()).toEqual(['text'])
    expect(a!.text).not.toBe(b!.text)
    expect(b!.text).not.toBe(c!.text)
    // 重做目标步也走同一纯函数（run 里该步及之后被清空；0–5 已判步骤仍在）
    const redo = postStepHandoffOf({ stepIndex: 6, run: runBefore(6), context: context() })
    expect(redo.text).toContain(STEP_TEXTS[4]!)
    expect(redo.rulesRef).toContain('/6-body/SKILL.md')
  })
})

describe('§9.38.2/R3 we-media 文案：交完停、平台叫醒、删旧派活与小道童拉人', () => {
  const goal = goalOf(
    {
      itemId: 'news-1', title: 'BTC 算力创新高', body: '正文。', publishedAt: '2026-12-13T01:00:00.000Z',
      url: 'https://example.com/news-1'
    },
    { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' },
    { state: 'unavailable', source: 'get_news_material', itemId: '', message: '读不到', text: '' }
  )

  it('开场词删掉 delegate_work 派下一棒和小道童拉人，改为平台叫醒与平台已拉齐', () => {
    for (const old of [
      '用 delegate_work 通知', '把 苍鳞 · 素材 与 墨鳞 · 观点评论 拉进本群',
      '派活只由本链的发起者做', '发起者收到回执后再派下一棒',
      '请 <下一位完整名>', '请 <下一棒的完整名>', '用 delegate_work 填下一位'
    ]) {
      expect(goal, old).not.toContain(old)
    }
    expect(goal).toContain('交完停，下一棒由平台叫醒')
    expect(goal).toContain('不要用 `delegate_work` 派下一棒')
    expect(goal).toContain('平台按步骤表')
    expect(goal).toContain('已由平台拉齐')
    expect(goal).toContain('小道童')
    expect(goal).toContain('不参与本单 9 棒')
  })

  it('9 棒交付要求提示写明规则/核心随交接全文给出、无 read 路径指令，也不靠旧 @ / delegate_work', async () => {
    const hint = (await import('./postgenStepRules')).postgenRulesHintOf
    for (let index = 0; index <= 8; index += 1) {
      const text = hint(index)
      expect(text, String(index)).toContain('交完停，下一棒由平台叫醒')
      expect(text, String(index)).toContain('已随本条开场/交接消息给出')
      if (POSTGEN_STEP_RULES.find((entry) => entry.index === index)?.coreRef === undefined) {
        expect(text, String(index)).not.toContain('常驻核心全文')
      } else {
        expect(text, String(index)).toContain('本棒规则与常驻核心全文')
      }
      expect(text, String(index)).not.toContain('整单只读一次')
      expect(text, String(index)).not.toContain('先 read')
      expect(text, String(index)).not.toContain('capabilities/we-media/skills')
    }
    // 生成的 postgen 规则不得残留旧的下一棒派活文案
    for (const rule of POSTGEN_STEP_RULES) {
      for (const file of rule.rulesRef.includes('/') ? [rule.rulesRef] : []) {
        const text = readFileSync(resolve(repoRoot, file), 'utf8')
        for (const old of [
          '交完就交棒', '调 `delegate_work` 填下一棒', '用 `delegate_work` 把下一棒',
          '@同一个完整名', '请 <下一棒的完整名>', '首行标记', '群内交付行', '先 read', 'read 一次'
        ]) {
          expect(text, `${file} 残留 ${old}`).not.toContain(old)
        }
      }
    }
  })

  it('开场词含第 0 棒规则全文与编辑核心全文，无仓库相对路径/read 指令', () => {
    const initial = postgenRuleBundleOf(0)
    expect(goal).toContain(initial.ruleText)
    expect(goal).toContain(initial.coreText!)
    expect(goal).toContain('不要 read 规则/核心文件')
    expect(goal).not.toContain('整单各 read 一次')
    expect(goal).not.toContain('整单只读一次')
    expect(goal).not.toContain('capabilities/we-media/skills/postgen')
    expect(goal).not.toContain('先 read 一次')
  })
})
