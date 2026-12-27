import { describe, expect, it } from 'vitest'

import {
  normalizeSourcePack,
  sourcePackHandoffTextOf,
  sourcePackOfPayload,
  sourcePackOfSteps
} from './postSourcePack'

describe('§9.36.2 原文/素材包 sourcePack v1', () => {
  it('结构归一：键全在、缺为 null、原文不截断、多余键丢掉；状态自由值落 failed/unknown 不冒充理由', () => {
    const long = '原'.repeat(50_000)
    const pack = normalizeSourcePack({
      version: 1,
      extra: 'drop',
      items: [
        {
          ref: 'news:n1', kind: 'article', title: '标题', url: 'https://e/x', publishedAt: '2026-12-25T00:00:00Z',
          fetchedAt: '2026-12-26T01:00:00Z', expiresAt: null, status: 'ok', reason: null, content: long,
          data: { a: 1 }, extra: 'drop'
        },
        { ref: 'reading:r1', kind: 'reading', status: 'ok', fetchedAt: '2026-12-26T01:00:00Z', data: { value: 1 } },
        { ref: 'bad-status', kind: 'link', status: 'whatever', reason: 'human words', title: null },
        { ref: '', kind: 'link', status: 'ok' },
        { ref: 'bad-kind', kind: 'video', status: 'ok' }
      ]
    })
    expect(pack?.version).toBe(1)
    expect(pack?.items).toHaveLength(3)
    expect(pack?.items[0]).toEqual({
      ref: 'news:n1', kind: 'article', title: '标题', url: 'https://e/x', publishedAt: '2026-12-25T00:00:00Z',
      fetchedAt: '2026-12-26T01:00:00Z', expiresAt: null, status: 'ok', reason: null, content: long,
      data: { a: 1 }
    })
    expect(pack?.items[0]?.content?.length).toBe(50_000)
    expect(pack?.items[1]).toEqual({
      ref: 'reading:r1', kind: 'reading', title: null, url: null, publishedAt: null,
      fetchedAt: '2026-12-26T01:00:00Z', expiresAt: null, status: 'ok', reason: null, content: null,
      data: { value: 1 }
    })
    expect(pack?.items[2]).toMatchObject({ status: 'failed', reason: 'unknown' })
  })

  it('不是包形状返回 null（不伪造空包）', () => {
    expect(normalizeSourcePack(undefined)).toBeNull()
    expect(normalizeSourcePack(null)).toBeNull()
    expect(normalizeSourcePack('x')).toBeNull()
    expect(normalizeSourcePack({ version: 1 })).toBeNull()
    expect(normalizeSourcePack({ version: 1, items: [] })).toEqual({ version: 1, items: [] })
  })

  it('双版：新三棒读「初判」步、旧 8 棒读「素材单」步；其它棒/无包返回 undefined（旧 8 初判不误读）', () => {
    const pack = { version: 1, items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '全文' }] }
    expect(sourcePackOfSteps([
      { name: '初判', fields: { sourcePack: pack } },
      { name: '素材单', fields: { sourcePack: pack } },
      { name: '三候选', fields: { sourcePack: pack } }
    ])?.items[0]?.content).toBe('全文')
    expect(sourcePackOfSteps([{ name: '初判', fields: { sourcePack: pack } }], 'three-step')?.items[0]?.content).toBe('全文')
    // 旧 8 棒新单的初判字段表并集里 sourcePack 恒 null；按 legacy 只认素材单。
    expect(sourcePackOfSteps([{ name: '初判', fields: { sourcePack: pack } }], 'legacy-8')).toBeUndefined()
    expect(sourcePackOfSteps([{ name: '初判', fields: { verdict: '能', sourcePack: null } }])).toBeUndefined()
    expect(sourcePackOfSteps([{ name: '素材单', fields: { materialSheet: {} } }])).toBeUndefined()
    expect(sourcePackOfPayload({ materialSheet: {} })).toBeUndefined()
    expect(sourcePackOfPayload({ sourcePack: pack })?.items).toHaveLength(1)
  })

  it('交接块：ok 给全文/读数不截断，失败/过期只给 ref+status+reason，不给正文', () => {
    const long = '证'.repeat(20_000)
    const pack = normalizeSourcePack({
      version: 1,
      items: [
        { ref: 'news:ok', kind: 'article', status: 'ok', content: long },
        { ref: 'news:bad', kind: 'article', status: 'failed', reason: 'timeout', content: '不应出现', data: { secret: 1 } },
        { ref: 'reading:r1', kind: 'reading', status: 'stale', reason: 'validity-window-passed', content: '旧读数', data: { value: 1 } }
      ]
    })!
    const text = sourcePackHandoffTextOf(pack)
    expect(text).toContain(long)
    expect(text).toContain('ref=news:bad')
    expect(text).toContain('status=failed')
    expect(text).toContain('reason=timeout')
    expect(text).not.toContain('不应出现')
    expect(text).not.toContain('"secret"')
    expect(text).not.toContain('旧读数')
    expect(text).toContain('不重试')
  })

  it('§9.45.4 sourcePack 新增 analysis-evidence kind 与固定证据失败 reason；旧 kind/旧记录不变', () => {
    const pack = normalizeSourcePack({
      version: 1,
      items: [
        { ref: 'analysis-run:mi-ar-1', kind: 'analysis-evidence', status: 'ok', content: '证据全文', data: { facts: [1] } },
        { ref: 'analysis-run:missing', kind: 'analysis-evidence', status: 'unavailable', reason: 'snapshot-missing' },
        { ref: 'analysis-run:mismatch', kind: 'analysis-evidence', status: 'failed', reason: 'snapshot-hash-mismatch' },
        { ref: 'analysis-run:archive', kind: 'analysis-evidence', status: 'unavailable', reason: 'archive-unavailable' },
        { ref: 'news:n1', kind: 'article', status: 'ok', content: '旧新闻原样' }
      ]
    })
    expect(pack?.items.map((item) => [item.kind, item.status, item.reason])).toEqual([
      ['analysis-evidence', 'ok', null],
      ['analysis-evidence', 'unavailable', 'snapshot-missing'],
      ['analysis-evidence', 'failed', 'snapshot-hash-mismatch'],
      ['analysis-evidence', 'unavailable', 'archive-unavailable'],
      ['article', 'ok', null]
    ])
    expect(pack?.items[0]?.content).toBe('证据全文')
    expect(pack?.items[0]?.data).toEqual({ facts: [1] })
    expect(sourcePackHandoffTextOf(pack!)).toContain('analysis-evidence')
  })

  it('抓取时未过期、handoff 读时已过 expiresAt → 交接块标 stale（validity-window-passed），不给正文', () => {
    const pack = normalizeSourcePack({
      version: 1,
      items: [{ ref: 'news:old', kind: 'article', status: 'ok', expiresAt: '2026-12-26T00:00:00Z', content: '不应出现' }]
    })!
    const text = sourcePackHandoffTextOf(pack, { nowMs: Date.parse('2026-12-26T01:00:00Z') })
    expect(text).toContain('status=stale')
    expect(text).toContain('reason=validity-window-passed')
    expect(text).not.toContain('不应出现')
  })
})
