import { describe, expect, it } from 'vitest'

import { receiptItemsOf, receiptSnapshotOfStep, stepNamedOf } from './postGenerationTraceFields'

/**
 * 契约 §4.2（架构师 2026-12-14 定）：`payload.receipt` 六键顶层快照，从**步名＝正文**那一棒的
 * `fields.回执` 取；没有正文步 → `null`；有正文步没交 → 六键全 `null`。
 *
 * 七条验收照文档那张表，一条不落。
 */
const RECEIPT_TEXT = [
  '爆点：法院按下暂停键',
  '判断：钱短期拿不回来',
  '依据：法院文件＋清算人公告',
  '反证：清算人还没说赔付时间',
  '失效条件：1 月 6 日初步调查结果推翻',
  '身份：钱卡在交易所的人'
].join('\n')

describe('payload.receipt：六键快照（契约 §4.2）', () => {
  it('① 回执是六项文本 → 六键逐字相等', () => {
    expect(receiptItemsOf(RECEIPT_TEXT)).toEqual({
      爆点: '法院按下暂停键',
      判断: '钱短期拿不回来',
      依据: '法院文件＋清算人公告',
      反证: '清算人还没说赔付时间',
      失效条件: '1 月 6 日初步调查结果推翻',
      身份: '钱卡在交易所的人'
    })
  })

  it('② 回执是对象 → 缺一键 null，其余不受影响', () => {
    const snapshot = receiptItemsOf({ 爆点: '法院按下暂停键', 判断: '钱短期拿不回来', 身份: '钱卡在交易所的人' })
    expect(snapshot.爆点).toBe('法院按下暂停键')
    expect(snapshot.判断).toBe('钱短期拿不回来')
    expect(snapshot.身份).toBe('钱卡在交易所的人')
    expect(snapshot.依据).toBeNull()
    expect(snapshot.反证).toBeNull()
    expect(snapshot.失效条件).toBeNull()
  })

  it('③ 回执缺席但 content 里有【回执】段 → 回落拆出六项', () => {
    const data = `【正文】\n麻了，正文一段。\n\n【回执】\n${RECEIPT_TEXT}`
    const snapshot = receiptSnapshotOfStep({ data })
    expect(snapshot).toMatchObject({ 爆点: '法院按下暂停键', 身份: '钱卡在交易所的人' })
    expect(snapshot!.依据).toBe('法院文件＋清算人公告')
  })

  it('④ 完全没有回执 → 六键全 null（不是整块 null）', () => {
    const snapshot = receiptSnapshotOfStep({ data: '【正文】\n只有正文，没有回执。', fields: {} })
    expect(snapshot).not.toBeNull()
    expect(Object.keys(snapshot!)).toEqual(['爆点', '判断', '依据', '反证', '失效条件', '身份'])
    expect(Object.values(snapshot!)).toEqual([null, null, null, null, null, null])
  })

  it('⑤ 没有正文步 → receipt === null（驳回/早停）', () => {
    expect(receiptSnapshotOfStep(undefined)).toBeNull()
  })

  it('⑥ 正文步落在 7 以外的 index 也取到（按步名，不按序号）', () => {
    // 反向证据：把「正文」写在第 4 格（index 2）——按序号取 7 会落空，按步名取照拿。
    const steps = [
      { index: 0, name: '初判', data: '初判：能' },
      { index: 1, name: '素材单', data: '素材单：…' },
      { index: 2, name: '正文', data: '【正文】\n正文。', fields: { 正文: '正文。', 回执: RECEIPT_TEXT } },
      { index: 10, name: '审标题', data: '【审标题】\n结论：过' }
    ]
    // payload 与用例走**同一个**取步函数：把它改成按 index 7 取，这条就红。
    expect(receiptSnapshotOfStep(stepNamedOf(steps, '正文'))).toMatchObject({ 爆点: '法院按下暂停键' })
    expect(stepNamedOf(steps, '正文')?.index).toBe(2)
    expect(steps.find((candidate) => candidate.index === 7)).toBeUndefined()
  })

  it('⑦ 老行没有 receipt 键 → 读侧就是「字段未落」（undefined，而不是六键全 null）', () => {
    const oldRow: Record<string, unknown> = { kind: 'post-generation', steps: [{ index: 7, name: '正文', data: 'x' }] }
    expect('receipt' in oldRow).toBe(false)
    // 新单一定会写这个键（哪怕值是 null）：两者不许混。
    const newRow = { receipt: receiptSnapshotOfStep(undefined) }
    expect('receipt' in newRow).toBe(true)
    expect(newRow.receipt).toBeNull()
  })

  it('整行「｜」分隔的回执也认（模型写成一整行时）', () => {
    const oneLine = '爆点：法院按下暂停键｜判断：钱短期拿不回来｜依据：法院文件｜反证：还没说赔付时间｜失效条件：1 月 6 日结果｜身份：钱卡在交易所的人'
    expect(receiptItemsOf(oneLine)).toMatchObject({ 爆点: '法院按下暂停键', 失效条件: '1 月 6 日结果' })
  })
})
