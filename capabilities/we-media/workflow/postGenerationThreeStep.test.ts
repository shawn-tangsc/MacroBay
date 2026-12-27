import { beforeEach, describe, expect, it } from 'vitest'

import { forgetReportedFinishesForTest } from '@platform/ai/agent/capabilities/postGeneration'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { normalizeSourcePack } from '../contracts/postSourcePack'
import { fallbackFailureFieldsOf, postFailureFieldsOf } from './postGenerationFailFields'
import { POSTGEN_STEP_NAMES_THREE_STEP, giveUpReasonOf, stageOf } from './postGenerationDeadline'
import { finalReviewRedoCountOf, finalReviewRedoPendingOf, finalReviewRedoTargetOf } from './postGenerationReview'
import { briefReadyOf, threeStepLedgerOf } from './postGenerationThreeStep'

const BRIEF = {
  thesis: '拿着 stETH 的人不用动',
  evidence: ['估算约 3.27 亿美元'],
  reader: '同资产持有人',
  numbers: { allow: ['3.27 亿美元'], forbid: ['不要换算'] }
}
const PACK = {
  version: 1,
  items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '原文全文' }]
}
const TITLE = '拿着 stETH 的人先别动'
const BODY = `第一段事实。\n${'稿'.repeat(240)}`

const workflowThree = {
  workKeyPrefix: 'postgen', name: 'three', members: [], goal: '',
  steps: ['初判', '正文', '终审'].map((name) => ({ deliverable: `${name}：x` }))
}

function stepOf(index: number, name: string, data: string, at: string, fields?: Record<string, unknown>) {
  return { index, name, actor: name === '正文' ? '墨鳞 · 观点评论' : '巳蛇 · 新闻编辑部', data, ms: 1, at, ...(fields === undefined ? {} : { fields }) }
}

function runOf(steps: ReturnType<typeof stepOf>[], extra: Partial<GroupTaskRun> = {}): GroupTaskRun {
  return {
    workKey: 'postgen:three@t', workflow: workflowThree, roomId: 'room-1', roomName: '三棒测试群',
    steps, ok: false, detail: '进行中', seconds: 10, nudges: 0, redos: 0, redoSteps: [], stuckAt: null,
    ...extra
  } as unknown as GroupTaskRun
}

const initialStep = (fields: Record<string, unknown> = { brief: BRIEF, sourcePack: PACK }, data = '初判：交 brief 与 sourcePack') =>
  stepOf(0, '初判', data, '2026-12-27T02:00:00.000Z', fields)
const bodyStep = (data = `【标题】${TITLE}\n\n${BODY}`, fields: Record<string, unknown> = { 正文: BODY, title: TITLE }) =>
  stepOf(1, '正文', data, '2026-12-27T02:01:00.000Z', fields)
const finalStep = (verdictText: string) =>
  stepOf(2, '终审', verdictText, '2026-12-27T02:02:00.000Z', { verdict: '过', reason: '对错齐', round: 1, title: null })

const material = {
  itemId: 'news-1', title: 'Lido 消息', body: '素材原文', publishedAt: '2026-12-27T01:00:00.000Z'
}

beforeEach(() => {
  forgetReportedFinishesForTest()
})

describe('§9.60.2 briefReadyOf 只看结构（不判内容/措辞/数字值）', () => {
  it('初判步未交 / 缺 brief / 缺 sourcePack / 形状不齐 → false；四样+soucePack 齐（空数组合法）→ true', () => {
    expect(briefReadyOf(runOf([]))).toBe(false)
    expect(briefReadyOf(runOf([initialStep({ brief: BRIEF })]))).toBe(false)
    expect(briefReadyOf(runOf([initialStep({ brief: BRIEF, sourcePack: null })]))).toBe(false)
    expect(briefReadyOf(runOf([initialStep({ brief: { ...BRIEF, thesis: '' }, sourcePack: PACK })]))).toBe(false)
    expect(briefReadyOf(runOf([initialStep({ brief: BRIEF, sourcePack: PACK })]))).toBe(true)
    expect(briefReadyOf(runOf([initialStep({
      brief: { ...BRIEF, evidence: [], numbers: { allow: [], forbid: [] } },
      sourcePack: { version: 1, items: [] }
    })]))).toBe(true)
  })

  it('未 gated 初判写「不写：…」不算 brief-ready；gated 不因初判拒绝（字段齐照样 ready）', () => {
    const refused = [initialStep({ brief: BRIEF, sourcePack: PACK }, '不写：事件已过时效')]
    expect(briefReadyOf(runOf(refused), { gatedOrigin: false })).toBe(false)
    expect(briefReadyOf(runOf(refused), { gatedOrigin: true })).toBe(true)
  })

  it('试跑冻结的 trialSourcePack 可补足 sourcePack（模型没交 sourcePack 时结构仍完备）', () => {
    const pack = normalizeSourcePack(PACK)!
    expect(briefReadyOf(runOf([initialStep({ brief: BRIEF })]), { trialSourcePack: pack })).toBe(true)
    expect(briefReadyOf(runOf([initialStep({ brief: null })]), { trialSourcePack: pack })).toBe(false)
  })
})

