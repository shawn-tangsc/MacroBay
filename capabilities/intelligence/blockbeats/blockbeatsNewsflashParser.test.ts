import { describe, expect, it, vi } from 'vitest'

import type { IntelligenceSourceConfig } from '@capabilities/data-sources'
import {
  BLOCKBEATS_NEWSFLASH_PARSER_VERSION,
  blockbeatsNewsflashToRawRecords,
  buildBlockbeatsNewsflashUrl,
  cleanBlockbeatsHtml,
  normalizeBlockbeatsUrl,
  parseBlockbeatsCreateTimeUtc,
  parseBlockbeatsNewsflashResponse
} from './blockbeatsNewsflashParser'
import { createBlockbeatsNewsflashAdapter } from './blockbeatsNewsflashAdapter'

const NOW = new Date('2026-12-27T10:00:00.000Z')
const AT_LOCAL = '2026-12-27 17:30:00' // UTC 09:30 (within 6h)
const EMPTY_CONFIG = {
  sourceId: 'blockbeats-newsflash',
  adapterType: 'rest-api-poller',
  category: 'mainstream-news',
  adapterConfig: {
    endpointUrl: 'https://api-pro.theblockbeats.info/v1/newsflash',
    language: 'cn', pageSize: 50, maxAgeDays: 0.25, maxResponseChars: 1_000_000
  }
} as unknown as IntelligenceSourceConfig

function response(items: unknown[], status = 0): string {
  return JSON.stringify({ status, data: items })
}

