// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { InlineNotice } from './InlineNotice'

/**
 * 三档提示条的判据：**角色跟着语义走**（danger = alert，其余 = status）、**颜色只由档位决定**、
 * 一行文字（不铺长句）。不留可关闭的浮层——它跟着状态在位。
 */
let root: Root | undefined

const css = readFileSync(join(__dirname, 'styles.css'), 'utf8')

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  document.head.querySelectorAll('style').forEach((node) => node.remove())
})

function injectStyles(): void {
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
}

async function mount(node: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(node))
  return host
}

describe('inline notice', () => {
  it('gives danger the alert role and the other two the status role', async () => {
    expect((await mount(<InlineNotice tone="danger">保存失败</InlineNotice>)).querySelector('[data-inline-notice="danger"]')?.getAttribute('role')).toBe('alert')
    expect((await mount(<InlineNotice tone="caution">配置不完整</InlineNotice>)).querySelector('[data-inline-notice="caution"]')?.getAttribute('role')).toBe('status')
    expect((await mount(<InlineNotice tone="info">提示</InlineNotice>)).querySelector('[data-inline-notice="info"]')?.getAttribute('role')).toBe('status')
  })

  it('renders an optional action on the right, with the resolved label, and fires it', async () => {
    const onSelect = vi.fn()
    const host = await mount(<InlineNotice action={{ labelKey: 'go', onSelect }} resolveText={() => '去配置'} tone="caution">
      搜索源没配
    </InlineNotice>)
    const button = host.querySelector<HTMLButtonElement>('.inline-notice__action')!
    expect(button.textContent).toBe('去配置')
    await act(async () => button.click())
    expect(onSelect).toHaveBeenCalledTimes(1)
    // 文字按钮：不是靠颜色区分的链接样式。
    expect(button.tagName).toBe('BUTTON')
  })

  it('carries the tone as a class and renders one line of text with an icon', async () => {
    const host = await mount(<InlineNotice tone="caution">配置不完整，功能降级</InlineNotice>)
    const notice = host.querySelector('.inline-notice')!
    expect(notice.className).toContain('inline-notice--caution')
    expect(notice.querySelector('svg')).not.toBeNull()
    expect(notice.querySelector('.inline-notice__text')?.textContent).toBe('配置不完整，功能降级')
    // 不可关闭：没有关闭按钮。
    expect(notice.querySelector('button')).toBeNull()
  })

  it('keeps the default single-line ellipsis and adds no wrap class unless wrap is set', async () => {
    injectStyles()
    const host = await mount(<InlineNotice tone="info">默认单行省略</InlineNotice>)
    const notice = host.querySelector('.inline-notice')!
    const text = host.querySelector<HTMLElement>('.inline-notice__text')!

    expect(notice.className).not.toContain('inline-notice--wrap')
    expect(getComputedStyle(text).whiteSpace).toBe('nowrap')
    expect(getComputedStyle(text).textOverflow).toBe('ellipsis')
  })

  it('wraps a long sentence completely at 760px when wrap is set, keeping icon and action on the first line', async () => {
    injectStyles()
    const longSentence =
      'This is a long read-only warning sentence that must stay fully readable inside a 760px wide settings panel without being clipped by an ellipsis, and it keeps the action reachable.'
    const onSelect = vi.fn()
    const host = await mount(
      <InlineNotice
        tone="caution"
        wrap
        action={{ labelKey: 'go', onSelect }}
        resolveText={() => '去配置'}>
        {longSentence}
      </InlineNotice>
    )

    const notice = host.querySelector<HTMLElement>('.inline-notice')!
    const text = host.querySelector<HTMLElement>('.inline-notice__text')!
    expect(notice.className).toContain('inline-notice--wrap')
    expect(text.textContent).toBe(longSentence)
    expect(getComputedStyle(text).whiteSpace).toBe('normal')
    expect(getComputedStyle(text).textOverflow).toBe('clip')
    expect(getComputedStyle(text).overflowWrap).toBe('anywhere')
    expect(getComputedStyle(notice).alignItems).toBe('flex-start')
    // 语义与动作不变：caution 仍是 status，按钮仍是真按钮并能触发。
    expect(notice.getAttribute('role')).toBe('status')
    const button = host.querySelector<HTMLButtonElement>('.inline-notice__action')!
    expect(button.textContent).toBe('去配置')
    await act(async () => button.click())
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('keeps danger on the alert role when wrapped', async () => {
    injectStyles()
    const host = await mount(
      <InlineNotice tone="danger" wrap>
        保存失败：凭证已清除，请重新填写
      </InlineNotice>
    )
    expect(host.querySelector('[data-inline-notice="danger"]')?.getAttribute('role')).toBe('alert')
    expect(host.querySelector('.inline-notice')?.className).toContain('inline-notice--wrap')
  })
})
