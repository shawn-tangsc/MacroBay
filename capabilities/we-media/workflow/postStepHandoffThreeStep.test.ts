import { describe, expect, it } from 'vitest'

import type { PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { briefHandoffTextOf, normalizeBrief } from '../contracts/postGenerationBrief'
import { normalizeSourcePack } from '../contracts/postSourcePack'
import { postStepHandoffOf, postStepWakeOf, type PostStepHandoffContext } from './postStepHandoff'
import { threeStepGoalOf } from './postGenerationThreeStep'

const BRIEF = {
  thesis: '拿着 stETH 的人不用动',
  evidence: ['估算约 3.27 亿美元，截至 10:00', '单所报价，截至 10:00'],
  reader: '同资产持有人，怕被赎回折价',
  numbers: { allow: ['3.27 亿美元'], forbid: ['不要拿两个数做换算'] }
}
const PACK = {
  version: 1,
  items: [{
    ref: 'news:n1', kind: 'article', title: '原文标题', url: 'https://example.com/a',
    publishedAt: '2026-12-27T01:00:00.000Z', fetchedAt: '2026-12-27T02:00:00.000Z', expiresAt: null,
    status: 'ok', reason: null, content: 'sourcePack 原文全文不截断：stETH 赎回排队', data: { value: 3.27 }
  }]
}
const TITLE = '拿着 stETH 的人先别动'
const BODY_TEXT = `第一段事实：stETH 赎回排队。\n${'稿'.repeat(240)}`
const SEEDS: readonly PostGenerationSeedCandidate[] = [{
  candidateId: 'cand-1', role: 'primary', pool: 'material', title: 'Lido 消息',
  text: '候选原文', gateConclusion: { canWrite: 'writable', validityKind: 'none', reason: '可写', decidedAt: 1 }
} as unknown as PostGenerationSeedCandidate]

const stepOf = (
  index: number,
  name: string,
  data: string,
  fields: Readonly<Record<string, unknown>>
) => ({
  index,
  name,
  actor: name === '正文' ? '墨鳞 · 观点评论' : '巳蛇 · 新闻编辑部',
  data,
  at: `2026-12-27T02:0${String(index)}:00.000Z`,
  ms: 1,
  fields
})

function runBefore(stepCount: number): GroupTaskRun {
  const all = [
    stepOf(0, '初判', '初判：已过初读结论，交 brief 与 sourcePack', { brief: BRIEF, sourcePack: PACK }),
    stepOf(1, '正文', `【标题】${TITLE}\n\n${BODY_TEXT}`, {
      正文: BODY_TEXT,
      title: TITLE,
      回执: { 爆点: '赎回排队', 判断: '先别动', 依据: '3.27 亿', 反证: '赎回清零', 失效条件: '排完', 身份: '持有人' }
    }),
    stepOf(2, '终审', '结论：过\n理由：对错齐', { verdict: '过', reason: '对错齐', round: 1, title: null })
  ]
  return {
    workKey: 'postgen:三棒@2026-12-27T02:00:00.000Z',
    workflow: {
      workKeyPrefix: 'postgen', name: 'x', members: [], goal: '',
      steps: ['初判', '正文', '终审'].map((name) => ({ deliverable: `${name}：x` }))
    },
    roomId: 'room-1', roomName: '测试群', steps: all.slice(0, stepCount), ok: false, detail: '进行中',
    seconds: 5, nudges: 0, redos: 0, cursor: stepCount, stuckAt: null
  } as unknown as GroupTaskRun
}

const context = (overrides?: Partial<PostStepHandoffContext>): PostStepHandoffContext => ({
  material: {
    itemId: 'news-1', title: 'Lido Assists Launchnodes', body: '素材原文逐字：stETH 赎回排队。',
    url: 'https://example.com/news-1', publishedAt: '2026-12-27T01:00:00.000Z'
  },
  judgement: {
    state: 'available', source: 'get_news_material', itemId: 'news-1',
    text: '申猴判读原文：可写，有传导。', message: '申猴判读可用'
  },
  originPool: 'material',
  readerMessage: '读者原话：讲清楚要不要动。',
  seedCandidates: SEEDS,
  nowMs: Date.parse('2026-12-27T02:00:00.000Z'),
  flow: 'three-step',
  ...overrides
})

describe('§9.60.2 三棒交接：正文含 brief+sourcePack，终审含 brief+sourcePack+body/title', () => {
  it('第 2 棒（正文，index 1）：规则取 three-step/1-body，brief 四样与 sourcePack 原文都在，说明 ≤8KB', () => {
    const handoff = postStepHandoffOf({ stepIndex: 1, run: runBefore(1), context: context() })
    expect(handoff.rulesRef).toBe('capabilities/we-media/skills/three-step/1-body.md')
    expect(handoff.stepName).toBe('正文')
    expect(handoff.coreText).toBeUndefined()
    expect(handoff.text).toContain(briefHandoffTextOf(normalizeBrief(BRIEF)))
    expect(handoff.text).toContain('sourcePack 原文全文不截断：stETH 赎回排队')
    expect(handoff.text).toContain('ref=news:n1')
    expect(handoff.text).toContain('素材原文逐字：stETH 赎回排队。')
    expect(handoff.text).toContain('本棒同次交成品正文与成品标题')
    expect(handoff.text).not.toContain('# 终审（三棒')
    expect(handoff.explanationBytes).toBeLessThanOrEqual(8192)
    expect(handoff.explanation).not.toContain('sourcePack 原文全文不截断')
  })

  it('第 3 棒（终审，index 2）：正文全文、标题、brief、sourcePack、回执与 2-final 规则都在', () => {
    const handoff = postStepHandoffOf({ stepIndex: 2, run: runBefore(2), context: context() })
    expect(handoff.rulesRef).toBe('capabilities/we-media/skills/three-step/2-final.md')
    expect(handoff.stepName).toBe('终审')
    expect(handoff.text).toContain(BODY_TEXT)
    expect(handoff.text).toContain(TITLE)
    expect(handoff.text).toContain('观点一句：拿着 stETH 的人不用动')
    expect(handoff.text).toContain('sourcePack 原文全文不截断：stETH 赎回排队')
    expect(handoff.text).toContain('回执六项')
    expect(handoff.text).toContain('读者试读')
  })

  it('第 1 棒（初判，index 0）：规则取 0-initial；普通素材不带 sourcePack 段；试跑/内部分析才带冻结输入', () => {
    const plain = postStepHandoffOf({
      stepIndex: 0, run: runBefore(0), context: context({ seedCandidates: [{ ...SEEDS[0]!, gateConclusion: undefined } as PostGenerationSeedCandidate] })
    })
    expect(plain.rulesRef).toBe('capabilities/we-media/skills/three-step/0-initial.md')
    expect(plain.stepName).toBe('初判')
    expect(plain.sections.map((section) => section.key)).not.toContain('sourcePack')
    expect(plain.text).toContain('本棒交 `fields.brief`')

    const trial = postStepHandoffOf({
      stepIndex: 0, run: runBefore(0), context: context({ trialSourcePack: normalizeSourcePack(PACK)! })
    })
    expect(trial.sections.map((section) => section.key)).toContain('sourcePack')
    expect(trial.text).toContain('sourcePack 原文全文不截断：stETH 赎回排队')

    const internalSeed = [{
      candidateId: 'cand-2', role: 'primary', pool: 'view', text: '辰龙观点', sourceKind: 'analysis', sourceRef: 'analysis:r1',
      sourceLabel: '辰龙（宏观研究所）', gateConclusion: { canWrite: 'writable', validityKind: 'none' }
    } as unknown as PostGenerationSeedCandidate]
    const internal = postStepHandoffOf({
      stepIndex: 0,
      run: runBefore(0),
      context: context({
        seedCandidates: internalSeed,
        frozenAnalysisEvidence: [{
          sourceRef: 'analysis:r1', status: 'ok', content: '冻结证据原文', data: null,
          reason: null, title: null, url: null, publishedAt: null, fetchedAt: null, expiresAt: null
        } as never]
      })
    })
    expect(internal.sections.map((section) => section.key)).toContain('frozenEvidence')
    expect(internal.text).toContain('冻结证据原文')
    expect(internal.text).toContain('初判棒（巳蛇）')

    const frozen = {
      text: '【初判】能写：旧单结论原文', at: '2026-12-26T10:50:59.691Z', revision: 18, seq: 19346,
      verdict: '能写', reason: null, plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false }
    }
    const seeded = postStepHandoffOf({
      stepIndex: 0,
      run: runBefore(0),
      context: context({
        seedCandidates: [{ ...SEEDS[0]!, gateConclusion: undefined } as PostGenerationSeedCandidate],
        frozenInitialConclusion: frozen
      })
    })
    expect(seeded.sections.map((section) => section.key)).toContain('frozenInitial')
    const frozenSection = seeded.sections.find((section) => section.key === 'frozenInitial')!
    expect(frozenSection.text).toContain(frozen.text)
    expect(frozenSection.text).toContain('opinion-comment')
    expect(seeded.text).toContain('旧单初判结论')
    expect(seeded.sections.find((section) => section.key === 'gate')?.text).not.toContain('本棒按规则做唯一一次完整初判')
  })

  it('正文/终审交接优先用试跑冻结的 trialSourcePack（不重取、不被模型改写）', () => {
    const frozen = normalizeSourcePack({
      version: 1,
      items: [{ ref: 'frozen:n1', kind: 'article', status: 'ok', content: '试跑冻结包内容' }]
    })!
    const handoff = postStepHandoffOf({ stepIndex: 1, run: runBefore(1), context: context({ trialSourcePack: frozen }) })
    expect(handoff.text).toContain('试跑冻结包内容')
    expect(handoff.text).not.toContain('sourcePack 原文全文不截断')
  })

  it('三棒只有 0/1/2 三棒：第 4 棒唤醒返回 undefined；三棒开场含 brief/sourcePack 交付口径', () => {
    expect(postStepWakeOf({ stepIndex: 3, run: runBefore(2), context: context(), flow: 'three-step' })).toBeUndefined()
    const wake = postStepWakeOf({ stepIndex: 2, run: runBefore(2), context: context(), flow: 'three-step' })
    expect(wake?.text).toContain('读者试读')
    const goal = threeStepGoalOf({
      material: context().material,
      names: { snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' },
      judgement: context().judgement,
      seedCandidates: SEEDS,
      originPool: 'material',
      nowIso: '2026-12-27T02:00:00.000Z'
    })
    expect(goal).toContain('fields.brief')
    expect(goal).toContain('fields.sourcePack')
    expect(goal).toContain('初判 → 正文 → 终审')
    expect(goal).toContain('# 初判（三棒')
    expect(goal).not.toContain('苍鳞 · 素材')
    expect(goal).toContain('没有素材单/三候选/选观点/开工卡/逻辑大纲/独立标题棒')
    expect(goal).not.toContain('postgen/1-material')
  })
})
