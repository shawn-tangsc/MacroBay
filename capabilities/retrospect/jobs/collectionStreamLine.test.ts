import { afterEach, describe, expect, it } from 'vitest'

import { readHallLines, resetHallStreamLanguageForTests, setHallStreamLanguage } from '@platform/agent-hall'

import { appendCollectionLine } from './collectionStreamLine'

const added = (before: number) => readHallLines().filter((line) => line.seq > before)
const seq = (): number => readHallLines().at(-1)?.seq ?? 0

afterEach(() => {
  resetHallStreamLanguageForTests()
})

describe('采集任务 zsh 例行流水文案（界面定稿）', () => {
  it('英文行逐字：角色/任务/交易所/结果 + 人话原因，失败词只标红一次', () => {
    setHallStreamLanguage('en-US')
    let before = seq()
    appendCollectionLine({
      action: 'tradeReconcile', target: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
      outcome: 'failed', reasonCode: 'rate-limited'
    })
    let lines = added(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      text: 'Horse · Position review · Trade reconcile · OKX · Failed · requests are being rate limited',
      actorKey: 'zodiac-horse', routine: true
    })
    expect(lines[0]?.parts?.filter((part) => part.kind === 'failure').map((part) => part.text))
      .toEqual(['Failed'])

    before = seq()
    appendCollectionLine({ action: 'tradeSync', outcome: 'skipped', reasonCode: 'invalid-payload' })
    lines = added(before)
    expect(lines[0]?.text).toBe('Horse · Position review · Trade sync · Skipped · The task payload is invalid')

    before = seq()
    appendCollectionLine({ action: 'retentionPrune', outcome: 'done', pruned: 5 })
    lines = added(before)
    expect(lines[0]?.text).toBe('Horse · Position review · Retention prune · Succeeded · 5 pruned')

    before = seq()
    appendCollectionLine({ action: 'retentionPrune', outcome: 'failed', reasonCode: 'prune-failed' })
    lines = added(before)
    expect(lines[0]?.text).toBe('Horse · Position review · Retention prune · Failed · The cleanup did not complete')

    before = seq()
    appendCollectionLine({
      action: 'snapshot', target: { 'zh-CN': '币安', 'en-US': 'Binance' },
      outcome: 'failed', reasonCode: 'made-up-code'
    })
    lines = added(before)
    expect(lines[0]?.text).toBe('Horse · Position review · Account snapshot · Binance · Failed · Other reason (made-up-code)')
  })

  it('中文行逐字：连接找不到/无交易所时省略交易所段', () => {
    let before = seq()
    appendCollectionLine({ action: 'tradeSync', outcome: 'skipped', reasonCode: 'connection-not-found' })
    expect(added(before)[0]?.text).toBe('午马 · 持仓复盘 · 交易同步 · 已跳过 · 找不到这条连接')
    before = seq()
    appendCollectionLine({
      action: 'snapshot', target: { 'zh-CN': '币安', 'en-US': 'Binance' },
      outcome: 'done'
    })
    expect(added(before)[0]?.text).toBe('午马 · 持仓复盘 · 账户快照 · 币安 · 已完成')
  })
})