describe('BlockBeats 快讯解析与清洗（r59）', () => {
  it('cleans script/style/tags/entities into plain text without leaking HTML', () => {
    expect(cleanBlockbeatsHtml('<p>Hello <script>alert(1)</script><b>world</b> &amp; &lt;tag&gt; &#39;ok&#39;</p>'))
      .toBe("Hello world & <tag> 'ok'")
    expect(cleanBlockbeatsHtml('<style>.x{color:red}</style><div>第一段</div><div>第二段</div>')).toBe('第一段\n第二段')
    expect(cleanBlockbeatsHtml(null)).toBe('')
  })

  it('parses create_time as UTC+8 across day/month/leap-year and rejects invalid dates', () => {
    expect(parseBlockbeatsCreateTimeUtc('2026-12-27 17:30:00')).toEqual({
      iso: '2026-12-27T09:30:00.000Z', raw: '2026-12-27 17:30:00'
    })
    expect(parseBlockbeatsCreateTimeUtc('2026-03-01 00:30:00')?.iso).toBe('2026-02-28T16:30:00.000Z')
    expect(parseBlockbeatsCreateTimeUtc('2024-02-29 23:59:59')?.iso).toBe('2024-02-29T15:59:59.000Z')
    expect(parseBlockbeatsCreateTimeUtc('2026-02-30 10:00:00')).toBeUndefined()
    expect(parseBlockbeatsCreateTimeUtc('2026-12-27T09:30:00Z')?.iso).toBe('2026-12-27T09:30:00.000Z')
    expect(parseBlockbeatsCreateTimeUtc('2026-12-27T17:30:00+08:00')?.iso).toBe('2026-12-27T09:30:00.000Z')
    expect(parseBlockbeatsCreateTimeUtc('not-a-time')).toBeUndefined()
    expect(parseBlockbeatsCreateTimeUtc(123456)).toBeUndefined()
  })

  it('maps fields, filters the 6h window, drops invalid rows, keeps type without filtering, and builds stable dedupe keys', () => {
    const body = response([
      {
        id: 1001, title: '快讯 A', content: '<p>正文 A &amp; B</p><script>x</script>',
        create_time: AT_LOCAL, link: 'https://www.theblockbeats.info/news/1001?utm_source=x#frag',
        url: 'https://wrong.example/x', pic: 'https://img.example/a.png', type: 'important'
      },
      {
        title: '快讯 B', content: '', create_time: '2026-12-27 17:10:00',
        url: 'https://www.theblockbeats.info/news/1002?utm_medium=foo'
      },
      {
        title: '快讯 C', content: '', create_time: '2026-12-27 16:50:00'
      },
      {
        id: 2000, title: '旧快讯', content: 'old', create_time: '2026-12-26 12:00:00'
      },
      {
        id: 3000, title: '缺时间', content: 'bad'
      }
    ])
    const parsed = parseBlockbeatsNewsflashResponse(body, { now: NOW, maxAgeDays: 0.25 })
    expect(parsed.total).toBe(5)
    expect(parsed.dropped).toBe(1)
    expect(parsed.items).toHaveLength(3)
    const [a, b, c] = parsed.items
    expect(a).toMatchObject({
      id: '1001', externalId: '1001', sourceDedupeKey: 'blockbeats-newsflash:1001',
      title: '快讯 A', summary: '正文 A & B', publishedAt: '2026-12-27T09:30:00.000Z',
      publishedAtRaw: AT_LOCAL, sourceUrl: 'https://www.theblockbeats.info/news/1001?utm_source=x#frag', blockbeatsType: 'important'
    })
    expect(a!.bodyText).toContain('快讯 A')
    expect(a!.pic).toBe('https://img.example/a.png')
    expect(JSON.stringify(a)).not.toContain('script')
    expect(b!.sourceDedupeKey).toMatch(/^blockbeats-newsflash:url:[0-9a-f]+$/)
    expect(b!.externalId).toMatch(/^url:/)
    expect(b!.sourceUrl).toBe('https://www.theblockbeats.info/news/1002?utm_medium=foo')
    expect(b!.summary).toBeUndefined()
    expect(b!.bodyText).toBe('快讯 B')
    expect(c!.sourceDedupeKey).toMatch(/^blockbeats-newsflash:title:[0-9a-f]+$/)
    expect(c!.sourceUrl).toBeUndefined()
    expect(c!.summary).toBeUndefined()

    // 同一 id 重复拉取/标题变化仍同键；URL 规范化去掉 utm/fragment。
    const again = parseBlockbeatsNewsflashResponse(response([
      { id: '1001', title: '快讯 A 改标题', content: 'x', create_time: AT_LOCAL }
    ]), { now: NOW })
    expect(again.items[0]!.sourceDedupeKey).toBe('blockbeats-newsflash:1001')
    expect(normalizeBlockbeatsUrl('https://WWW.Example.com/a/?utm_source=x&a=1#frag')).toBe('https://www.example.com/a?a=1')
    expect(buildBlockbeatsNewsflashUrl({ endpointUrl: 'https://api-pro.theblockbeats.info/v1/newsflash', pageSize: 50, language: 'cn' }))
      .toBe('https://api-pro.theblockbeats.info/v1/newsflash?page=1&size=50&lang=cn')
    expect(buildBlockbeatsNewsflashUrl({ pageSize: 999 })).toContain('size=50')
    expect(buildBlockbeatsNewsflashUrl({ pageSize: 0 })).toContain('size=1')
  })

  it('status=0 data=[] and window-empty are normal empty; bad JSON/status/data/oversize/all invalid fail closed', () => {
    expect(parseBlockbeatsNewsflashResponse(response([]), { now: NOW })).toEqual({ items: [], total: 0, dropped: 0 })
    expect(parseBlockbeatsNewsflashResponse(response([
      { id: 1, title: 'old', create_time: '2026-12-26 12:00:00' }
    ]), { now: NOW })).toEqual({ items: [], total: 1, dropped: 0 })
    expect(() => parseBlockbeatsNewsflashResponse('not-json', { now: NOW })).toThrow('blockbeats-api-invalid-response')
    expect(() => parseBlockbeatsNewsflashResponse(response([], 1), { now: NOW })).toThrow('blockbeats-api-invalid-response')
    expect(() => parseBlockbeatsNewsflashResponse(JSON.stringify({ status: 0, data: { foo: 1 } }), { now: NOW }))
      .toThrow('blockbeats-api-invalid-response')
    expect(() => parseBlockbeatsNewsflashResponse(response([{ id: 1, title: '', create_time: AT_LOCAL }]), { now: NOW }))
      .toThrow('blockbeats-all-items-invalid')
    expect(() => parseBlockbeatsNewsflashResponse(response([{ id: 1, title: 't', create_time: AT_LOCAL }]), { now: NOW, maxResponseChars: 10 }))
      .toThrow('blockbeats-response-too-large')
  })
})

