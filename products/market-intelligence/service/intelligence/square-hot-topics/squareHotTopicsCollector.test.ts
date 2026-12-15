import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../../../contracts/squareHotTopics'
import {
  createSquareHotTopicsCollector,
  SQUARE_HOT_TOPICS_EXTRACT_SCRIPT,
  type PlatformPageRead,
  type PlatformPageReadOutcome
} from './squareHotTopicsCollector'

/**
 * 六个原因码各一条（架构师 2026-12-06 定），外加一条证明 `window-failed` 不再当兜底——
 * 它是这套系统最容易反复犯的错：一个泛码把具体原因全吞掉。
 *
 * 平台侧定稿签名（`6fa481601`）：`ok{html,value}` / `failed{reason,detail?,html?}`；
 * `html` 只在「页面已加载、等到超时」时给，产品靠它把挑战页与真超时分开。
 */
const VALUE = [
  {
    // 相对地址：落库要能直接点开，采集器按源页解析成绝对地址。
    href: '/en/square/hashtag/WhenWillBTCBottomAmidQuantumFears',
    anchorText: '#WhenWillBTCBottomAmidQuantumFears',
    rowText: '#WhenWillBTCBottomAmidQuantumFears BTC -0.99% 838 Discussing'
  },
  {
    href: 'https://www.binance.com/en/square/hashtag/AIStatement',
    anchorText: '#AIStatement',
    rowText: '#AIStatement 343 Discussing'
  }
]

const CHALLENGE_HTML = '<html><head><title>Just a moment...</title></head><body>Let\'s confirm you are human</body></html>'

function collector(options: Readonly<{
  readPage?: PlatformPageRead
  published?: SquareHotTopicsCapture[]
  wait?: (ms: number) => Promise<void>
}> = {}) {
  const published = options.published ?? []
  return {
    published,
    run: createSquareHotTopicsCollector({
      readPage: 'readPage' in options ? options.readPage : async () => ({ state: 'ok', html: '<html>Trends</html>', value: VALUE }),
      now: () => '2026-12-06T06:00:00.000Z',
      wait: options.wait ?? (async () => undefined),
      publish: (capture) => { published.push(capture) }
    }).collect
  }
}

const readReturning = (result: PlatformPageReadOutcome): PlatformPageRead => async () => result

