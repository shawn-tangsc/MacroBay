// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AgentDockHost } from './AgentDockHost'
import { registerAgentDockContent, resetAgentDockContentForTests } from './agentDockRegistry'

/**
 * 「有新东西」＝**边沿**：未读 0 → >0 时浮一次（420ms），`animationend` 立刻清掉 `data-pulse`。
 *
 * 三条会被静默做坏的事：把边沿写成「未读 > 0 就一直浮」、`animationend` 不清（留尾态）、
 * 以及 `prefers-reduced-motion` 下把信息一起删掉（动效可以没有，那条「有新东西」的信号不行）。
 */

let root: Root | undefined
let host: HTMLElement | undefined

const dockButton = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('[data-agent-floating-button]')

async function mount(token: number): Promise<void> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<AgentDockHost activeProductId="alpha" activityToken={token} />)
  })
}

async function setToken(token: number): Promise<void> {
  await act(async () => {
    root!.render(<AgentDockHost activeProductId="alpha" activityToken={token} />)
  })
}

beforeEach(() => {
  resetAgentDockContentForTests()
  registerAgentDockContent({
    productId: 'alpha',
    onActivate: () => undefined,
    labelKey: 'test.open',
    resolveText: (value) => value
  })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host = undefined
  document.body.replaceChildren()
})

describe('AgentDockHost：有新东西浮一次', () => {
  it('pulses on the 0 → 1 edge and clears on animationend', async () => {
    await mount(0)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(false)

    await setToken(1)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(true)

    // 留尾态就是「一直浮」——animationend 必须把属性清掉。
    await act(async () => {
      dockButton()!.dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(false)
  })

  it('does not pulse again while the same unread episode continues', async () => {
    await mount(0)
    await setToken(1)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(true)
    await act(async () => {
      dockButton()!.dispatchEvent(new Event('animationend', { bubbles: true }))
    })

    // 同一次「有新东西」只浮一次：token 没有新的一次，就不该再浮。
    await setToken(1)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(false)
  })

  it('pulses again only after the count came back down and rose again', async () => {
    await mount(0)
    await setToken(1)
    await act(async () => {
      dockButton()!.dispatchEvent(new Event('animationend', { bubbles: true }))
    })

    // 归零（token 不再涨、钮静下来）之后再升一次 = 新的一次。
    await setToken(2)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(true)
  })
})

/**
 * `prefers-reduced-motion`：动画可以没有，**信息不许跟着丢**——「有新东西」退化成 2px 中性加粗环
 * （同一颜色只加厚，不引入 accent 绿），悬停只留环与辉光的数值变化、不缩放。
 *
 * happy-dom 不跑媒体查询的样式计算，所以这条读真样式表：判据是媒体块里**确实**关掉了 animation
 * 并给出 2px 环，而不是「文档里提过 reduce」。
 */
describe('prefers-reduced-motion', () => {
  const css = readFileSync(join(__dirname, 'agentDock.css'), 'utf8')
  /** 只取那个媒体块本身（它后面还有聚焦与图标规则，不能截到文件尾）。 */
  function mediaBlock(text: string): string {
    const start = text.indexOf('@media (prefers-reduced-motion: reduce)')
    if (start < 0) return ''
    let depth = 0
    for (let index = text.indexOf('{', start); index < text.length; index += 1) {
      if (text[index] === '{') depth += 1
      if (text[index] === '}') {
        depth -= 1
        if (depth === 0) return text.slice(start, index + 1)
      }
    }
    return text.slice(start)
  }
  const reduced = mediaBlock(css)

  it('turns the pulse animation off but keeps a 2px neutral ring', () => {
    expect(reduced).toContain('.agent-dock__button[data-pulse]')
    expect(reduced).toMatch(/animation:\s*none/)
    // 2px 的**中性**加粗环，不是 accent 绿。
    expect(reduced).toMatch(/0 0 0 2px color-mix\(in srgb, var\(--text-strong\)/)
    expect(reduced).not.toContain('--accent')
  })

  it('drops the hover scale under reduced motion', () => {
    expect(reduced).toMatch(/\.agent-dock__button:hover[\s\S]*transform:\s*none/)
  })

  it('never animates the avatar image itself, and only ever uses scale', () => {
    // 头像本身不动：`<img>` 上不许出现 animation / transform。
    // 精确取 `.agent-dock__icon img { … }` 这一条规则块，别让正则跨到后面的动效块。
    const avatarRule = /\.agent-dock__icon img \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(avatarRule).not.toBe('')
    expect(avatarRule).not.toMatch(/animation|transform/)
    // 全程只用 scale——不许 translate / rotate / filter。
    // `transform: none` 是「取消缩放」的写法，不算引入了别的变换。
    const transforms = (css.match(/transform:\s*[^;]+;/g) ?? []).filter((line) => !/transform:\s*none/.test(line))
    expect(transforms.length).toBeGreaterThan(0)
    for (const declaration of transforms) expect(declaration).toMatch(/scale\(/)
  })
})
