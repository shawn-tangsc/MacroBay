import { describe, expect, it } from 'vitest'

import { readPublicPage, readPublicResource } from './publicPageReader'

type FetchCall = { url: string; init?: RequestInit }

const publicLookup = async (): Promise<readonly string[]> => ['93.184.216.34']
const privateLookup = async (): Promise<readonly string[]> => ['10.0.0.5']

const fetchOf = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: FetchCall[] = []
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, ...(init === undefined ? {} : { init }) })
    return await handler(url, init)
  }) as typeof fetch
  return { calls, impl }
}

describe('readPublicPage（候选链接读取的 SSRF 守卫）', () => {
  it('公开网页：抽可见文本（去脚本/样式、解实体、留标题），带上限与最终地址', async () => {
    const html = '<html><head><title>标题 &amp; 来源</title><style>.a{}</style></head>'
      + '<body><script>alert(1)</script><p>第一段 &lt;重要&gt;</p><div>第二段&nbsp;内容</div></body></html>'
    const { impl, calls } = fetchOf(() => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }))
    const result = await readPublicPage({ fetch: impl, url: 'https://news.example/article', lookup: publicLookup })
    expect(result).toMatchObject({ state: 'available', url: 'https://news.example/article', title: '标题 & 来源' })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.text).toContain('第一段 <重要>')
    expect(result.text).toContain('第二段 内容')
    expect(result.text).not.toContain('alert(1)')
    expect(result.text).not.toContain('.a{}')
    expect(result.truncated).toBe(false)
    // 出站只走注入的 fetch，且不自动跟重定向（由本模块逐跳校验）。
    expect(calls).toHaveLength(1)
    expect(calls[0]?.init?.redirect).toBe('manual')
    expect(calls[0]?.init?.credentials).toBe('omit')
  })

  it('文本超长截断并标 truncated；非文本 content-type 回 not-text', async () => {
    const long = 'a'.repeat(80)
    const { impl } = fetchOf(() => new Response(long, { status: 200, headers: { 'content-type': 'text/plain' } }))
    const truncated = await readPublicPage({ fetch: impl, url: 'https://news.example/long', lookup: publicLookup, maxTextChars: 20 })
    expect(truncated).toMatchObject({ state: 'available', truncated: true, text: 'a'.repeat(20) })

    const { impl: pdf } = fetchOf(() => new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } }))
    expect(await readPublicPage({ fetch: pdf, url: 'https://news.example/a.pdf', lookup: publicLookup }))
      .toEqual({ state: 'unavailable', failureCode: 'not-text' })
  })

  it('只收 http(s)、拒 userinfo；IP 字面量命中私网回环直接拒，不发请求', async () => {
    const { impl, calls } = fetchOf(() => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }))
    expect(await readPublicPage({ fetch: impl, url: 'file:///etc/passwd', lookup: publicLookup })).toEqual({ state: 'unavailable', failureCode: 'invalid-url' })
    expect(await readPublicPage({ fetch: impl, url: 'https://user:pw@news.example/a', lookup: publicLookup })).toEqual({ state: 'unavailable', failureCode: 'invalid-url' })
    expect(await readPublicPage({ fetch: impl, url: 'http://127.0.0.1:8080/admin', lookup: publicLookup })).toEqual({ state: 'unavailable', failureCode: 'blocked-address' })
    expect(await readPublicPage({ fetch: impl, url: 'http://[::1]/admin', lookup: publicLookup })).toEqual({ state: 'unavailable', failureCode: 'blocked-address' })
    expect(calls).toHaveLength(0)
  })

  it('域名解析出私网/混合地址一律拒；解析失败回 dns-failed', async () => {
    const { impl, calls } = fetchOf(() => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }))
    expect(await readPublicPage({ fetch: impl, url: 'https://intranet.example/a', lookup: privateLookup }))
      .toEqual({ state: 'unavailable', failureCode: 'blocked-address' })
    const mixed = async (): Promise<readonly string[]> => ['93.184.216.34', '192.168.1.2']
    expect(await readPublicPage({ fetch: impl, url: 'https://mixed.example/a', lookup: mixed }))
      .toEqual({ state: 'unavailable', failureCode: 'blocked-address' })
    const failing = async (): Promise<readonly string[]> => { throw new Error('ENOTFOUND') }
    expect(await readPublicPage({ fetch: impl, url: 'https://nx.example/a', lookup: failing }))
      .toEqual({ state: 'unavailable', failureCode: 'dns-failed' })
    expect(calls).toHaveLength(0)
  })

  it('重定向逐跳校验：跳到私网拒；跟随到公网拿最终地址；超过上限回 too-many-redirects', async () => {
    const { impl: toPrivate } = fetchOf((url) => url.startsWith('https://public.example/')
      ? new Response(null, { status: 302, headers: { location: 'http://10.0.0.7/secret' } })
      : new Response('should-not-fetch', { status: 200, headers: { 'content-type': 'text/plain' } }))
    expect(await readPublicPage({ fetch: toPrivate, url: 'https://public.example/start', lookup: publicLookup }))
      .toEqual({ state: 'unavailable', failureCode: 'blocked-address' })

    const { impl: twoHops, calls } = fetchOf((url) => {
      if (url === 'https://public.example/a') return new Response(null, { status: 301, headers: { location: '/b' } })
      if (url === 'https://public.example/b') return new Response(null, { status: 307, headers: { location: 'https://other.example/final' } })
      return new Response('最终正文', { status: 200, headers: { 'content-type': 'text/plain' } })
    })
    const followed = await readPublicPage({ fetch: twoHops, url: 'https://public.example/a', lookup: publicLookup })
    expect(followed).toMatchObject({ state: 'available', url: 'https://other.example/final', text: '最终正文' })
    expect(calls.map((call) => call.url)).toEqual(['https://public.example/a', 'https://public.example/b', 'https://other.example/final'])

    const { impl: looping } = fetchOf((url) => new Response(null, { status: 302, headers: { location: url.includes('loop1') ? 'https://public.example/loop2' : 'https://public.example/loop1' } }))
    expect(await readPublicPage({ fetch: looping, url: 'https://public.example/loop1', lookup: publicLookup, maxRedirects: 2 }))
      .toEqual({ state: 'unavailable', failureCode: 'too-many-redirects' })
  })

  it('非 2xx 回 http-status；字节超限回 too-large；超时回 timeout', async () => {
    const { impl: notFound } = fetchOf(() => new Response('nope', { status: 404, headers: { 'content-type': 'text/plain' } }))
    expect(await readPublicPage({ fetch: notFound, url: 'https://news.example/404', lookup: publicLookup }))
      .toEqual({ state: 'unavailable', failureCode: 'http-status' })

    const { impl: big } = fetchOf(() => new Response('x'.repeat(200), { status: 200, headers: { 'content-type': 'text/plain' } }))
    expect(await readPublicPage({ fetch: big, url: 'https://news.example/big', lookup: publicLookup, maxBytes: 100 }))
      .toEqual({ state: 'unavailable', failureCode: 'too-large' })

    const hanging = (async (_input: RequestInfo | URL, init?: RequestInit) => await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    })) as typeof fetch
    expect(await readPublicPage({ fetch: hanging, url: 'https://news.example/slow', lookup: publicLookup, timeoutMs: 10 }))
      .toEqual({ state: 'unavailable', failureCode: 'timeout' })
  })
})