describe('BlockBeats 适配器与原始记录', () => {
  const adapter = createBlockbeatsNewsflashAdapter({ now: () => NOW })

  it('collects exactly one request to the page-1 size-50 lang=cn newsflash URL and returns raw records', async () => {
    const fetchText = vi.fn(async (_url: string) => response([
      { id: 1, title: '快讯 1', content: '<p>正文 1</p>', create_time: AT_LOCAL, link: 'https://www.theblockbeats.info/news/1' },
      { id: 2, title: '快讯 2', content: '', create_time: '2026-12-27 17:00:00' }
    ]))
    const records = await adapter.collect({ config: EMPTY_CONFIG, runId: 'run-1', fetchText })
    expect(fetchText).toHaveBeenCalledTimes(1)
    const url = fetchText.mock.calls[0]![0]
    expect(url).toBe('https://api-pro.theblockbeats.info/v1/newsflash?page=1&size=50&lang=cn')
    expect(url).not.toContain('type=')
    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({
      sourceId: 'blockbeats-newsflash', runId: 'run-1', externalId: '1',
      sourceDedupeKey: 'blockbeats-newsflash:1', parserVersion: BLOCKBEATS_NEWSFLASH_PARSER_VERSION,
      publishedAt: '2026-12-27T09:30:00.000Z', sourceUrl: 'https://www.theblockbeats.info/news/1'
    })
    expect(records[0]!.payloadBody).toContain('正文 1')
    expect(records[0]!.payloadBody).not.toContain('<p>')
    const parsed = adapter.parseRawRecord({ config: EMPTY_CONFIG, rawRecord: records[0]! })
    expect(parsed).toMatchObject({
      externalId: '1', title: '快讯 1', summary: '正文 1', publishedAt: '2026-12-27T09:30:00.000Z'
    })
    const normalized = adapter.normalizeParsedItem({ config: EMPTY_CONFIG, parsed, rawRecordId: 'raw-1', detectedAt: NOW.toISOString() })
    expect(normalized).toMatchObject({
      canonicalDedupeKey: 'blockbeats-newsflash:1', clusterKey: 'blockbeats-newsflash:1',
      title: '快讯 1', summary: '正文 1', url: 'https://www.theblockbeats.info/news/1',
      publishedAt: '2026-12-27T09:30:00.000Z', eventType: 'news', clusterType: 'news-event'
    })
  })

  it('empty data / window-empty is normal empty; fetch errors propagate as one-request failure', async () => {
    const empty = await adapter.collectDetailed!({ config: EMPTY_CONFIG, runId: 'r', fetchText: async () => response([]) })
    expect(empty).toEqual({ records: [], emptyIsNormal: true })
    const oldOnly = await adapter.collectDetailed!({
      config: EMPTY_CONFIG, runId: 'r',
      fetchText: async () => response([{ id: 1, title: 'old', create_time: '2026-12-26 12:00:00' }])
    })
    expect(oldOnly).toEqual({ records: [], emptyIsNormal: true })
    const failing = vi.fn(async () => { throw new Error('HTTP 401 while fetching blockbeats-newsflash.') })
    await expect(adapter.collect({ config: EMPTY_CONFIG, runId: 'r', fetchText: failing })).rejects.toThrow('HTTP 401')
    expect(failing).toHaveBeenCalledTimes(1)
    const tooLarge = await adapter.collect({
      config: { ...EMPTY_CONFIG, adapterConfig: { ...EMPTY_CONFIG.adapterConfig, maxResponseChars: 10 } },
      runId: 'r', fetchText: async () => 'x'.repeat(100)
    }).catch((error: unknown) => error)
    expect((tooLarge as Error).message).toBe('blockbeats-response-too-large')
  })

  it('raw records keep the internal type/pic only in the sanitized payload and never HTML', () => {
    const records = blockbeatsNewsflashToRawRecords({
      config: EMPTY_CONFIG, runId: 'r',
      items: parseBlockbeatsNewsflashResponse(response([
        { id: 1, title: '<b>标题</b>', content: '<script>x</script><p>安全正文</p>', create_time: AT_LOCAL, type: 3, pic: 'https://img/1.png' }
      ]), { now: NOW }).items
    })
    expect(records).toHaveLength(1)
    const payload = JSON.parse(records[0]!.payloadBody!) as Record<string, unknown>
    expect(payload.title).toBe('标题')
    expect(payload.summary).toBe('安全正文')
    expect(payload.blockbeatsType).toBe(3)
    expect(String(records[0]!.payloadBody)).not.toContain('<p>')
    expect(String(records[0]!.payloadBody)).not.toContain('script')
  })
})