describe('§9.60 三棒终审打回只回 index 1，轮次只数 1/6/7', () => {
  it('target 与计数：三棒改正文/改标题都回 1；redoSteps 的 1 计入、0/4 不计', () => {
    expect(finalReviewRedoTargetOf('结论：不过：改标题', { threeStep: true })).toBe(1)
    expect(finalReviewRedoTargetOf('结论：不过：改正文第 2 处', { threeStep: true })).toBe(1)
    expect(finalReviewRedoTargetOf('结论：不过：改标题')).toBe(6)
    expect(finalReviewRedoCountOf({ redoSteps: [1, 1, 6] })).toBe(3)
    expect(finalReviewRedoCountOf({ redoSteps: [0, 4, 1] })).toBe(1)
  })

  it('redoPending：三棒终审「不过：改标题」→ {stepIndex:1, stepName:正文}；3 轮后 undefined；旧 8 仍回 6', () => {
    const pending = finalReviewRedoPendingOf(runOf([
      initialStep(), bodyStep(), finalStep('结论：不过：改标题')
    ]))
    expect(pending).toMatchObject({ stepIndex: 1, stepName: '正文' })
    expect(finalReviewRedoPendingOf(runOf([
      initialStep(), bodyStep(), finalStep('结论：不过：改正文第 1 处')
    ], { redoSteps: [1, 1, 1] }))).toBeUndefined()
    expect(finalReviewRedoPendingOf(runOf([
      initialStep(), bodyStep(), finalStep('结论：过\n理由：对错齐')
    ]))).toBeUndefined()
  })
})

describe('§9.60 期限/失败四件按 flow 取步名', () => {
  it('stageOf/giveUpReasonOf：三棒 cursor 1 是正文（等写手）；旧 8 cursor 1 仍是素材单（等苍鳞）', () => {
    const three = runOf([initialStep()], { cursor: 1 })
    expect(stageOf(three)).toEqual({ index: 1, label: '正文' })
    const threeGiveUp = giveUpReasonOf({
      run: { ...three, seconds: 3700 } as GroupTaskRun,
      writer: '墨鳞 · 观点评论', canglin: '', snake: '巳蛇 · 新闻编辑部',
      limitSeconds: 3600, flow: 'three-step'
    })
    expect(threeGiveUp).toContain('停在正文')
    expect(threeGiveUp).toContain('等的是 墨鳞 · 观点评论')
    const legacy = {
      ...runOf([], {
        workflow: { workKeyPrefix: 'postgen', name: 'legacy', members: [], goal: '', steps: ['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审'].map((name) => ({ deliverable: `${name}：x` })) },
        cursor: 1, seconds: 3700
      } as never)
    } as GroupTaskRun
    expect(POSTGEN_STEP_NAMES_THREE_STEP).toEqual(['初判', '正文', '终审'])
    expect(stageOf(legacy)).toEqual({ index: 1, label: '素材单' })
    expect(giveUpReasonOf({
      run: legacy, writer: '墨鳞 · 观点评论', canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', limitSeconds: 3600
    })).toContain('等的是 苍鳞 · 素材')
  })

  it('失败四件：三棒 run 的 step 取三棒名；schema 5 payload 的 currentStep=1 是正文、缺失步按 初判/正文/终审', () => {
    const three = runOf([initialStep()], { cursor: 1 } as never)
    expect(postFailureFieldsOf({
      run: three, summary: '正文还没交，流程停在这一步（写手：墨鳞 · 观点评论）'
    })).toMatchObject({ code: 'missing-delivery', step: '正文', group: '三棒测试群' })
    expect(fallbackFailureFieldsOf({
      roomName: '三棒测试群', detail: '没成',
      payload: { schema: 5, steps: [{ name: '初判' }], currentStep: { index: 1, name: '正文' } }
    })).toEqual({ code: 'fallback-failed', group: '三棒测试群', step: '正文', last: '没成' })
    expect(fallbackFailureFieldsOf({
      roomName: '三棒测试群', detail: '没成',
      payload: { schema: 5, steps: [{ name: '初判' }, { name: '正文' }] }
    })).toEqual({ code: 'fallback-failed', group: '三棒测试群', step: '终审', last: '没成' })
  })
})

