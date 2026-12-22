import { describe, expect, it } from 'vitest'

import { createChannelImageSource } from './channelImageSource'

const PNG = (() => {
  const value = new Uint8Array(64)
  value.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return value
})()

describe('the second source: briefing poster (record-anchored)', () => {
  /** 海报那一支只认**记录里的内容 hash**：给不出路径、也给不出「当前版次」，所以伪造不了。 */
  function posterHarness(readBriefingPoster: (contentHash: string) => Promise<unknown>) {
    const source = createChannelImageSource({
      readBriefingPoster: readBriefingPoster as never
    })
    return { source }
  }

  it('reads the poster by the content hash the record carries', async () => {
    const seen: string[] = []
    const { source } = posterHarness(async (contentHash) => {
      seen.push(contentHash)
      return { ok: true, bytes: PNG, mime: 'image/png' }
    })
    const resolved = await source.resolve({ kind: 'briefing-poster', contentHash: 'abc123def456abcd' })
    expect(resolved).toMatchObject({ ok: true, mime: 'image/png' })
    // 取图走的就是记录里那个 hash，不查「当前版次」。
    expect(seen).toEqual(['abc123def456abcd'])
  })

  it('trusts the bytes over the declared mime (a mislabelled poster must not be sent as png)', async () => {
    const { source } = posterHarness(async () => ({ ok: true, bytes: PNG, mime: 'image/webp' }))
    await expect(source.resolve({ kind: 'briefing-poster', contentHash: 'abc123def456abcd' }))
      .resolves.toMatchObject({ ok: true, mime: 'image/png' })
  })

  it('says "this edition has no poster" differently from "the file cannot be read"', async () => {
    // 没有这一行（这一版从没出过图 / 已被保留期删掉）→ 来源不成立。
    const notFound = posterHarness(async () => ({ ok: false, code: 'poster-not-found', detail: 'no-row' }))
    await expect(notFound.source.resolve({ kind: 'briefing-poster', contentHash: 'abc123def456abcd' }))
      .resolves.toEqual({ ok: false, code: 'delivery-image-source-not-allowed', detail: 'poster-not-found' })

    // 行在、文件不在 / 读不出来 → 拿不到，两种 detail 都要能分辨。
    for (const detail of ['missing', 'read-failed'] as const) {
      const broken = posterHarness(async () => ({ ok: false, code: 'read-failed', detail }))
      await expect(broken.source.resolve({ kind: 'briefing-poster', contentHash: 'abc123def456abcd' }))
        .resolves.toEqual({ ok: false, code: 'delivery-image-unavailable', detail })
    }
  })

  it('treats a throwing reader as "cannot read" (never as "not allowed")', async () => {
    const { source } = posterHarness(async () => { throw new Error('EIO') })
    await expect(source.resolve({ kind: 'briefing-poster', contentHash: 'abc123def456abcd' }))
      .resolves.toEqual({ ok: false, code: 'delivery-image-unavailable', detail: 'read-failed' })
  })

  it('says unavailable when the poster reader is not wired at all', async () => {
    const source = createChannelImageSource({})
    await expect(source.resolve({ kind: 'briefing-poster', contentHash: 'abc123def456abcd' }))
      .resolves.toEqual({ ok: false, code: 'delivery-image-unavailable', detail: 'poster-reader-unavailable' })
  })
})
