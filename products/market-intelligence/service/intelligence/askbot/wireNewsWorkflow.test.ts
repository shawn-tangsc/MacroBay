import { describe, expect, it, vi } from 'vitest'

import { createMonkeyNewsWorkStore } from '../monkey-work/monkeyNewsWorkStore'
import { wireNewsWorkflow, itemIdOf } from './wireNewsWorkflow'
import { parseLabelled } from './newsWorkflow'

/**
 * 申猴新闻链的装配（Chief 2026-12-11 派）：注册 `news` + 每单写一行 `monkey_news_work`。
 *
 * 钉三件：能从注册表取到该 workflow；成功一单写一行且三段产出齐全；任一跳失败只写
 * `failed + failure_code`、正文列留空。
 */
const 原文包 = ['原文来源：https://example.com/a', '正文摘录：某交易所把 50 枚 BTC 转入新钱包。', '引句：', '- moved 50 BTC', '可用读数：', '- etf-net-flow-usd=-2.92（12-09 00:00）', '拿不到的原因：none'].join('\n')
const 草稿 = ['事实：某交易所把 50 枚 BTC 转入新钱包。', '引句：moved 50 BTC', '方向：偏空', '强度：3', '重要性：3', '市场影响：是', '谁最关心：现货持有者', '结论：偏空：交易所大额转入。', '值得深读：是 — 涉及主流交易所'].join('\n')
const 定稿 = ['影响：影响现货与托管信心，一天内可见。', '印证：ETF 净流出 -2.92%', '失效：若转账被证实为内部归集，判断不成立。'].join('\n')

const runWith = async (input: Readonly<{
  store: ReturnType<typeof createMonkeyNewsWorkStore>
  fetch: { ok: true; text: string } | { ok: false; code: string }
  goal?: string
}>): Promise<{ registered: Map<string, (context: never) => Promise<string | void>>; result: unknown }> => {
  const registered = new Map<string, (context: never) => Promise<string | void>>()
  wireNewsWorkflow({
    register: (name, workflow) => { registered.set(name, workflow as never) },
    dataDir: '/tmp/unused',
    store: input.store
  })
  const workflow = registered.get('news')!
  const reportFailure = vi.fn(async () => undefined)
  let hops = 0
  const result = await workflow({
    requestKey: 'r1', botName: '申猴', goal: input.goal ?? '解读这条新闻 itemId：item-1',
    caller: { botId: 'b1' },
    ask: vi.fn(), askWithStatus: vi.fn(async () => ({ status: 'ok', text: 定稿 })),
    askOther: vi.fn(async () => {
      // 第一跳（青尾）给原文包，第二跳（墨尾）给草稿——按调用顺序分派。
      hops += 1
      return hops === 1 ? input.fetch : { ok: true, text: 草稿 }
    }) as never,
    reportFailure
  } as never)
  return { registered, result }
}

describe('申猴新闻链装配', () => {
  it('registers a news workflow and writes one published row with all three segments', async () => {
    const store = createMonkeyNewsWorkStore(':memory:')
    const { registered } = await runWith({ store, fetch: { ok: true, text: 原文包 } })
    expect(registered.has('news')).toBe(true)
    const row = store.getByRun('askbot:r1')!
    expect(row.status).toBe('published')
    expect(row.paragraphsState).toBe('published')
    expect(row.itemId).toBe('item-1')
    expect(row.audienceTag).toBe('现货持有者')
    expect(row.conclusion).toContain('偏空')
    const paragraphs = JSON.parse(row.paragraphsJson!) as Record<string, string>
    // 三段产出各自留档：看得出哪一段是谁做的。
    expect(paragraphs.fetch).toBe(原文包)
    expect(paragraphs.digest).toBe(草稿)
    expect(paragraphs.review).toBe(定稿)
    expect(row.modelCalls).toBe(3)
  })

  it('writes failed + failure_code and no half-written body when a hop fails', async () => {
    const store = createMonkeyNewsWorkStore(':memory:')
    await runWith({ store, fetch: { ok: false, code: 'timeout' } })
    const row = store.getByRun('askbot:r1')!
    expect(row.status).toBe('failed')
    expect(row.failureCode).toBe('news-fetch-failed')
    expect(row.paragraphsState).toBe('no-output')
    expect(row.paragraphsJson ?? '').toBe('')
  })

  it('takes the item id from the ask text and returns undefined when it is missing', () => {
    expect(itemIdOf('解读 itemId：item-9 这条')).toBe('item-9')
    expect(itemIdOf('解读这条新闻')).toBeUndefined()
  })

  it('parses labelled text without demanding JSON, and treats a missing label as absent', () => {
    const parsed = parseLabelled('影响：影响现货。\n失效：若归集则不成立。', ['影响', '印证', '失效'])
    expect(parsed['影响']).toContain('影响现货')
    expect(parsed['印证']).toBeUndefined()
  })
})