describe('§9.60 三棒 ledger：缺 brief redo 0 一次、终审不过退回正文、收口判据', () => {
  const ledgerOf = (gatedOrigin = true, trialSourcePack?: ReturnType<typeof normalizeSourcePack>) => {
    const settled: unknown[] = []
    const ledger = threeStepLedgerOf({
      snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论', gatedOrigin,
      ...(trialSourcePack === undefined || trialSourcePack === null ? {} : { trialSourcePack }),
      hardLimitSeconds: 3600, material, onSettled: (finish) => settled.push(finish)
    })
    return { ledger, settled }
  }

  it('初判交了内容但缺 brief/sourcePack：第一次 settled 给 redo 0，再等不预扣；不判 failed', () => {
    const { ledger } = ledgerOf(true)
    const noBrief = runOf([initialStep({ verdict: '能' }, '初判：能')])
    expect(ledger.settled?.(noBrief)).toMatchObject({ settled: false, redo: 0 })
    expect(String(ledger.settled?.(noBrief)?.reason)).toContain('还没交初判 brief')
    const afterRedo = runOf([initialStep({ verdict: '能' }, '初判：能')], { redos: 1 })
    const second = ledger.settled?.(afterRedo)
    expect(second).toMatchObject({ settled: false })
    expect(second?.redo).toBeUndefined()
    expect(second?.giveUp).toBeUndefined()
    expect(ledger.finalOf(noBrief).status).toBe('failed')
    expect(ledger.finalOf(noBrief).summary).not.toContain('brief')
  })

  it('brief+sourcePack 齐 → 等正文/标题/终审；终审不过 redoPending 回 1；终审过成稿 finalOf=succeeded', () => {
    const { ledger } = ledgerOf(true)
    expect(ledger.settled?.(runOf([initialStep()]))).toMatchObject({ settled: false })
    const waiting = runOf([initialStep(), bodyStep()])
    expect(String(ledger.settled?.(waiting)?.reason)).toContain('还没终审')
    const rejected = runOf([initialStep(), bodyStep(), finalStep('结论：不过：改正文第 2 处')])
    expect(ledger.settled?.(rejected)).toMatchObject({ settled: false, redo: 1 })
    expect(ledger.redoPending?.(rejected)).toMatchObject({ stepIndex: 1, stepName: '正文' })
    const passed = runOf([initialStep(), bodyStep(), finalStep('结论：过\n理由：对错齐')])
    expect(ledger.settled?.(passed)).toEqual({ settled: true })
    expect(ledger.finalOf(passed)).toMatchObject({ status: 'succeeded' })
    const finish = ledger.finish?.(passed)
    expect(finish?.status).toBe('succeeded')
  })

  it('终审判不发 → 成功收口（不推稿）；未 gated 初判 refused → settledEarly 且 finalOf refused', () => {
    const { ledger } = ledgerOf(false)
    const noPost = runOf([
      initialStep(),
      bodyStep(),
      finalStep('结论：不发\n理由：数字站不住')
    ])
    expect(ledger.settled?.(noPost)).toEqual({ settled: true })
    expect(ledger.finalOf(noPost)).toMatchObject({ status: 'succeeded' })
    const refused = runOf([initialStep({ brief: null, sourcePack: null }, '不写：事件已过时效')])
    expect(ledger.settledEarly?.(refused)).toBe(true)
    expect(ledger.finalOf(refused)).toMatchObject({ status: 'refused' })
  })
})
