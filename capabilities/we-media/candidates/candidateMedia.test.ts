import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { PublicPageReadInput, PublicResourceReadInput } from '@platform/network/publicPageReader'
import { createCandidateMediaPort, sniffImageMime } from './candidateMedia'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
const HTML = new TextEncoder().encode('<html><body>not an image</body></html>')
const fetchStub = (async () => new Response('')) as typeof fetch

let dataDir = ''

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'macrobay-candidate-media-'))
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function imageReader(bytes: Uint8Array, contentType: string, seen: PublicResourceReadInput[] = []) {
  return async (input: PublicResourceReadInput) => {
    seen.push(input)
    return { state: 'available' as const, url: input.url, bytes, contentType }
  }
}

describe('S3 候选图片与链接读取（平台守卫 + 内容寻址 blob）', () => {
  it('图片下载：走平台 readPublicResource 的 png/jpeg/webp 白名单与 2MB 上限，落 blob、写后能读回同一份字节', async () => {
    const seen: PublicResourceReadInput[] = []
    const media = createCandidateMediaPort({ dataDir, fetch: fetchStub, readResource: imageReader(PNG, 'image/png', seen) })
    const outcome = await media.downloadImage('https://example.com/a.png')
    expect(outcome).toMatchObject({ state: 'stored', mime: 'image/png', byteLength: PNG.byteLength })
    if (outcome.state !== 'stored') return
    expect(outcome.fileRef).toMatch(/^[a-f0-9]{64}\.png$/u)
    expect(existsSync(join(dataDir, 'we-media-candidate-images', outcome.fileRef))).toBe(true)
    const read = await media.readImage(outcome.fileRef)
    expect(read).toMatchObject({ state: 'ok', mime: 'image/png' })
    if (read.state === 'ok') expect(Buffer.from(read.bytes).equals(Buffer.from(PNG))).toBe(true)
    // 守卫参数：2MB 上限 + 仅 png/jpeg/webp；SVG/HTML 声明不在白名单。
    expect(seen[0]!.maxBytes).toBe(2 * 1024 * 1024)
    expect(seen[0]!.acceptContentType?.('image/png')).toBe(true)
    expect(seen[0]!.acceptContentType?.('image/jpeg')).toBe(true)
    expect(seen[0]!.acceptContentType?.('image/webp')).toBe(true)
    expect(seen[0]!.acceptContentType?.('image/svg+xml')).toBe(false)
    expect(seen[0]!.acceptContentType?.('text/html')).toBe(false)
  })

  it('假图（声明 image/png 但字节是 HTML）拒收；平台失败原因码原样返回，不猜', async () => {
    const disguised = createCandidateMediaPort({ dataDir, fetch: fetchStub, readResource: imageReader(HTML, 'image/png') })
    await expect(disguised.downloadImage('https://example.com/fake.png')).resolves.toEqual({ state: 'failed', reasonCode: 'unsupported-image-type' })

    const blocked = createCandidateMediaPort({
      dataDir, fetch: fetchStub,
      readResource: async () => ({ state: 'unavailable', failureCode: 'blocked-address' })
    })
    await expect(blocked.downloadImage('http://127.0.0.1/a.png')).resolves.toEqual({ state: 'failed', reasonCode: 'blocked-address' })
    expect(sniffImageMime(new TextEncoder().encode('<svg/>'))).toBeUndefined()
  })

  it('链接读取：走平台 readPublicPage，成功回文本/标题，失败回原因码', async () => {
    const seen: PublicPageReadInput[] = []
    const media = createCandidateMediaPort({
      dataDir, fetch: fetchStub,
      readPage: async (input) => {
        seen.push(input)
        if (input.url.includes('unreadable')) return { state: 'unavailable', failureCode: 'blocked-address' }
        return {
          state: 'available', url: input.url, title: '原标题', text: '正文文本',
          contentType: 'text/html', bytes: 12, truncated: false
        }
      }
    })
    await expect(media.readLink('https://example.com/post')).resolves.toMatchObject({
      state: 'available', title: '原标题', text: '正文文本'
    })
    await expect(media.readLink('https://unreadable.example.com/post')).resolves.toEqual({
      state: 'unavailable', failureCode: 'blocked-address'
    })
    expect(seen).toHaveLength(2)
  })
})
