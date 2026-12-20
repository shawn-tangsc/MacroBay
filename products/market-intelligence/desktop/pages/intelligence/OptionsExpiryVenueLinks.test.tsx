// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { OptionsExpiryVenueLinks } from '@capabilities/event-watch/ui'

/**
 * 到期详情块底那一行外链（用户 2026-11-26）。判据四件：
 *
 * 1. 只给**有数的那几条腿**出链接（`currencies` 由文案层算好，这里只管画）；
 * 2. 地址来自 `deribitOptionsUrl`（基址取来源定义表），不是文案里手写的；
 * 3. `target="_blank"` + `rel="noreferrer"`：点击走主窗的 `setWindowOpenHandler`——它 deny 新窗口
 *    并把 http(s) 交给宿主 `openExternal`。**本窗口不许被导航走**（那条路 `will-navigate` 没人拦，
 *    整个应用会被换掉），所以也不许自己 `window.open`、不许 `preventDefault` 把这次打开吃掉；
 * 4. 没有币种就整行不画（不摆一句「在 Deribit 查看」后面空着）。
 */
const originalRect = Element.prototype.getBoundingClientRect
let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  Element.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({})
  }) as DOMRect
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
  Element.prototype.getBoundingClientRect = originalRect
})

async function render(element: React.ReactElement): Promise<void> {
  await act(async () => { root!.render(element) })
}

describe('the expiry detail links out to the exchange', () => {
  it('prints one link per currency that has a figure that day', async () => {
    await render(<OptionsExpiryVenueLinks label="查看期权页" ariaTemplate="{currency} · 在 Deribit 查看期权页" currencies={['BTC', 'ETH']} />)
    const links = [...document.body.querySelectorAll<HTMLAnchorElement>('[data-expiry-venue-link]')]
    expect(links.map((link) => link.textContent)).toEqual(['BTC', 'ETH'])
    expect(links.map((link) => link.getAttribute('href')))
      .toEqual(['https://www.deribit.com/options/BTC', 'https://www.deribit.com/options/ETH'])
    expect(document.body.querySelector('[data-expiry-venues-label]')?.textContent).toBe('查看期权页')
    // 可见文字只有币种，读屏要听得出**去哪**（「链接 BTC」不说明目的地）。
    expect(links.map((link) => link.getAttribute('aria-label')))
      .toEqual(['BTC · 在 Deribit 查看期权页', 'ETH · 在 Deribit 查看期权页'])
  })

  it('opens through the window-open handler, never inside the app window', async () => {
    await render(<OptionsExpiryVenueLinks label="查看期权页" ariaTemplate="{currency} · 在 Deribit 查看期权页" currencies={['BTC']} />)
    const link = document.body.querySelector<HTMLAnchorElement>('[data-expiry-venue-link="BTC"]')!
    // 主窗 handler 只认「开新窗口」这个请求：没有 target=_blank 的点击会走 will-navigate，
    // 那一条没人拦，应用会被换成一个网页。
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
    const before = window.location.href
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => { link.dispatchEvent(click) })
    // 没人把这次打开吃掉（吃了就连新窗口请求都不会发出去，链接等于死的）。
    expect(click.defaultPrevented).toBe(false)
    // 本窗口没有被导航。
    expect(window.location.href).toBe(before)
  })

  it('draws nothing when the day has no figure for either currency', async () => {
    await render(<OptionsExpiryVenueLinks label="查看期权页" ariaTemplate="{currency} · 在 Deribit 查看期权页" currencies={[]} />)
    expect(document.body.querySelector('[data-expiry-venues]')).toBeNull()
  })

  it('does not repeat a currency handed in twice', async () => {
    await render(<OptionsExpiryVenueLinks label="查看期权页" ariaTemplate="{currency} · 在 Deribit 查看期权页" currencies={['BTC', 'BTC']} />)
    expect(document.body.querySelectorAll('[data-expiry-venue-link]')).toHaveLength(1)
  })
})