describe('readPublicResource（候选图片下载：同一套守卫，返回字节）', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const acceptImage = (contentType: string): boolean => contentType.startsWith('image/')

  it('公网图片：原字节返回、带最终地址与类型；不重新编码', async () => {
    const { impl } = fetchOf(() => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }))
    const result = await readPublicResource({
      fetch: impl, url: 'https://cdn.example/a.png', lookup: publicLookup, acceptContentType: acceptImage, maxBytes: 2 * 1024 * 1024
    })
    expect(result).toMatchObject({ state: 'available', url: 'https://cdn.example/a.png', contentType: 'image/png' })
    if (result.state !== 'available') throw new Error('expected available')
    expect([...result.bytes]).toEqual([...png])
  })

  it('拒 SVG/HTML（类型不合）、拒私网与跳转私网、拒超 2MB —— 与读文本同一套守卫', async () => {
    const { impl: html, calls } = fetchOf(() => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }))
    expect(await readPublicResource({ fetch: html, url: 'https://cdn.example/x.png', lookup: publicLookup, acceptContentType: acceptImage }))
      .toEqual({ state: 'unavailable', failureCode: 'not-text' })

    const { impl: priv } = fetchOf(() => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }))
    expect(await readPublicResource({ fetch: priv, url: 'http://10.1.2.3/a.png', lookup: publicLookup, acceptContentType: acceptImage }))
      .toEqual({ state: 'unavailable', failureCode: 'blocked-address' })
    expect(calls).toHaveLength(1)

    const { impl: redirect } = fetchOf((url) => url.startsWith('https://cdn.example/')
      ? new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/a.png' } })
      : new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }))
    expect(await readPublicResource({ fetch: redirect, url: 'https://cdn.example/a.png', lookup: publicLookup, acceptContentType: acceptImage }))
      .toEqual({ state: 'unavailable', failureCode: 'blocked-address' })

    const { impl: big } = fetchOf(() => new Response(new Uint8Array(300), { status: 200, headers: { 'content-type': 'image/png' } }))
    expect(await readPublicResource({ fetch: big, url: 'https://cdn.example/big.png', lookup: publicLookup, acceptContentType: acceptImage, maxBytes: 100 }))
      .toEqual({ state: 'unavailable', failureCode: 'too-large' })
  })
})
