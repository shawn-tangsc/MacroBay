import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { createAnalysisConclusionNotifier } from '../../../notifications/analysisConclusionNotifier'
import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS } from '@products/market-intelligence/catalogs/notificationApprovals'

/**
 * 出站层：判定层给的结论翻成一次提交。三条看结果——**同向收窄到只进中心**（手机腿不排）、
 * **反向不收窄**（按批准表全档，含 `channel`）、**去重分量只有触发键与截止时刻**。配额只影响收窄，不影响提交。
 *
 * 收窄字段是平台提交契约自己的键（`NotificationApprovedLevel[]`），这里不做任何类型断言；
 * 「`['center']` → 记录 `channels` 只有 center、`delivery.push` 为空」由平台的
 * `notificationNarrowedSurface.test.ts` 用这同一个事件钉住——两边合起来才是「手机不响」。
 */
const approvedLevels = MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS['market-intelligence.analysis.conclusion']!.approvedDisruptionLevels

const notice = (overrides: Partial<Parameters<ReturnType<typeof createAnalysisConclusionNotifier>>[0]> = {}) => ({
  runId: 'mi-ar-1',
  triggerKey: 'signal.open-interest.oi-liquidation-proxy',
  bucket: 'signal:mi-eg-1',
  cutoff: '2026-11-08T03:00:00.000Z',
  summary: '多头被清，价格跌到位后买盘回来了。',
  conclusionDirection: 'bullish' as const,
  occurredAt: '2026-11-08T03:10:00.000Z',
  ...overrides
})

const narrowOf = (request: NotificationSubmitRequest) => request.narrowedDisruptionLevels

