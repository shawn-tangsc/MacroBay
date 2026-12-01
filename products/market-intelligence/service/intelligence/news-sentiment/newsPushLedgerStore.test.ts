import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createNewsPushLedgerStore, newsPushLedgerPolicy } from './newsPushLedgerStore'

const NOW = '2026-11-06T22:00:00.000Z'

describe('newsPushLedgerStore', () => {
  it('answers "pushed already" for a plain push and for a baseline row alike', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    expect(ledger.has('item-a', NOW)).toBe(false)
    ledger.markPushed({
      itemId: 'item-a',
      storyKey: 'story:2026-11-06:item-a',
      eventTypeId: 'market-intelligence.sentiment.alert',
      pushedAt: '2026-11-06T22:00:00.000Z'
    })
    ledger.markBaseline(['item-b'], '2026-11-06T22:00:00.000Z')
    // 账本闸只有一种读法：`item_id` 存在即视为推过，不区分基线行与真实推送。
    expect(ledger.has('item-a', NOW)).toBe(true)
    expect(ledger.has('item-b', NOW)).toBe(true)
    expect(ledger.count()).toBe(2)
  })

  it('is idempotent: reopening the outlet writes each baseline row once', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    const ids = ['item-a', 'item-b', 'item-c']
    expect(ledger.markBaseline(ids, '2026-11-06T22:00:00.000Z')).toBe(3)
    expect(ledger.markBaseline(ids, '2026-11-06T23:00:00.000Z')).toBe(0)
    expect(ledger.count()).toBe(3)
  })

  it('writes the watermark and the baseline in the same call, and never resets the ledger', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    expect(ledger.readWatermark()).toBeUndefined()
    expect(ledger.enableOutlet({ at: '2026-11-06T22:00:00.000Z', baselineItemIds: ['old-a', 'old-b'] })).toEqual({
      baselineWritten: 2
    })
    expect(ledger.readWatermark()).toBe('2026-11-06T22:00:00.000Z')
    expect(ledger.count()).toBe(2)

    // 关掉再打开：水位换到新的一刻，账本（含基线行）一行不少。
    ledger.enableOutlet({ at: '2026-11-06T23:30:00.000Z', baselineItemIds: ['old-a'] })
    expect(ledger.readWatermark()).toBe('2026-11-06T23:30:00.000Z')
    expect(ledger.count()).toBe(2)
  })

  it('records a rescore of an already pushed item as no change', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.markPushed({
      itemId: 'item-a',
      storyKey: 'story:2026-11-06:item-a',
      eventTypeId: 'market-intelligence.sentiment.alert',
      pushedAt: '2026-11-06T22:00:00.000Z'
    })
    ledger.markPushed({
      itemId: 'item-a',
      storyKey: 'story:2026-11-06:item-z',
      eventTypeId: 'market-intelligence.sentiment.alert',
      pushedAt: '2026-11-07T02:00:00.000Z'
    })
    expect(ledger.count()).toBe(1)
  })

  it('holds an in-flight item, then lets it retry once the pending window expires', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.markPending({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
    // 在途：不许重推（读者会收到两份）。
    expect(ledger.has('item-a', '2026-11-06T22:05:00.000Z')).toBe(true)
    // 过了时限：当成「未知」放行重试——一次崩溃不该让这条永久静音。
    const later = new Date(Date.parse(NOW) + newsPushLedgerPolicy.pendingTimeoutMs + 1_000).toISOString()
    expect(ledger.has('item-a', later)).toBe(false)
    expect(ledger.statusOf('item-a')).toMatchObject({ status: 'pending', reasonCode: null })
  })

  it('does not treat a handed-off row as retryable, and never lets a later attempt overwrite it', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.markPending({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
    ledger.markHandedOff({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', at: NOW, reasonCode: 'submit-merged' })
    // 平台接管了：不重推（再推一次就是打扰一个已经被合并掉的条目），原因码留着可排障。
    expect(ledger.has('item-a', NOW)).toBe(true)
    expect(ledger.statusOf('item-a')).toMatchObject({ status: 'handed-off', reasonCode: 'submit-merged' })
    // 后来的 pending / failed 都不许把它降级成可重试。
    ledger.markPending({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
    ledger.markFailed({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', at: NOW, reasonCode: 'x' })
    expect(ledger.statusOf('item-a')?.status).toBe('handed-off')
    expect(ledger.has('item-a', NOW)).toBe(true)
  })

  it('lets a failed item retry, and never resurrects a delivered one', () => {
    const ledger = createNewsPushLedgerStore(':memory:')
    ledger.markPending({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
    ledger.markFailed({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', at: NOW, reasonCode: 'submit-daily-limit-reached' })
    // 明确失败 → 放行重试，原因码留在行上。
    expect(ledger.has('item-a', NOW)).toBe(false)
    expect(ledger.statusOf('item-a')).toMatchObject({ status: 'failed', reasonCode: 'submit-daily-limit-reached' })

    ledger.markDelivered({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
    expect(ledger.has('item-a', '2030-01-01T00:00:00.000Z')).toBe(true)
    // 已经推过的那一行不许被后来的 pending / failed 覆盖。
    ledger.markPending({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
    ledger.markFailed({ itemId: 'item-a', storyKey: 'story:a', eventTypeId: 'market-intelligence.sentiment.alert', at: NOW, reasonCode: 'x' })
    expect(ledger.statusOf('item-a')?.status).toBe('pushed')
  })

  it('reads an old-shaped database in place: old rows stay "pushed", no table is dropped', () => {
    // 回归：这一版之前写的库只有四列。迁移只加两列（status 默认 pushed），旧行按原本的意思读。
    const dir = mkdtempSync(join(tmpdir(), 'ledger-migrate-'))
    const file = join(dir, 'ledger.sqlite')
    try {
      const legacy = new DatabaseSync(file)
      legacy.exec(`
        create table news_push_ledger (
          item_id text primary key,
          story_key text,
          event_type_id text not null,
          pushed_at text not null
        );
        create table news_push_watermark (id text primary key check (id = 'outlet'), enabled_at text not null);
      `)
      legacy.prepare('insert into news_push_ledger (item_id, story_key, event_type_id, pushed_at) values (?, ?, ?, ?)')
        .run('old-a', 'story:old', 'market-intelligence.sentiment.alert', '2026-11-20T00:00:00.000Z')
      legacy.close()

      const ledger = createNewsPushLedgerStore(file)
      expect(ledger.has('old-a', '2030-01-01T00:00:00.000Z')).toBe(true)
      expect(ledger.statusOf('old-a')).toMatchObject({ status: 'pushed', reasonCode: null, at: '2026-11-20T00:00:00.000Z' })
      expect(ledger.count()).toBe(1)
      // 迁移之后新写入照常走四态。
      ledger.markPending({ itemId: 'new-a', storyKey: 'story:new', eventTypeId: 'market-intelligence.sentiment.alert', pushedAt: NOW })
      expect(ledger.statusOf('new-a')?.status).toBe('pending')
      ledger.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
