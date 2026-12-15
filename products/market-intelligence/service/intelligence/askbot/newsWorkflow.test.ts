import { describe, expect, it, vi } from 'vitest'

import type { AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import {
  NEWS_DIGEST_BOT,
  NEWS_FETCH_BOT,
  createNewsWorkflow,
  digestGoalOf,
  fetchGoalOf,
  parseLabelled,
  reviewGoalOf
} from './newsWorkflow'

const 原文包 = [
  '原文来源：article',
  '正文摘录：贝莱德的比特币 ETF 申报文件把量子计算风险列为威胁。',
  '引句：',
  '- The filing lists quantum computing as a risk.',
  '可用读数：',
  '- BTC 现货 ETF 5 日净流入=-11.6 亿美元（2026-12-10T00:00:00.000Z）',
  '拿不到的原因：none'
].join('\n')

const 草稿 = [
  '事实：贝莱德在 ETF 申报里把量子计算列为风险。',
  '引句：The filing lists quantum computing as a risk.',
  '方向：偏空',
  '强度：3',
  '重要性：4',
  '市场影响：是',
  '谁最关心：现货 ETF 持有者',
  '结论：偏空：ETF 申报把量子风险摆上台面。',
  '值得深读：是 — 需要看申报原文与资金流'
].join('\n')

const 定稿 = [
  '影响：影响 BTC 现货 ETF 的资金叙事，一天内可见。',
  '印证：BTC 现货 ETF 5 日净流入为负。',
  '失效：ETF 转为连续净流入，这个判断不成立。'
].join('\n')

function contextOf(input: Readonly<{
  fetched?: Readonly<{ ok: true; text: string; status: 'ok' }> | Readonly<{ ok: false; code: string }>
  digested?: Readonly<{ ok: true; text: string; status: 'ok' }> | Readonly<{ ok: false; code: string }>
  reviewed?: Readonly<{ text: string; status: 'ok' | 'empty' | 'timeout' | 'failed' }>
}>): { context: AskBotWorkflowContext; calls: string[]; askInputs: string[]; failures: string[] } {
  const calls: string[] = []
  const askInputs: string[] = []
  const failures: string[] = []
  const context = {
    requestKey: 'req-1',
    botName: '申猴 · 情报黑市',
    goal: 'itemId: item-binance-square-news:1\nurl: https://example.com/a\ntitle: 贝莱德 ETF 申报把量子计算风险列为威胁',
    caller: { botId: 'zodiac-monkey' },
    ask: async (text: string) => {
      askInputs.push(text)
      return 'ignored'
    },
    askWithStatus: async (text: string) => {
      askInputs.push(text)
      return input.reviewed ?? { text: 定稿, status: 'ok' as const }
    },
    askOther: async ({ botName }: Readonly<{ botName: string; goal: string }>) => {
      calls.push(botName)
      if (botName === NEWS_FETCH_BOT) return input.fetched ?? { ok: true as const, text: 原文包, status: 'ok' as const }
      return input.digested ?? { ok: true as const, text: 草稿, status: 'ok' as const }
    },
    deliver: async () => ({ ok: true as const }),
    reportFailure: async ({ code }: Readonly<{ code: string; detail?: string }>) => {
      failures.push(code)
      return { ok: true as const }
    }
  } as unknown as AskBotWorkflowContext
  return { context, calls, askInputs, failures }
}

describe('newsWorkflow 四跳', () => {
  it('先取数、再提炼、最后审核，三跳顺序固定', async () => {
    const { context, calls } = contextOf({})
    const result = await createNewsWorkflow()(context)
    expect(calls).toEqual([NEWS_FETCH_BOT, NEWS_DIGEST_BOT])
    expect(String(result)).toContain('事实：')
    expect(String(result)).toContain('影响：')
  })

  it('申猴那一跳的输入里不含原文（正文前 80 字一个字都不许出现）', async () => {
    const { context, askInputs } = contextOf({})
    await createNewsWorkflow()(context)
    const reviewInput = askInputs.at(-1) ?? ''
    expect(reviewInput).toContain('草稿')
    expect(reviewInput).not.toContain('正文摘录')
    expect(reviewInput).not.toContain('量子计算风险列为威胁')
  })

  it('取数那一跳失败 → 整单中断，不调用提炼与审核', async () => {
    const { context, calls, askInputs, failures } = contextOf({
      fetched: { ok: false, code: 'timeout' }
    })
    const result = await createNewsWorkflow()(context)
    expect(result).toBeUndefined()
    expect(calls).toEqual([NEWS_FETCH_BOT])
    expect(askInputs).toEqual([])
    expect(failures).toEqual(['news-fetch-failed'])
  })

  it('提炼那一跳回空 → 中断，不写半份稿', async () => {
    const { context, calls, askInputs, failures } = contextOf({
      digested: { ok: true, text: '   ', status: 'ok' }
    })
    const result = await createNewsWorkflow()(context)
    expect(result).toBeUndefined()
    expect(calls).toEqual([NEWS_FETCH_BOT, NEWS_DIGEST_BOT])
    expect(askInputs).toEqual([])
    expect(failures).toEqual(['news-digest-empty'])
  })

  it('审核超时 → 报 news-review-timeout', async () => {
    const { context, failures } = contextOf({ reviewed: { text: '', status: 'timeout' } })
    const result = await createNewsWorkflow()(context)
    expect(result).toBeUndefined()
    expect(failures).toEqual(['news-review-timeout'])
  })

  it('三段题面都只要标签行，不要求 JSON', () => {
    for (const text of [fetchGoalOf('x'), digestGoalOf('x'), reviewGoalOf('x')]) {
      expect(text).not.toContain('JSON')
      expect(text).not.toContain('{')
    }
  })
})

describe('parseLabelled', () => {
  it('按标签切段，并把续行归到当前标签', () => {
    const parsed = parseLabelled(原文包, ['原文来源', '引句', '可用读数'])
    expect(parsed['原文来源']).toBe('article')
    expect(parsed['引句']).toContain('quantum computing')
    expect(parsed['可用读数']).toContain('5 日净流入')
  })

  it('标签缺失时给空串，不抛错', () => {
    expect(parseLabelled('随便一段话', ['事实'])).toEqual({})
  })
})
