/**
 * 显式提交台账的守卫（用户 2026-12-14：「不能时候自己去聊天记录里面找啊」「也可以多次提交多次覆盖」）。
 *
 * 五条判据：
 * 1. 乱序拒绝（只有光标指到的那一步能写）；
 * 2. 可覆盖、必留历史（同一棒交两次：当前取后一次、历史两条）；
 * 3. 只挡逐字相同的重试（already 语义：不新增历史）；
 * 4. 退回重来撤旧交付（否则旧交付立刻把空位填回去）；
 * 5. 收口后注销（认不出这单，不往已结束的记录里写）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskStep, GroupTaskStepSpec } from './dshGroupTaskRuntime.ts'
import {
  applyGroupTaskDeliveries,
  beginGroupTaskDeliveries,
  endGroupTaskDeliveries,
  forgetGroupTaskDeliveries,
  forgetGroupTaskSubmissionsForTest,
  groupTaskDeliveriesOf,
  groupTaskRejectionOf,
  noteGroupDelivery,
  noteSubmitRejected,
  resetGroupTaskRejection,
  submitGroupTaskDelivery
} from './dshGroupTaskSubmissions.ts'

const specs: readonly GroupTaskStepSpec[] = [
  { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
  { actor: { id: 'bot-canglin', name: '苍鳞 · 素材' }, deliverable: '素材单：七项', minChars: 2 },
  { actor: { id: 'bot-molin', name: '墨鳞 · 观点评论' }, deliverable: '正文：整篇', minChars: 2 }
]

afterEach(() => { forgetGroupTaskSubmissionsForTest() })

const begin = (): { cursor: () => number; set: (next: number) => void } => {
  let cursor = 0
  beginGroupTaskDeliveries('postgen:一单', specs, () => cursor)
  return { cursor: () => cursor, set: (next) => { cursor = next } }
}

describe('交付提交台账', () => {
  it('乱序拒绝：光标在初判时交正文 → step-not-expected，并告诉现在该交初判', () => {
    begin()
    const result = submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '正文', content: '整篇正文' })
    expect(result).toMatchObject({ ok: false, reason: 'step-not-expected', expected: '初判' })
    expect(groupTaskDeliveriesOf('postgen:一单')).toHaveLength(0)
  })

  it('同一棒交两次不同内容：当前取后一次、历史两条（改稿留痕）', () => {
    const state = begin()
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能，要看成本线' })
    state.set(1)
    const second = submitGroupTaskDelivery({
      workKey: 'postgen:一单',
      step: '素材单',
      content: '素材单：七项',
      fields: { materialSheet: { 事实句: '算力新高' } }
    })
    expect(second).toMatchObject({ ok: true, duplicate: false, attempt: 1 })
    // 退回重交同一步：另一次提交
    state.set(1)
    const again = submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '素材单', content: '素材单：补上发布时间' })
    expect(again).toMatchObject({ ok: true, duplicate: false, attempt: 2 })
    const deliveries = groupTaskDeliveriesOf('postgen:一单')
    const sheet = deliveries.find((entry) => entry.step === '素材单')
    expect(sheet?.history.map((entry) => entry.content)).toEqual(['素材单：七项', '素材单：补上发布时间'])
    // 最后一次没带 fields：字段不丢（沿用上一次的）
    expect(sheet?.fields).toMatchObject({ materialSheet: { 事实句: '算力新高' } })
  })

  it('逐字相同的重试只认第一次（不新增历史、不刷版本）', () => {
    const state = begin()
    const first = submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    const same = submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    expect(first).toMatchObject({ ok: true, duplicate: false, attempt: 1 })
    expect(same).toMatchObject({ ok: true, duplicate: true, attempt: 1 })
    state.set(1)
    expect(groupTaskDeliveriesOf('postgen:一单')[0]?.history).toHaveLength(1)
  })

  it('退回重来撤掉旧交付：否则旧交付立刻把空位填回去，重来做不成', () => {
    const state = begin()
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    state.set(1)
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '素材单', content: '素材单' })
    forgetGroupTaskDeliveries('postgen:一单', ['素材单'])
    expect(groupTaskDeliveriesOf('postgen:一单').map((entry) => entry.step)).toEqual(['初判'])
  })

  it('收口后注销：认不出这单，不往已结束的记录里写', () => {
    begin()
    endGroupTaskDeliveries('postgen:一单')
    expect(submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' }))
      .toMatchObject({ ok: false, reason: 'unknown-order' })
  })

  it('空内容不收', () => {
    begin()
    expect(submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '   ' }))
      .toMatchObject({ ok: false, reason: 'content-empty' })
  })

  it('落进步骤表：提交的内容、字段、历史都带在那一棒上并推进光标', () => {
    const state = begin()
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能，看成本线', fields: { verdict: '能' } })
    const slots: (GroupTaskStep | undefined)[] = [undefined, undefined, undefined]
    const patch = applyGroupTaskDeliveries({
      workKey: 'postgen:一单', specs, slots, cursor: state.cursor(), lastSeenAt: 0
    })
    expect(patch).toEqual({ cursor: 1, applied: 1 })
    expect(slots[0]).toMatchObject({ name: '初判', data: '能，看成本线', actor: '巳蛇 · 新闻编辑部', fields: { verdict: '能' } })
    expect(slots[0]?.submissions?.map((entry) => entry.via)).toEqual(['submit'])
    // 同一笔再落一次不算新进展（否则轮询永不结束）
    expect(applyGroupTaskDeliveries({ workKey: 'postgen:一单', specs, slots, cursor: 1, lastSeenAt: 0 }))
      .toEqual({ cursor: 1, applied: 0 })
  })

  it('过渡期回落：群消息也记一条 via:group 的历史，与显式提交同一份', () => {
    begin()
    const step = noteGroupDelivery('postgen:一单', {
      step: Object.freeze({
        at: '2026-12-14T02:00:00.000Z', actor: '巳蛇 · 新闻编辑部', name: '初判', data: '能，看成本线', ms: 0, index: 0
      })
    })
    expect(step.submissions?.map((entry) => entry.via)).toEqual(['group'])
    // 同一句被反复读到不重复记
    noteGroupDelivery('postgen:一单', { step: Object.freeze({ ...step, submissions: undefined }) })
    expect(groupTaskDeliveriesOf('postgen:一单')[0]?.history).toHaveLength(1)
  })
})

describe('窗口规则：过去可补、未来不许抢（2026-12-14 真机：标题成品行迟到被拒）', () => {
  it('光标已到后面时，回到前面那一步补交：落内容、留历史、不推进光标', () => {
    const state = begin()
    // 先把前三步交齐，光标推到第 3 步（正文）。
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    state.set(1)
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '素材单', content: '素材单：七项' })
    state.set(2)
    // 现在光标在「正文」，回头补交「初判」——允许（过去的步可补可覆盖）。
    const backfill = submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能：观点评论' })
    expect(backfill).toMatchObject({ ok: true, duplicate: false, attempt: 2 })
    const history = groupTaskDeliveriesOf('postgen:一单').find((entry) => entry.step === '初判')?.history ?? []
    expect(history.map((entry) => entry.content)).toEqual(['能', '能：观点评论'])
    // 累计交了几条不用管，光标由运行时算，这里不动。
    const slots = [undefined, undefined, undefined] as unknown as Parameters<typeof applyGroupTaskDeliveries>[0]['slots']
    expect(applyGroupTaskDeliveries({ workKey: 'postgen:一单', specs, slots, cursor: 2, lastSeenAt: 0 }).cursor).toBe(2)
  })

  it('跳到未来那一步：仍然拒绝，不写不推进', () => {
    const state = begin()
    const future = submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '正文', content: '整篇' })
    expect(future).toMatchObject({ ok: false, reason: 'step-not-expected', expected: '初判' })
    expect(state.cursor()).toBe(0)
    expect(groupTaskDeliveriesOf('postgen:一单')).toHaveLength(0)
  })
})


describe('§9.42 结构拒绝计数（内存，不落库）', () => {
  it('同一棒连续累加；换棒从 1 重新计；成功提交清零；duplicate 不计也不清零', () => {
    const state = begin()
    expect(noteSubmitRejected({ workKey: 'postgen:一单', reason: 'step-not-expected', at: 1 })).toMatchObject({ count: 1, step: '初判', reason: 'step-not-expected' })
    expect(submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '正文', content: '抢交' })).toMatchObject({ ok: false, reason: 'step-not-expected' })
    expect(groupTaskRejectionOf('postgen:一单')).toMatchObject({ count: 2, step: '初判', reason: 'step-not-expected' })
    state.set(1)
    expect(noteSubmitRejected({ workKey: 'postgen:一单', reason: 'content-empty' })).toMatchObject({ count: 1, step: '素材单', reason: 'content-empty' })
    state.set(0)
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    expect(groupTaskRejectionOf('postgen:一单')).toBeUndefined()
    // duplicate 不计入拒绝，也不当作新的成功交付清零（当前没有计数时仍为空）。
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    expect(groupTaskRejectionOf('postgen:一单')).toBeUndefined()
    noteSubmitRejected({ workKey: 'postgen:一单', reason: 'step-not-expected' })
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    expect(groupTaskRejectionOf('postgen:一单')).toMatchObject({ count: 1, step: '初判' })
  })

  it('空内容也计；apply 落步与 forget（redo）清零；收口后注销查不到；未知单不记', () => {
    begin()
    expect(submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '   ' })).toMatchObject({ ok: false, reason: 'content-empty' })
    expect(groupTaskRejectionOf('postgen:一单')).toMatchObject({ count: 1, reason: 'content-empty' })
    resetGroupTaskRejection('postgen:一单')
    expect(groupTaskRejectionOf('postgen:一单')).toBeUndefined()

    noteSubmitRejected({ workKey: 'postgen:一单', reason: 'step-not-expected' })
    noteSubmitRejected({ workKey: 'postgen:一单', reason: 'step-not-expected' })
    submitGroupTaskDelivery({ workKey: 'postgen:一单', step: '初判', content: '能' })
    const slots: (GroupTaskStep | undefined)[] = [undefined, undefined, undefined]
    applyGroupTaskDeliveries({ workKey: 'postgen:一单', specs, slots, cursor: 0, lastSeenAt: 0 })
    expect(groupTaskRejectionOf('postgen:一单')).toBeUndefined()

    noteSubmitRejected({ workKey: 'postgen:一单', reason: 'step-not-expected' })
    forgetGroupTaskDeliveries('postgen:一单', ['初判'])
    expect(groupTaskRejectionOf('postgen:一单')).toBeUndefined()

    endGroupTaskDeliveries('postgen:一单')
    expect(groupTaskRejectionOf('postgen:一单')).toBeUndefined()
    expect(noteSubmitRejected({ workKey: 'postgen:没有这单', reason: 'step-not-expected' })).toBeUndefined()
  })
})
