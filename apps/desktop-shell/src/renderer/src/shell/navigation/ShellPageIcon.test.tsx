// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Activity } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ShellPageIcon, pageAvatar } from './ShellPageIcon'

/**
 * 菜单/页签图标的判据（用户 2026-12-14：「用小道童的头像做菜单icon」）。
 *
 * 三件事都要钉住：
 * 1. 有图的页**两处用同一张**（侧栏 17、页签 14 只是槽位不同，图不能换）；
 * 2. 按设备像素比给 srcset（1x/2x），尺寸属性与槽位一致——不然图标会被拉伸；
 * 3. 图加载失败**立刻退回原图标**，不许留空槽。
 */

let root: Root | undefined
let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function render(size: number, pageId = 'bypass'): Promise<void> {
  await act(async () => {
    root?.render(createElement(ShellPageIcon, { pageId, icon: Activity, size }))
  })
}

describe('ShellPageIcon：有图用图、没图用图标、图坏了退回图标', () => {
  it('bypass 这一页渲染的是头像位图，尺寸随槽位、且按 DPR 给了两档', async () => {
    await render(17)
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('data-page-avatar')).toBe('bypass')
    expect(img?.getAttribute('width')).toBe('17')
    expect(img?.getAttribute('height')).toBe('17')
    const srcSet = img?.getAttribute('srcset') ?? ''
    expect(srcSet).toContain('1x')
    expect(srcSet).toContain('2x')
    // 图是装饰：可见名字来自菜单项/页签的文案键，图上不再念一遍。
    expect(img?.getAttribute('alt')).toBe('')
    expect(img?.getAttribute('aria-hidden')).toBe('true')
  })

  it('侧栏与页签是同一张图：槽位不同，src 相同', async () => {
    await render(17)
    const sidebarSrc = container.querySelector('img')?.getAttribute('src')
    await render(14)
    const tabSrc = container.querySelector('img')?.getAttribute('src')
    expect(sidebarSrc).toBeTruthy()
    expect(tabSrc).toBe(sidebarSrc)
  })

  it('没有配图的页照旧用 lucide 图标（产品页不受影响）', async () => {
    await render(17, 'market-intelligence.intelligence')
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
    expect(pageAvatar('market-intelligence.intelligence')).toBeUndefined()
  })

  it('图加载失败：退回原图标，不留空槽', async () => {
    await render(17)
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    await act(async () => {
      img?.dispatchEvent(new Event('error'))
    })
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
