import { describe, expect, it } from 'vitest'

import { broadcastSummaryLineOf, failedReasonLineOf, hallSecondLineOf, HALL_SECOND_LINE_MAX } from './zodiacHallCardLines'

/**
 * 播报行那一条「期次 · 发布日 · 摘要」（Chief 2026-12-11）。
 *
 * 三条槽位各缺各不印；**缺摘要整行不渲染**；普通行（没有期次/发布日）不归这里，走原来的摘要行。
 * 渲染侧只做槽位与分隔符，不往句子里加任何词——句子归写侧的 `payload.summary`。
 */
const BROADCAST_PARAMS = Object.freeze({
  trigger: 'calendar-broadcast',
  object: 'CPI 年率 · 美国',
  period: '2026-11 期',
  releasedOn: '12-10 发布'
})

const SUMMARY = '预期 3.7% · 待公布'
const row = (
  titleParams: Record<string, unknown> = BROADCAST_PARAMS,
  summary: string | null = SUMMARY
): { titleParams: Record<string, unknown>; summary?: string } => ({
  titleParams,
  ...(summary === null ? {} : { summary })
})

describe('播报行摘要位：{period} · {releasedOn} · {summary}', () => {
  it('三槽齐全 → 一条数据行，顺序固定', () => {
    expect(broadcastSummaryLineOf(row())).toBe('2026-11 期 · 12-10 发布 · 预期 3.7% · 待公布')
  })

  it('缺期次：不印空槽，不是留一个「·」占位', () => {
    const { period: _period, ...withoutPeriod } = BROADCAST_PARAMS
    expect(broadcastSummaryLineOf(row(withoutPeriod))).toBe('12-10 发布 · 预期 3.7% · 待公布')
  })

  it('缺发布日：期次与摘要照印，中间只留一个分隔符', () => {
    const { releasedOn: _releasedOn, ...withoutReleasedOn } = BROADCAST_PARAMS
    expect(broadcastSummaryLineOf(row(withoutReleasedOn))).toBe('2026-11 期 · 预期 3.7% · 待公布')
  })

  it('缺摘要：整行不渲染（期次与发布日也不单独成行）', () => {
    expect(broadcastSummaryLineOf(row(BROADCAST_PARAMS, null))).toBeNull()
    expect(broadcastSummaryLineOf(row(BROADCAST_PARAMS, '   '))).toBeNull()
  })

  it('普通行（没有期次/发布日）→ null，普通摘要行接管，不另起一条', () => {
    expect(broadcastSummaryLineOf(row({ trigger: 'calendar-broadcast', object: 'CPI 年率' }))).toBeNull()
  })

  it('参数全是空白：不算播报行，交回普通摘要行，不印连续分隔符', () => {
    expect(broadcastSummaryLineOf(row({ ...BROADCAST_PARAMS, period: '  ', releasedOn: '' }))).toBeNull()
  })
})

describe('失败行第二行的原因（用户 2026-12-13 真机：只有对象、没有原因）', () => {
  const UNRECORDED = '未记录原因'

  it('① failed 行带上人话原因，且不印内部码', () => {
    const line = failedReasonLineOf({
      status: 'failed',
      payload: { detail: '建群失败：create-room-refused: bot/refused · Another group chat is already called "巳蛇 · 生成帖子 · 某帖"' },
      unrecordedText: UNRECORDED
    })
    expect(line).toContain('建群失败')
    expect(line).toContain('Another group chat is already called')
    for (const code of ['create-room-refused', 'bot/refused', 'requestKey', 'runId']) {
      expect(line).not.toContain(code)
    }
  })

  it('② 长原因不再截断：整句原样给（用户 2026-12-14：原因截了就永远读不到）', () => {
    const detail = '审正文连续 2 轮打回，仍未通过（审稿人：巳蛇 · 新闻编辑部）'
    const line = failedReasonLineOf({ status: 'failed', payload: { detail }, unrecordedText: UNRECORDED })
    expect(line).toBe(detail)
    expect(line).not.toContain('…')
    expect(line).not.toContain('\n')
  })

  it('②b 第二行拆两段：长对象 + 短原因 → 对象被压、原因完整且不带省略号', () => {
    const reason = '审正文连续 2 轮打回，仍未通过（审稿人：巳蛇 · 新闻编辑部）'
    const line = hallSecondLineOf({
      object: '关于〈US Leveraged Chip ETFs Repeat Korea\u2019s $12 Billion Wipeout〉的帖子',
      reason
    })
    expect(line.objectClipped).toBe(true)
    expect(line.object.endsWith('…')).toBe(true)
    // 原因永远是原文：一字不少、不带省略号、以句末「）」收尾。
    expect(line.reason).toBe(reason)
    expect(line.reason).not.toContain('…')
    expect(line.reason.endsWith('）')).toBe(true)
  })

  it('②c 短对象 + 长原因：对象不压，原因优先占满一行', () => {
    const reason = '审正文连续 2 轮打回，仍未通过（审稿人：巳蛇 · 新闻编辑部）；最后一次发言：这一版还是不行，需要重写第二段'
    const line = hallSecondLineOf({ object: '关于〈某新闻〉的帖子', reason })
    expect(line.objectClipped).toBe(false)
    expect(line.reason).toBe(reason)
    expect([...line.reason].length).toBeGreaterThan(HALL_SECOND_LINE_MAX / 2)
  })

  it('②d 实在放不下：丢掉对象，原因独占第二行（绝不压原因）', () => {
    const reason = '审正文连续 2 轮打回，仍未通过（审稿人：巳蛇 · 新闻编辑部）'
    const line = hallSecondLineOf({ object: '关于〈某新闻〉的帖子', reason })
    const long = hallSecondLineOf({ object: `${'关于〈某个特别长的标题〉的帖子'.repeat(6)}`, reason })
    expect(line.object).toBe('关于〈某新闻〉的帖子')
    expect(long.reason).toBe(reason)
    expect(long.object === '' || long.objectClipped).toBe(true)
  })

  it('②e 没有原因就不是失败行：对象原样给，不拆段', () => {
    expect(hallSecondLineOf({ object: '关于〈某新闻〉的帖子', reason: '' })).toEqual({
      object: '关于〈某新闻〉的帖子', objectClipped: false, reason: ''
    })
  })

  it('③ 成功行与进行中行不出现原因（逐字不变）', () => {
    expect(failedReasonLineOf({ status: 'succeeded', payload: { detail: '已完成' }, unrecordedText: UNRECORDED })).toBe('')
    expect(failedReasonLineOf({ status: 'running', payload: { detail: '还在跑 · 第 1 轮' }, unrecordedText: UNRECORDED })).toBe('')
  })

  it('④ 读不到 payload、或只剩英文码：写「未记录原因」，不空着也不印码', () => {
    expect(failedReasonLineOf({ status: 'failed', unrecordedText: UNRECORDED })).toBe(UNRECORDED)
    expect(failedReasonLineOf({ status: 'failed', payload: { detail: 'draft-rejected: no-draft' }, unrecordedText: UNRECORDED })).toBe(UNRECORDED)
  })
})
