/**
 * `submit_delivery` 工具外壳的守卫（用户 2026-12-14：交付必须由角色显式提交，不靠事后翻聊天）。
 *
 * 判据全是**错误码语义**：单号认不出 / 不止一单 / 写错步骤 / 乱序 / 空内容 / 逐字重复，
 * 各自回一句话且不写记录；只调工具、群里不说话也能推进（运行时那条见 runtime 用例）。
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { shortOrderId } from '@platform/ai/agent/capabilities/group/shortOrderId'
import type { GroupTaskStepSpec } from '@platform/ai/agent/capabilities/groupTask'
import {
  beginGroupTaskDeliveries,
  endGroupTaskDeliveries,
  forgetGroupTaskSubmissionsForTest,
  groupTaskDeliveriesOf
} from '@platform/ai/agent/capabilities/groupTask'
import {
  SUBMIT_DELIVERY_ALREADY,
  SUBMIT_DELIVERY_EMPTY,
  SUBMIT_DELIVERY_STEP_NOT_EXPECTED,
  SUBMIT_DELIVERY_UNKNOWN_ORDER,
  createSubmitDeliveryTool
} from '@platform/desktop/main/mcp/tools/submitDeliveryTool'
import { setFinishStateProbe } from '@platform/ai/agent/capabilities/postGeneration'
import { wireSubmitDeliveryPorts } from '@capabilities/we-media'

const specs: readonly GroupTaskStepSpec[] = [
  { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
  { actor: { id: 'bot-molang', name: '墨鳞 · 观点评论' }, deliverable: '开工卡：12 项', minChars: 2 },
  { actor: { id: 'bot-moling', name: '墨鳞 · 观点评论' }, deliverable: '正文：整篇', minChars: 2 }
]

const WORK_KEY = 'postgen:巳蛇 · 生成帖子 · 某新闻 03:00:00@2026-12-13T19:00:00.000Z'

const call = async (
  tool: ReturnType<typeof createSubmitDeliveryTool>,
  args: Record<string, unknown>
) => {
  const result = await tool.call(args)
  return {
    text: String((result.content as Array<{ text: string }>)[0]?.text ?? ''),
    structured: (result.structuredContent ?? {}) as Record<string, unknown>,
    isError: result.isError === true
  }
}

beforeAll(() => { wireSubmitDeliveryPorts() })

let cursor = 0
const begin = (workKey = WORK_KEY): void => {
  cursor = 0
  beginGroupTaskDeliveries(workKey, specs, () => cursor)
}

afterEach(() => { forgetGroupTaskSubmissionsForTest() })

describe('submit_delivery', () => {
  it('没有单在跑：如实回「认不出这单」，不猜成最近一单', async () => {
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured, isError } = await call(tool, { order: '#ABCD', step: '初判', content: '能' })
    expect(isError).toBe(true)
    expect(text).toContain(SUBMIT_DELIVERY_UNKNOWN_ORDER)
    expect(structured.reason).toBe('unknown-order')
  })

  it('不止一单在跑又没给单号：不替模型挑，回 ambiguous', async () => {
    begin('postgen:甲')
    begin('postgen:乙')
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { structured, text } = await call(tool, { step: '初判', content: '能' })
    expect(structured.reason).toBe('ambiguous-order')
    expect(text).toContain('请指名')
    expect((structured.orders as string[]).length).toBeGreaterThanOrEqual(2)
  })

  it('写错步骤（不是 9 个标记之一）：回 step-not-expected 并列出全集', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured } = await call(tool, { order: WORK_KEY, step: '快评', content: '能' })
    expect(structured.reason).toBe('step-not-expected')
    expect(text).toContain('【初判】')
    expect(text).toContain('【终审】')
  })

  it('乱序：光标在初判时交正文 → 拒绝、不写、并告诉现在该交哪一步', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured } = await call(tool, { order: WORK_KEY, step: '正文', content: '整篇' })
    expect(structured).toMatchObject({ ok: false, reason: 'step-not-expected', expected: '初判' })
    expect(text).toContain(SUBMIT_DELIVERY_STEP_NOT_EXPECTED)
    expect(groupTaskDeliveriesOf(WORK_KEY)).toHaveLength(0)
  })

  it('§9.60 三棒单按实际 3 步表收：初判交 brief/sourcePack 归一（并集键）；旧 8 专属步「素材单」被拒并回期望初判', async () => {
    const threeSpecs: readonly GroupTaskStepSpec[] = [
      { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：出 brief 与 sourcePack', minChars: 2 },
      { actor: { id: 'bot-moltin', name: '墨鳞 · 观点评论' }, deliverable: '正文：成品标题+正文', minChars: 2 },
      { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '终审：读者试读+事实核对', minChars: 2 }
    ]
    const THREE_KEY = 'postgen:三棒@2026-12-27T00:00:00.000Z'
    beginGroupTaskDeliveries(THREE_KEY, threeSpecs, () => 0)
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const stale = await call(tool, { order: THREE_KEY, step: '素材单', content: '旧棒不该能交' })
    expect(stale.structured).toMatchObject({ ok: false, reason: 'step-not-expected', expected: '初判' })
    expect(stale.text).toContain(SUBMIT_DELIVERY_STEP_NOT_EXPECTED)
    const body = await call(tool, { order: THREE_KEY, step: '正文', content: '成品正文' })
    expect(body.structured).toMatchObject({ ok: false, reason: 'step-not-expected', expected: '初判' })
    const brief = {
      thesis: '拿着 stETH 的人不用动',
      evidence: ['估算约 3.27 亿美元'],
      reader: '同资产持有人',
      numbers: { allow: ['3.27 亿美元'], forbid: ['不要换算'] }
    }
    const pack = { version: 1, items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '全文' }] }
    const ok = await call(tool, {
      order: THREE_KEY, step: '初判', content: '初判：brief 与 sourcePack', fields: { brief, sourcePack: pack }
    })
    expect(ok.isError).toBe(false)
    expect(ok.structured).toMatchObject({ ok: true, step: '初判' })
    const delivery = groupTaskDeliveriesOf(THREE_KEY)[0]!
    expect(delivery.fields).toMatchObject({
      verdict: null, reason: null, aspects: null, form: null, brief, sourcePack: { version: 1 }
    })
  })

  it('正常提交：回 who/at/attempt，字段按表归一（多余键丢掉、缺的写 null）', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_700_000_000_000 })
    const { text, structured, isError } = await call(tool, {
      order: WORK_KEY,
      step: '初判',
      content: '能，要看成本线',
      fields: { verdict: '能', 乱塞的键: '不该进记录' }
    })
    expect(isError).toBe(false)
    expect(text).toContain('已提交：初判')
    expect(structured).toMatchObject({ ok: true, step: '初判', who: '巳蛇 · 新闻编辑部', attempt: 1 })
    const delivery = groupTaskDeliveriesOf(WORK_KEY)[0]!
    // §9.60.2 起「初判」字段表是旧 8 四键 + 三棒 brief/sourcePack 的并集（缺键 null）。
    expect(delivery.fields).toEqual({
      verdict: '能', reason: null, aspects: null, form: null, brief: null, sourcePack: null
    })
  })

  it('带方括号的标记也认（【开工卡】），三候选取不到字段就不写空 fields', async () => {
    begin()
    cursor = 1
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const ok = await call(tool, { order: WORK_KEY, step: '【开工卡】', content: '素材：A' })
    expect(ok.structured).toMatchObject({ ok: true, step: '开工卡' })
    const delivery = groupTaskDeliveriesOf(WORK_KEY)[0]!
    expect(delivery.fields).toMatchObject({ prep: { 素材: 'A', 体裁: null } })
  })

  it('逐字相同的重试：回「已经交过」，不刷版本', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    await call(tool, { order: WORK_KEY, step: '初判', content: '能' })
    const again = await call(tool, { order: WORK_KEY, step: '初判', content: '能' })
    expect(again.text).toContain(SUBMIT_DELIVERY_ALREADY)
    expect(again.structured).toMatchObject({ ok: true, duplicate: true, attempt: 1 })
  })

  it('空内容不收', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured } = await call(tool, { order: WORK_KEY, step: '初判', content: '   ' })
    expect(text).toContain(SUBMIT_DELIVERY_EMPTY)
    expect(structured.reason).toBe('content-empty')
  })

  it('单号三种都认：完整单号、4 位短号、票据；只有一单在跑时可以不传', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000, ticketOf: (ticket) => (ticket === 'p-1' ? WORK_KEY : undefined) })
    expect((await call(tool, { order: WORK_KEY, step: '初判', content: '能' })).structured.ok).toBe(true)
    cursor = 0
    endGroupTaskDeliveries(WORK_KEY)
    begin()
    expect((await call(tool, { order: shortOrderId(WORK_KEY), step: '初判', content: '能' })).structured.ok).toBe(true)
    cursor = 0
    expect((await call(tool, { order: 'p-1', step: '初判', content: '能' })).structured.ok).toBe(true)
    cursor = 0
    expect((await call(tool, { step: '初判', content: '能' })).structured.ok).toBe(true)
  })
})

describe('§9.36.2 素材单的原文包随 submit_delivery 回执带出', () => {
  it('fields.sourcePack 归一入交付；回执带 ok 全文与失败项的 ref/status/reason，不给失败项正文', async () => {
    const key = 'postgen:巳蛇 · 生成帖子 · 原文包用例 01:00:00@2026-12-26T01:00:00.000Z'
    let at = 1
    beginGroupTaskDeliveries(key, [
      { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
      { actor: { id: 'bot-canglin', name: '苍鳞 · 素材' }, deliverable: '素材单：七项', minChars: 2 },
      { actor: { id: 'bot-molin', name: '墨鳞 · 观点评论' }, deliverable: '三候选：三条', minChars: 2 }
    ], () => at)
    try {
      const tool = createSubmitDeliveryTool({ now: () => 1_700_000_000_000 })
      const full = '原文'.repeat(10_000)
      const result = await call(tool, {
        order: key,
        step: '素材单',
        content: '事实句：A；原文引句：B',
        fields: {
          materialSheet: { 事实句: 'A' },
          sourcePack: {
            version: 1,
            items: [
              { ref: 'news:n1', kind: 'article', status: 'ok', fetchedAt: '2026-12-26T01:00:00Z', content: full },
              { ref: 'news:n2', kind: 'article', status: 'failed', reason: 'timeout', fetchedAt: '2026-12-26T01:00:00Z', content: '不该出现' }
            ]
          }
        }
      })
      expect(result.isError).toBe(false)
      expect(result.text).toContain('已提交：素材单')
      expect(result.text).toContain(full)
      expect(result.text).toContain('ref=news:n2')
      expect(result.text).toContain('status=failed')
      expect(result.text).toContain('reason=timeout')
      expect(result.text).not.toContain('不该出现')
      const delivery = groupTaskDeliveriesOf(key)[0]!
      expect(delivery.fields?.sourcePack).toMatchObject({
        version: 1,
        items: [
          expect.objectContaining({ ref: 'news:n1', content: full }),
          expect.objectContaining({ ref: 'news:n2', status: 'failed', reason: 'timeout' })
        ]
      })
      expect(Object.keys(delivery.fields?.materialSheet as Record<string, unknown>)).toHaveLength(7)
    } finally {
      endGroupTaskDeliveries(key)
    }
  })
})

describe('单号可选（用户 2026-12-14：别让它去群里翻号）', () => {
  it('零单在跑 → 明确回「现在没有在跑的单」，不劝它去找号', async () => {
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured } = await call(tool, { step: '初判', content: '能' })
    expect(text).toContain('现在没有在跑的单')
    expect(structured.reason).toBe('no-live-order')
  })

  it('零单在跑、但这一单在记录里标了重启丢单 → 不说「没有在跑的单」，告诉它去上报收口', async () => {
    // 2026-12-14 真机：应用重启后在跑表是空的，bot 在群里跑了五分钟才发现没有单。
    setFinishStateProbe((input) => (input.roomName.includes('某新闻') ? 'restart-orphaned' : 'none'))
    try {
      const tool = createSubmitDeliveryTool({ now: () => 1_000 })
      const { text, structured } = await call(tool, { room: '巳蛇 · 生成帖子 · 某新闻 03:00:00', step: '初判', content: '能' })
      expect(text).toContain('应用重启')
      expect(text).toContain('report_finished')
      expect(text).not.toContain('现在没有在跑的单')
      expect(structured.reason).toBe('restart-orphaned')
    } finally {
      setFinishStateProbe(null)
    }
  })

  it('不传 order、只有一单在跑 → 提交成功并在结果里回单号', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured } = await call(tool, { step: '初判', content: '能' })
    expect(structured).toMatchObject({ ok: true, order: WORK_KEY })
    expect(text).toContain(`单号：${WORK_KEY}`)
  })

  it('给了一个认不出的号、但只有一单在跑 → 告诉它「不传就行」并给出那一单', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { text, structured } = await call(tool, { order: '我在群里翻到的号', step: '初判', content: '能' })
    expect(structured.reason).toBe('unknown-order')
    expect(text).toContain('不传 order')
    expect(text).toContain(WORK_KEY)
  })
})

describe('群名定位（用户 2026-12-14：群名就是这一单的身份）', () => {
  it('多单在跑、带群名 → 精确命中该群那一单', async () => {
    begin('postgen:甲群@2026-12-14T05:00:00.000Z')
    begin('postgen:乙群@2026-12-14T05:10:00.000Z')
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { structured } = await call(tool, { room: '乙群', step: '初判', content: '能' })
    expect(structured).toMatchObject({ ok: true, order: 'postgen:乙群@2026-12-14T05:10:00.000Z' })
  })

  it('群名对不上、只有一单在跑 → 按回落绑定那一单（群名只是首选依据，不是硬门槛）', async () => {
    begin('postgen:甲群@2026-12-14T05:00:00.000Z')
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { structured } = await call(tool, { room: '写错了的群名', step: '初判', content: '能' })
    expect(structured).toMatchObject({ ok: true, order: 'postgen:甲群@2026-12-14T05:00:00.000Z' })
  })

  it('群名对不上、又有多单在跑 → 请指名，不猜', async () => {
    begin('postgen:甲群@2026-12-14T05:00:00.000Z')
    begin('postgen:乙群@2026-12-14T05:10:00.000Z')
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const { structured } = await call(tool, { room: '写错了的群名', step: '初判', content: '能' })
    expect(structured.reason).toBe('ambiguous-order')
  })
})