describe('squareHotTopicsCollector：六个原因码', () => {
  it('proxy-required：平台报「没配代理」，与「配了连不上」分开', async () => {
    const { run } = collector({ readPage: readReturning({ state: 'failed', reason: 'proxy-required' }) })
    expect(await run()).toMatchObject({ state: 'failed', reason: 'proxy-required' })
  })

  it('window-failed：只认建窗失败 / 渲染进程崩了', async () => {
    const { run, published } = collector({ readPage: readReturning({ state: 'failed', reason: 'window-failed', detail: 'render-process-gone' }) })
    expect(await run()).toMatchObject({ state: 'failed', reason: 'window-failed' })
    expect(published).toHaveLength(0)
  })

  it('proxy-unavailable：配了代理但路走不通，不许说成被 WAF 挡', async () => {
    const { run } = collector({ readPage: readReturning({ state: 'failed', reason: 'proxy-unavailable', detail: 'ERR_TUNNEL_CONNECTION_FAILED' }) })
    expect(await run()).toMatchObject({ state: 'failed', reason: 'proxy-unavailable' })
  })

  it('waf-blocked：等到超时，但交回来的 html 是挑战页；detail 不许沿用平台的 wait-timeout，并写明重试次数', async () => {
    const { run, published } = collector({
      readPage: readReturning({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout', html: CHALLENGE_HTML })
    })
    const result = await run()
    // 挑战页与「等到超时」是两个原因：日志里 `waf-blocked detail=wait-timeout` 会被读成超时（2026-12-06）。
    // 两次重试后仍是挑战页，detail 带「重试了 2 次」这个事实（2026-12-07）。
    expect(result).toMatchObject({ state: 'failed', reason: 'waf-blocked', detail: 'challenge-page-after-2-retries' })
    expect(result.state === 'failed' ? result.detail : 'captured').not.toBe('wait-timeout')
    expect(published).toHaveLength(0)
  })

  it('render-timeout：超时且页面内容里没有挑战特征（或平台没给 html）', async () => {
    const withPage = collector({ readPage: readReturning({ state: 'failed', reason: 'render-timeout', html: '<html><body>Trends loading</body></html>' }) })
    expect(await withPage.run()).toMatchObject({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout' })
    // `load-timeout` 不带 html：不许把空串当内容，也不许因此报成 waf-blocked。
    const withoutPage = collector({ readPage: readReturning({ state: 'failed', reason: 'render-timeout', detail: 'load-timeout' }) })
    expect(await withoutPage.run()).toMatchObject({ state: 'failed', reason: 'render-timeout', detail: 'load-timeout' })
  })

  it('parse-empty：页面交出来了，但一行都解析不出来（结构可能变了）', async () => {
    const { run, published } = collector({ readPage: readReturning({ state: 'ok', html: '<html>Trends</html>', value: [] }) })
    expect(await run()).toMatchObject({ state: 'failed', reason: 'parse-empty' })
    expect(published).toHaveLength(0)
  })

  it('names a Chinese challenge page as waf-blocked, never as render-timeout', async () => {
    // 中文站的挑战页是中文文案：只认英文会把「被挡住」塌成「超时」——一件事变成另一件事。
    const { run } = collector({
      readPage: readReturning({
        state: 'failed', reason: 'render-timeout', detail: 'wait-timeout',
        html: '<html><body>请完成安全验证 / 正在验证您是否为真人</body></html>'
      })
    })
    expect(await run()).toMatchObject({ state: 'failed', reason: 'waf-blocked' })
  })

  it('carries the judgement: detail and the first 200 characters of the page', async () => {
    const { run } = collector({
      readPage: readReturning({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout', html: `<html>${'x'.repeat(400)}</html>` })
    })
    const result = await run()
    expect(result.state === 'failed' ? result.detail : 'captured').toBe('wait-timeout')
    expect(result.state === 'failed' ? result.htmlExcerpt?.length : 0).toBe(200)
  })

  it('separates "the page never arrived" from "it arrived but never got ready"', async () => {
    const noHtml = collector({ readPage: readReturning({ state: 'failed', reason: 'render-timeout', detail: 'html-unavailable' }) })
    expect(await noHtml.run()).toMatchObject({ state: 'failed', reason: 'render-timeout', detail: 'html-unavailable' })
  })

  it('window-failed 不吞掉前五个：网络层失败仍然报代理层', async () => {
    // 反向证明：如果 `window-failed` 是 catch-all，这条会变成 window-failed。
    const { run } = collector({ readPage: readReturning({ state: 'failed', reason: 'proxy-unavailable', detail: 'ERR_PROXY_CONNECTION_FAILED' }) })
    const result = await run()
    expect(result.state === 'failed' ? result.reason : 'captured').toBe('proxy-unavailable')
  })
})

describe('squareHotTopicsCollector：挑战页确定性重试（2026-12-07）', () => {
  it('第一次挑战页、第二次正常榜单：必须 captured，不报 waf-blocked', async () => {
    const readPage = vi.fn<PlatformPageRead>()
      .mockResolvedValueOnce({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout', html: CHALLENGE_HTML })
      .mockResolvedValueOnce({ state: 'ok', html: '<html>Trends</html>', value: VALUE })
    const wait = vi.fn(async () => undefined)
    const { run, published } = collector({ readPage, wait })
    expect(await run()).toMatchObject({ state: 'captured', itemCount: 2 })
    expect(readPage).toHaveBeenCalledTimes(2)
    expect(wait).toHaveBeenCalledTimes(1)
    expect(published).toHaveLength(1)
  })

  it('两次重试都还是挑战页：报 waf-blocked，detail 带重试次数，而不是一次就放弃', async () => {
    const readPage = vi.fn<PlatformPageRead>(async () => ({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout', html: CHALLENGE_HTML }))
    const wait = vi.fn(async () => undefined)
    const { run, published } = collector({ readPage, wait })
    const result = await run()
    expect(result).toMatchObject({ state: 'failed', reason: 'waf-blocked', detail: 'challenge-page-after-2-retries' })
    expect(readPage).toHaveBeenCalledTimes(3)
    expect(wait).toHaveBeenCalledTimes(2)
    expect(published).toHaveLength(0)
  })
})

describe('squareHotTopicsCollector：成功一次才写库', () => {
  it('parses the extracted rows and publishes them with the capture time', async () => {
    const { run, published } = collector()
    const result = await run()
    expect(result).toMatchObject({ state: 'captured', itemCount: 2, capturedAt: '2026-12-06T06:00:00.000Z' })
    expect(published).toHaveLength(1)
    const [first] = published[0]!.items
    expect(first).toMatchObject({ rank: 1, topicTag: '#WhenWillBTCBottomAmidQuantumFears' })
    // 相对地址按源页解析成绝对地址：落库要能直接点开。
    expect(first?.topicUrl).toBe('https://www.binance.com/en/square/hashtag/WhenWillBTCBottomAmidQuantumFears')
    expect(first?.discussingCount).toBe(838)
    expect(first?.coinChange).toBe('-0.99%')
    // 第二行页面没给币种：字段缺席，不补。
    expect(published[0]!.items[1]!.coinSymbol).toBeUndefined()
  })

  it('keeps the previous capture when this round fails', async () => {
    const { run, published } = collector({ readPage: readReturning({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout' }) })
    await run()
    expect(published).toHaveLength(0)
  })

  it('asks the platform for the rendered page and for structured rows, never for a screenshot', async () => {
    const spy = vi.fn<PlatformPageRead>(async () => ({ state: 'ok', html: '<html/>', value: VALUE }))
    const { run } = collector({ readPage: spy })
    await run()
    const input = spy.mock.calls[0]![0]
    expect(input.url).toContain('/square/trends')
    expect(input.waitFor.script).toContain('hashtag')
    expect(input.extractScript).toBe(SQUARE_HOT_TOPICS_EXTRACT_SCRIPT)
    // partition 不传：用平台缺省的内存分区（代理判据只在一个地方）。
    expect('partition' in input).toBe(false)
  })
})
