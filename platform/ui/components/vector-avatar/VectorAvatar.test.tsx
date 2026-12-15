// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { VectorAvatar, type VectorAvatarProps, type VectorAvatarShape } from './VectorAvatar'

/**
 * 矢量头像的判据落在**渲染出来的东西**上：是不是真的挖孔、读屏名、尺寸与动效档真的落到了根节点，
 * 颜色是不是只从 token 来。不钉内部实现、不钉 class 拼法。
 */

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

const SHAPE: VectorAvatarShape = {
  body: 'M20 20L80 20L80 80L20 80z',
  shade: 'M30 30L70 30L70 70L30 70z',
  eyes: [
    [40, 50, 8, 18, -10],
    [60, 50, 8, 18, -12]
  ]
}

const key = (value: string): string => value

async function mount(overrides: Partial<VectorAvatarProps> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<VectorAvatar shape={SHAPE} ink="accent" size={48} ariaLabelKey="agent.rat" resolveText={key} {...overrides} />)
  })
  return host
}

const svg = (): SVGSVGElement | null => document.querySelector<SVGSVGElement>('.vector-avatar')

describe('VectorAvatar：眼睛是挖孔，不是实心点', () => {
  it('cuts the eyes with a mask: a white plate plus black holes', async () => {
    await mount()

    const mask = svg()?.querySelector('mask')
    expect(mask).not.toBeNull()
    // 白底：整块保留；黑孔：眼睛被挖掉。顺序不能反——反了就是「整块丢掉、只留两只眼」。
    const kids = Array.from(mask!.children)
    expect(kids[0]?.tagName.toLowerCase()).toBe('rect')
    expect(kids[0]?.getAttribute('fill')).toBe('#fff')
    expect(kids).toHaveLength(3)
    for (const hole of kids.slice(1)) expect(hole.getAttribute('fill')).toBe('#000')

    // 可见图形挂在 mask 上：眼睛处透出的是页面底色，而不是画上去的黑点。
    const painted = svg()!.querySelector('g')
    expect(painted?.getAttribute('mask')).toBe(`url(#${mask!.getAttribute('id')})`)
  })

  it('shares no mask id between two avatars on the same page', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <>
          <VectorAvatar ariaLabelKey="a" ink="accent" resolveText={key} shape={SHAPE} size={48} />
          <VectorAvatar ariaLabelKey="b" ink="accent" resolveText={key} shape={SHAPE} size={48} />
        </>
      )
    })

    const ids = Array.from(document.querySelectorAll('mask')).map((mask) => mask.getAttribute('id'))
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })

  it('adds extra round holes when the shape declares them', async () => {
    await mount({ shape: { ...SHAPE, dots: [[30, 30, 8]] } })

    expect(svg()!.querySelectorAll('mask circle')).toHaveLength(1)
  })
})

describe('VectorAvatar：形象由数据决定，颜色由 token 决定', () => {
  it('paints every visible path with currentColor and takes its colour from the ink token', async () => {
    await mount()

    // 颜色只从 token 来：行内是 `var(--accent)`，不是一个写死的色值。
    expect(svg()!.style.color).toBe('var(--accent)')
    for (const path of Array.from(svg()!.querySelectorAll('g path'))) {
      expect(path.getAttribute('fill')).toBe('currentColor')
    }
  })

  it('keeps the accessible name on the root, not on a decorative child', async () => {
    await mount({ ariaLabelKey: 'agent.ox' })

    expect(svg()?.getAttribute('role')).toBe('img')
    expect(svg()?.getAttribute('aria-label')).toBe('agent.ox')
  })
})

describe('VectorAvatar：尺寸与动效是闭集', () => {
  it('renders each size at its exact pixel box', async () => {
    for (const size of [22, 48, 96] as const) {
      await act(async () => root?.unmount())
      root = undefined
      document.body.replaceChildren()
      await mount({ size })

      expect(svg()?.getAttribute('width')).toBe(String(size))
      expect(svg()?.getAttribute('height')).toBe(String(size))
      expect(svg()?.getAttribute('data-size')).toBe(String(size))
    }
  })

  it('marks every motion tier differently, defaulting to idle', async () => {
    await mount()
    expect(svg()?.getAttribute('data-motion')).toBe('idle')

    for (const motion of ['hover', 'fresh', 'working'] as const) {
      await act(async () => root?.unmount())
      root = undefined
      document.body.replaceChildren()
      await mount({ motion })
      expect(svg()?.getAttribute('data-motion')).toBe(motion)
    }
  })

  it('merges a caller className instead of replacing its own', async () => {
    await mount({ className: 'mi-card-badge' })

    expect(svg()?.getAttribute('class')).toContain('vector-avatar')
    expect(svg()?.getAttribute('class')).toContain('mi-card-badge')
  })
})