describe('the analysis conclusion submit', () => {
  it('does not call a folded submission “pushed”: the cooldown is a named skip', async () => {
    // 2026-12-09 真机：同类上一条还在冷却里时，平台把这一条**折进今天最后一条同事件记录**，
    // 不新建、不投递。此前这里无条件记 pushed，于是「手机上没响」在账上写成「推了」。
    // （条数额度已整体退役 2026-12-13，现在能折进来的只剩时间冷却这一档。）
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => ({
      kind: 'merged', recordId: 'notification-1', occurrenceCount: 17, mergedEventTypes: ['market-intelligence.analysis.conclusion'],
      mergedBy: 'minimum-gap-active'
    }))
    const log = vi.fn()
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-12-09T14:15:03.438Z', timeZone: () => 'Asia/Shanghai', log })
    await expect(send(notice())).resolves.toEqual({ state: 'skipped', reason: 'minimum-gap-active' })
    // 跳过要留痕，且**不许**再写 pushed。
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-1', stage: 'platform', reason: 'minimum-gap-active'
    }))
    expect(log.mock.calls.map(([entry]) => entry.marker)).not.toContain('MI_ANALYSIS_CONCLUSION_PUSHED')
  })

  it('reports a dedupe-key merge as skipped too, naming which rule folded it', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest): Promise<NotificationSubmitOutcome> => ({
      kind: 'merged', recordId: 'notification-1', occurrenceCount: 2, mergedEventTypes: ['market-intelligence.analysis.conclusion'],
      mergedBy: 'dedupe-key-matched'
    }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-12-09T14:15:03.438Z', timeZone: () => 'Asia/Shanghai' })
    await expect(send(notice())).resolves.toEqual({ state: 'skipped', reason: 'dedupe-key-matched' })
  })

  it('gives each run its own dedupe key: a second run never reuses the first run\'s trigger key or cutoff', async () => {
    // 2026-12-09 真机：22:14 那条市场状态运行被并进了 10:40 的一条舆情记录（occurrenceCount 17），
    // 通知层拿到的去重键是「上一个事件的触发键 + 截止时刻」。这条钉住我方：**每次运行现构造**，
    // 两个 run 的 triggerKey / cutoff 不同 → 两次提交的 dedupeVars 必须不同。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice({ runId: 'mi-ar-a', triggerKey: 'signal.news-sentiment.strong-story', cutoff: '2026-12-09T10:40:04.355Z', bucket: 'signal:mi-eg-a' }))
    await send(notice({ runId: 'mi-ar-b', triggerKey: 'signal.market-state.range-break-btc', cutoff: '2026-12-09T14:14:03.308Z', bucket: 'signal:mi-eg-b' }))
    const [first, second] = submit.mock.calls.map(([request]) => (request as NotificationSubmitRequest).dedupeVars)
    expect(first).not.toEqual(second)
    expect(JSON.stringify(second)).toContain('signal.market-state.range-break-btc')
    expect(JSON.stringify(second)).toContain('2026-12-09T14:14:03.308Z')
  })

  it('submits once with the trigger key and the cutoff, and no run id in the vars', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice())
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0] as NotificationSubmitRequest
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { triggerKey: 'signal.open-interest.oi-liquidation-proxy', cutoff: '2026-11-08T03:00:00.000Z' } })
    expect(JSON.stringify(request.dedupeVars)).not.toContain('mi-ar-1')
    expect(request.eventTypeId).toBe('market-intelligence.analysis.conclusion')
  })

  it('把这次发的角色带上，手机回复就落到它身上；没有角色时照常发、不编一个', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice({ sourceAgentId: 'zodiac-tiger' }))
    expect((submit.mock.calls[0]![0] as NotificationSubmitRequest).sourceAgentId).toBe('zodiac-tiger')

    // 缺字段是合法的（平台契约里可选）：照常发出去，请求里也没有这个键。
    await send(notice())
    const second = submit.mock.calls[1]![0] as NotificationSubmitRequest
    expect(Object.prototype.hasOwnProperty.call(second, 'sourceAgentId')).toBe(false)
    expect(second.eventTypeId).toBe('market-intelligence.analysis.conclusion')
  })

  it('does not narrow when the conclusion goes the other way', async () => {
    // 反向（信号说跌、结论说涨）**不传**收窄字段 = 按批准表全档，也就是手机那一档照常排上。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice())
    expect(narrowOf(submit.mock.calls[0]![0] as NotificationSubmitRequest)).toBeUndefined()
    expect(approvedLevels).toContain('channel')
  })

  it('submits the full levels when the conclusion agrees with the signal', async () => {
    // 2026-12-01 去掉「同向只进中心」：达门槛就全档提交（center + channel），手机要响。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice({ conclusionDirection: 'bearish' }))
    expect(narrowOf(submit.mock.calls[0]![0] as NotificationSubmitRequest)).toBeUndefined()
    // 批准表里本来就有 `channel`（手机）：不收窄，它就在这次提交的档位里。
    expect(approvedLevels).toContain('channel')
  })

  it('records a diagnostic when the first sentence runs past the 60-character rule, without refusing anything', async () => {
    // 首句太长是**写法问题**：正文照全给（上面那条用例钉的就是这一点），这里只留一条诊断，
    // 用来核模型有没有遵守提示词里「第一句 ≤60 字」那条约束。不拒收、不新增失败码。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const log = vi.fn()
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai', log })

    // 40 字首句（合规）：只留「推成」那一行，不出「首句过长」的诊断。
    await send(notice({ summary: '抛压来自被动减仓，不是趋势反转，资金面也没有继续恶化。后面的句子不参与首句长度。' }))
    expect(log).toHaveBeenCalledWith({ marker: 'MI_ANALYSIS_CONCLUSION_PUSHED', runId: expect.any(String), stage: 'submit', reason: 'push' })
    expect(log.mock.calls.map(([entry]) => entry.marker)).not.toContain('MI_ANALYSIS_FIRST_SENTENCE_LONG')

    // 90 字首句：正文照全给，但记一条诊断。
    const longFirst = `${'这一句故意写得很长用来验证诊断会不会真的记下来'.repeat(4)}。`
    expect(longFirst.length).toBeGreaterThan(60)
    submit.mockClear()
    await send(notice({ runId: 'mi-ar-long', summary: longFirst }))
    expect(log).toHaveBeenCalledWith({ marker: 'MI_ANALYSIS_FIRST_SENTENCE_LONG', runId: 'mi-ar-long', firstSentenceLength: longFirst.length })
    // 诊断不影响提交：正文照发；方向不再挂在末尾（用户 2026-12-13）。
    const rendered = (submit.mock.calls[0]![0] as NotificationSubmitRequest).rendered!
    expect(rendered['zh-CN']?.body).toBe(longFirst.trim())

    // 900 字那条：不再有「撞远界」这个码（代码里已不截断），只留「写法偏长」，
    // 而且正文照样逐字全给——2026-12-02 用户「AI 返回多少就推多少」。
    const long = `${'这一句故意写得很长用来验证不再截断'.repeat(70)}。`
    expect(long.length).toBeGreaterThan(800)
    log.mockClear()
    submit.mockClear()
    await send(notice({ runId: 'mi-ar-long-body', summary: long }))
    expect(log).toHaveBeenCalledWith({ marker: 'MI_ANALYSIS_FIRST_SENTENCE_LONG', runId: 'mi-ar-long-body', firstSentenceLength: long.length })
    const body900 = (submit.mock.calls[0]![0] as NotificationSubmitRequest).rendered!['zh-CN']!.body
    expect(body900.split('\n').join('')).toBe(long)
    expect(body900).not.toContain('【')
  })

  it('treats a blank summary as missing content: no push, and a named trace', async () => {
    // 2026-12-02：代码不截断，所以「空」只能是模型没给正文。这时不许只推一行方向词，
    // 也不许静默——留一条按 run 可反查的 skip。
    const submit = vi.fn(async () => ({ delivered: true } as never))
    const log = vi.fn()
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai', log })
    await send(notice({ runId: 'mi-ar-blank', summary: '   ' }))
    expect(submit).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-blank', stage: 'content', reason: 'empty-summary' })
  })

  it('leaves a named trace when the submit throws, instead of swallowing it', async () => {
    // 2026-12-01 用户「又没推送」：这段原来只有 `catch {}`，库里与日志里都查不到原因。
    const submit = vi.fn(async () => { throw new Error('submit-boom') })
    const log = vi.fn()
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai', log })
    // 返回值是「这次推送的结局」，由调用方落库（2026-12-09）；失败也照样返回，不抛给发布流程。
    await expect(send(notice())).resolves.toEqual({ state: 'failed', reason: 'Error:submit-boom' })
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: 'mi-ar-1', stage: 'notifier', error: 'Error:submit-boom'
    }))
  })

  it('says which quota narrowed the push to the centre, so "phone stayed quiet" is explainable', async () => {
    // 只进中心不是失败，但它解释了手机为什么没响——同桶每天 1 条，第二条起就收窄。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const log = vi.fn()
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai', log })
    for (let index = 0; index < 30; index += 1) await send(notice({ runId: `mi-ar-q-${index}` }))
    await send(notice({ runId: 'mi-ar-q-31' }))
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: 'mi-ar-q-31', stage: 'delivery', reason: 'quota-trigger-key'
    }))
  })

  it('素材 id 走结构化字段（2026-12-14）：带就存、不带就没有这个键', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice({ itemId: 'item-binance-square-news:398483682207362' } as never))
    expect((submit.mock.calls[0]![0] as NotificationSubmitRequest).sourceItemId).toBe('item-binance-square-news:398483682207362')
    submit.mockClear()
    await send(notice({} as never))
    expect('sourceItemId' in (submit.mock.calls[0]![0] as NotificationSubmitRequest)).toBe(false)
  })

  it('titles the notification with the source that started the run', async () => {
    // 用户 2026-12-01：手机上分不清这条是哪条线叫他看的。标题按运行自己的 `moduleId` 与键取。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    const cases: readonly (readonly [Record<string, unknown>, string, string])[] = [
      // 定时盘口：键就是来源，不需要模块。
      [{ triggerKey: 'schedule.asia.open', bucket: 'session-slot-asia:mi-eg-1' }, '🐔 酉鸡 · 开盘钟楼', '🐔 Rooster · Session open'],
      // 模块信号：分类只看运行行的 moduleId。
      [{ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state', bucket: 'market-state-sharp-move:mi-eg-1' }, '🐭 子鼠 · 行情观察台', '🐭 Rat · Market state'],
      // 历史行没有 moduleId：认不出就写「来源未知」，不按键反推。
      [{ triggerKey: 'signal.market-state.sharp-move', moduleId: null, bucket: 'market-state-sharp-move:mi-eg-2' }, '来源未知', 'Unknown source']
    ]
    for (const [overrides, zh, en] of cases) {
      submit.mockClear()
      await send(notice(overrides as never))
      const rendered = (submit.mock.calls[0]![0] as NotificationSubmitRequest).rendered!
      expect(rendered['zh-CN']?.title, zh).toBe(zh)
      expect(rendered['en-US']?.title, en).toBe(en)
    }
  })

  it('keeps the bucket cap; the module cap is gone (user 2026-12-09)', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const now = () => '2026-11-08T03:10:00.000Z'
    // 桶上限 30（A6）：同一个桶（原因码 + 事件组）前 30 条都全档提交。
    const sendBucket = createAnalysisConclusionNotifier({ submit, now, timeZone: () => 'Asia/Shanghai' })
    for (let index = 0; index < 30; index += 1) await sendBucket(notice({ runId: `mi-ar-b-${index}` }))
    expect(submit).toHaveBeenCalledTimes(30)
    expect(narrowOf(submit.mock.calls[29]![0] as NotificationSubmitRequest)).toBeUndefined()
    await sendBucket(notice({ runId: 'mi-ar-b-31' }))
    expect(narrowOf(submit.mock.calls[30]![0] as NotificationSubmitRequest)).toEqual(['center'])

    // **模块额度已撤**（用户 2026-12-09「频道要个毛线额度？？」）：换一个通知器、每条换一个桶，
    // 第 31 条、第 41 条也照样全档提交——不因为一条线今天推得多就收窄到中心。
    submit.mockClear()
    const sendModule = createAnalysisConclusionNotifier({ submit, now, timeZone: () => 'Asia/Shanghai' })
    for (let index = 0; index < 41; index += 1) await sendModule(notice({
      runId: `mi-ar-m-${index}`, triggerKey: `signal.open-interest.rule-${index}`, bucket: `signal:mi-eg-${index}`
    }))
    expect(submit).toHaveBeenCalledTimes(41)
    expect(narrowOf(submit.mock.calls[30]![0] as NotificationSubmitRequest)).toBeUndefined()
    expect(narrowOf(submit.mock.calls[40]![0] as NotificationSubmitRequest)).toBeUndefined()
  })

  it('carries one sentence in both languages, ending with the direction and never the evidence count', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n-1', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    await send(notice())
    const rendered = (submit.mock.calls[0]![0] as NotificationSubmitRequest).rendered!
    expect(rendered['zh-CN']?.body).toBe(rendered['en-US']?.body)
    // 正文只有结论句；方向不进正文（2026-12-13），证据条数不进正文（2026-12-01）。
    expect(rendered['zh-CN']?.body).not.toContain('【')
    expect(rendered['zh-CN']?.body).not.toContain('证据')
    // 标题按来源取：这条 notice 没带 moduleId、键是 signal.* → 认不出，标题就是「来源未知」。
    expect(rendered['zh-CN']?.title).toBe('来源未知')
    expect(rendered['en-US']?.title).toBe('Unknown source')
  })

  it('never lets a failed submission break the run', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => { throw new Error('channel down') })
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    // 返回值是「这次推送的结局」，由调用方落库（2026-12-09）；失败也照样返回，不抛给发布流程。
    await expect(send(notice())).resolves.toEqual({ state: 'failed', reason: 'Error:channel down' })
  })

  it('gives two different events their own phone slot on the same day', async () => {
    // 2026-11-09：桶按触发键算，初次运行全叫 `macro.actual.first-confirmed`，一天只有第一条到手机。
    // 改成「原因码 + 事件」之后，两条不同事件各推一次。
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    const threshold = (bucket: string) => notice({ bucket, triggerKey: 'macro.actual.first-confirmed', conclusionDirection: 'bearish' })
    await send(threshold('severity-confirmed:mi-eg-news'))
    await send(threshold('severity-confirmed:mi-eg-macro'))
    expect(submit).toHaveBeenCalledTimes(2)
    expect(narrowOf(submit.mock.calls[0]![0] as NotificationSubmitRequest)).toBeUndefined()
    expect(narrowOf(submit.mock.calls[1]![0] as NotificationSubmitRequest)).toBeUndefined()
  })

  it('still merges the same event triggered twice, without any module cap', async () => {
    const submit = vi.fn(async (_request: NotificationSubmitRequest) => ({ kind: 'accepted' as const, recordId: 'n', levels: [], suppressedLevels: [] }))
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-11-08T03:10:00.000Z', timeZone: () => 'Asia/Shanghai' })
    const threshold = (bucket: string) => notice({ bucket, triggerKey: 'macro.actual.first-confirmed', conclusionDirection: 'bearish' })
    await send(threshold('severity-confirmed:mi-eg-news'))
    await send(threshold('severity-confirmed:mi-eg-news'))
    // 同一事件第二次：桶上限 30 之下仍全档（A6；重复由去重键挡，不由桶挡）。
    expect(narrowOf(submit.mock.calls[1]![0] as NotificationSubmitRequest)).toBeUndefined()
    // 不同事件照常，但模块每天 4 条：第五条只进中心。
    await send(threshold('severity-confirmed:mi-eg-b'))
    await send(threshold('provider-surprise-confirmed:mi-eg-c'))
    await send(threshold('medium-score-confirmed:mi-eg-d'))
    await send(threshold('medium-score-confirmed:mi-eg-e'))
    // 填到模块当天满 30 条：每条换一个事件组，避开「同一桶 1 条」。
    for (let index = 6; index < 30; index += 1) await send(threshold(`provider-surprise-confirmed:mi-eg-${index}`))
    expect(submit).toHaveBeenCalledTimes(30)
    expect(narrowOf(submit.mock.calls[29]![0] as NotificationSubmitRequest)).toBeUndefined()
    // 第 31 条：模块额度已撤，照旧全档提交（只记一条观测，不拦）。
    await send(threshold('provider-surprise-confirmed:mi-eg-31'))
    expect(narrowOf(submit.mock.calls[30]![0] as NotificationSubmitRequest)).toBeUndefined()
  })
})

