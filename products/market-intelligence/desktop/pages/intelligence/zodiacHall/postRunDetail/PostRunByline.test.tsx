// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastHost } from '@platform/ui/components/toast'

import { resolveProductTextKey } from '../../../../shared/i18n/productTextKey'
import { PostRunByline, type PostRunBylineProps } from './PostRunByline'

/**
 * 正文区头一行的判据（用户 2026-12-12 要的头像／复制／已发送）：
 * - 头像与名字按**实际发布者**取，取不到退巳蛇那张；
 * - 复制的是**标题＋空行＋正文**，不是屏上摘要；
 * - 「已发送」是动作钮：三种词（已发送／未发送／结果不明）、不可用态禁用并说明原因、
 *   可点开投递明细。
 */

const t = (key: string): string => resolveProductTextKey('zh-CN', key)
const timeOf = (): string => '14:33'

let root: Root | undefined
let host: HTMLDivElement | undefined
let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
  writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

function render(overrides: Partial<PostRunBylineProps> = {}): HTMLDivElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const props: PostRunBylineProps = {
    publisherKey: 'zodiac-snake',
    post: { title: '标题一行', text: '正文全文' },
    send: 'sent',
    phone: 'ok',
    running: false,
    deliver: { channel: 'telegram', atIso: '2026-12-12T06:33:00.000Z', retry: 1 },
    resolveText: t,
    timeOf,
    ...overrides
  }
  act(() => root?.render(createElement(ToastHost, null, createElement(PostRunByline, props))))
  return host
}

function buttonOf(el: HTMLElement, label: string): HTMLButtonElement {
  const found = el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? null
  if (found === null) throw new Error(`button not found: ${label}`)
  return found
}

function sendButton(el: HTMLElement): HTMLButtonElement {
  const found = el.querySelector<HTMLButtonElement>('.post-run__send')
  if (found === null) throw new Error('send button not found')
  return found
}

describe('正文区头一行', () => {
  it('头像与名字取自实际发布者，头像 22px 圆形', () => {
    const el = render()
    expect(el.querySelector('.post-run__byline-name')?.textContent).toBe('巳蛇 · 新闻编辑部')
    const img = el.querySelector<HTMLImageElement>('img.post-run__avatar')
    expect(img?.getAttribute('width')).toBe('22')
    expect(img?.getAttribute('height')).toBe('22')
    expect(img?.getAttribute('src')).toBeTruthy()
  })

  it('取不到的发布者退到巳蛇那张，不画占位图也不空着', () => {
    const el = render({ publisherKey: 'someone-else' })
    const img = el.querySelector<HTMLImageElement>('img.post-run__avatar')
    expect(img?.getAttribute('src')).toBeTruthy()
    expect(el.querySelector('.post-run__byline-name')?.textContent).toBe('')
  })

  it('复制的是标题＋空行＋正文，并给一次「已复制」', async () => {
    const el = render()
    await act(async () => {
      buttonOf(el, t('pages.intelligence.portal.dashboard.workLog.hall.postRun.action.copy')).click()
    })
    expect(writeText).toHaveBeenCalledWith('标题一行\n\n正文全文')
    expect(document.body.textContent).toContain('已复制')
  })

  it('复制失败要说「复制失败」，不许静默', async () => {
    writeText.mockRejectedValueOnce(new Error('no clipboard'))
    const el = render()
    await act(async () => {
      buttonOf(el, t('pages.intelligence.portal.dashboard.workLog.hall.postRun.action.copy')).click()
    })
    expect(document.body.textContent).toContain('复制失败')
  })

  it('已发送：可点开投递明细（频道／时刻／手机／结果／重发次数）', async () => {
    const el = render()
    const send = sendButton(el)
    expect(send.textContent).toBe('已发送')
    expect(send.disabled).toBe(false)
    await act(async () => { send.click() })
    const panel = document.body.querySelector('.post-run__delivery')
    expect(panel?.textContent).toContain('投递明细')
    expect(panel?.textContent).toContain('telegram')
    expect(panel?.textContent).toContain('14:33')
    expect(panel?.textContent).toContain('已送达')
    expect(panel?.textContent).toContain('1')
  })

  it('还没走到投递：显示未发送、禁用，并说明原因', () => {
    const el = render({ send: 'none' })
    const send = sendButton(el)
    expect(send.textContent).toBe('未发送')
    expect(send.disabled).toBe(true)
    expect(send.getAttribute('title')).toBe('还没走到投递')
  })

  it('无可用频道：也显示未发送，但原因写「无可用频道」', () => {
    const el = render({ send: 'nochannel' })
    const send = sendButton(el)
    expect(send.textContent).toBe('未发送')
    expect(send.disabled).toBe(true)
    expect(send.getAttribute('title')).toBe('无可用频道')
  })

  it('结果不明：可点开明细，不谎报「已发送」', async () => {
    const el = render({ send: 'unconfirmed', phone: 'unconfirmed' })
    const send = sendButton(el)
    expect(send.textContent).toBe('结果不明')
    expect(send.disabled).toBe(false)
    await act(async () => { send.click() })
    expect(document.body.querySelector('.post-run__delivery')?.textContent).toContain('结果不明')
  })

  it('这一单还在跑：按钮禁用（投递还没走到）', () => {
    const el = render({ running: true, send: 'none' })
    expect(sendButton(el).disabled).toBe(true)
  })
})