/**
 * 观测：某条线一天推过 40 条就记一次「你该看一眼」（用户 2026-12-09「只告警不拦截」）。
 *
 * 三条判据：**不拦**（40 条全部 accepted，一条不少）、**一天一模块只记一条**、**换模块各记各的**。
 * 它发生在投递**之后**，所以永远不可能把某条收窄或挡掉——这也正是「撤额度」之后还敢留它的理由。
 */
describe('推送量观测：只告警不拦截', () => {
  const accepted = async (): Promise<NotificationSubmitOutcome> => ({ kind: 'accepted', recordId: 'notification-1' } as NotificationSubmitOutcome)

  it('40 条不同触发全部投出，且每个模块只记一条观测', async () => {
    const submit = vi.fn(accepted)
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-12-09T14:15:03.438Z', timeZone: () => 'Asia/Shanghai' })
    const lines: string[] = []
    const original = console.log
    console.log = (line: unknown) => { lines.push(String(line)) }
    try {
      for (let index = 0; index < 45; index += 1) {
        await expect(send(notice({ runId: `mi-ar-${index}`, triggerKey: `signal.news-sentiment.rule-${index}`, moduleId: 'news-sentiment' })))
          .resolves.toEqual({ state: 'pushed' })
      }
    } finally { console.log = original }
    // 一条都没少（撤额度后不挡、不收窄）。
    expect(submit).toHaveBeenCalledTimes(45)
    // 同一天同模块只记一条。
    const anomalies = lines.filter(line => line.includes('mi.push.volume-anomaly') && line.includes('news-sentiment'))
    expect(anomalies).toHaveLength(1)
    const parsed = JSON.parse(anomalies[0]!) as Record<string, unknown>
    expect(parsed).toMatchObject({ moduleId: 'news-sentiment', threshold: 40 })
    expect(Number(parsed.count)).toBeGreaterThanOrEqual(40)
  })

  it('别的模块各自计数：未羊走自己的那条，不共用申猴的「已报过」', async () => {
    const submit = vi.fn(accepted)
    const send = createAnalysisConclusionNotifier({ submit, now: () => '2026-12-09T14:15:03.438Z', timeZone: () => 'Asia/Shanghai' })
    const lines: string[] = []
    const original = console.log
    console.log = (line: unknown) => { lines.push(String(line)) }
    try {
      for (let index = 0; index < 45; index += 1) {
        await send(notice({ runId: `mi-ar-n-${index}`, triggerKey: `signal.news-sentiment.rule-${index}`, moduleId: 'news-sentiment' }))
      }
      for (let index = 0; index < 45; index += 1) {
        await send(notice({ runId: `mi-ar-c-${index}`, triggerKey: `signal.capital.rule-${index}`, moduleId: 'capital' }))
      }
    } finally { console.log = original }
    const modules = lines.filter(line => line.includes('mi.push.volume-anomaly'))
      .map(line => (JSON.parse(line) as { moduleId: string }).moduleId)
    expect(modules.sort()).toEqual(['capital', 'news-sentiment'])
  })
})
