// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { CardStatusLight, CARD_STATUS_LIGHT_TONES, type CardStatusLightProps } from './CardStatusLight'
import {
  CARD_STATUS_LIGHT_HINT_KEYS,
  resolveCardStatusLightHint,
  resolveCardStatusLightState
} from './cardStatusLightText'

/**
 * 状态灯的判据都落在**读者拿得到的信号**上：读屏读到的状态词、有没有 `role="img"`、
 * 提示那一行在不在、四档是不是真的分得开。颜色只断「四档用了四个不同的 token」，
 * 不断具体色值——色值会在主题里动。
 */

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

const key = (value: string): string => value

async function mount(overrides: Partial<CardStatusLightProps> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<CardStatusLight tone="ok" {...overrides} />)
  })
  return host
}

/** 换一档重挂一次：四档必须在同一个用例里各自成立，不能靠「ok 过了就算四档都过」。 */
async function remount(tone: CardStatusLightProps['tone']): Promise<void> {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  await mount({ tone })
}

const light = (): HTMLElement | null => document.querySelector<HTMLElement>('.card-status-light')

const ripple = (): HTMLElement | null => document.querySelector<HTMLElement>('.card-status-light__ripple')

/** 四档各自的状态词键（组件自己的表；调用方不传也该念得出来）。 */
const STATE_KEY = {
  ok: 'ui.cardStatus.ok',
  warn: 'ui.cardStatus.warn',
  bad: 'ui.cardStatus.bad',
  muted: 'ui.cardStatus.muted'
} as const

describe('CardStatusLight：不许只靠颜色', () => {
  it('renders role="img" and names itself from the platform table when the caller passes nothing', async () => {
    // 只给 tone —— 调用方一行就够；读屏名由组件自己解析（产品词表解析不出平台键）。
    await mount()

    const el = light()
    expect(el).not.toBeNull()
    // 一颗灯是一张图，不是按钮：读屏先读到的是**状态词**，颜色只是第二信号。
    expect(el?.getAttribute('role')).toBe('img')
    expect(el?.getAttribute('aria-label')).toBe('正常')
  })

  it('lets a caller override the wording when it really has to', async () => {
    await mount({ ariaLabelKey: 'card.volume.ok', resolveText: key })

    // 覆盖是「可选」：给了键与解析器，就用调用方那句话。
    expect(light()?.getAttribute('aria-label')).toBe('card.volume.ok')
  })

  it('is still readable when the only signal left is the label (no tone class)', async () => {
    await mount({ tone: 'bad' })

    // 『色觉不同 / 灰度打印』的等价条件：去掉视觉后再问一次，答案仍然来自 aria-label。
    expect(light()?.getAttribute('aria-label')).toBe('读取失败')
  })

  it('carries a one-line explanation that is reachable by keyboard', async () => {
    await mount()

    // 键盘读者拿不到只有鼠标才有的提示，所以这颗灯是可聚焦的（不可点，但能停上去听那句解释）。
    expect(light()?.getAttribute('tabindex')).toBe('0')
    // 提示句来自组件自己的表，不读调用方文案（调用方的键只负责状态词）：四档都真的有一句话。
    for (const tone of ['ok', 'warn', 'bad', 'muted'] as const) {
      const hintKey = CARD_STATUS_LIGHT_HINT_KEYS.find((key) => key.endsWith(`.${tone}`))!
      expect(resolveCardStatusLightHint('zh-CN', hintKey)).not.toBe('')
      expect(resolveCardStatusLightHint('en-US', hintKey)).not.toBe('')
    }
  })
})

/**
 * 调用点的落点：一个稳定的属性 + 可选的类名合并。
 *
 * 资金情绪那条线要的是「灯与前面 ⓘ 之间 6px」——组件不自带 margin（位置归调用点），
 * 所以它必须有一个**只属于这颗灯**的挂点：`data-tone` 太泛，别的组件也可能有。
 */
describe('CardStatusLight：调用点的挂点', () => {
  it('puts a stable hook attribute on the root, next to the component class', async () => {
    await mount()

    const el = light()!
    expect(el.className).toContain('card-status-light')
    expect(el.getAttribute('data-card-status-light')).toBe('ok')
    // 具体档位也照旧在，便于按态写样式。
    expect(el.getAttribute('data-tone')).toBe('ok')
  })

  it('merges a caller className onto that same node instead of replacing its own classes', async () => {
    await mount({ className: 'mi-card-head__light' })

    const el = light()!
    expect(el.className).toContain('card-status-light')
    expect(el.className).toContain('card-status-light--ok')
    expect(el.className).toContain('mi-card-head__light')
    // 同一个节点：不是在外层又包了一层。
    expect(document.querySelectorAll('[data-card-status-light]')).toHaveLength(1)
    expect(el.getAttribute('data-card-status-light')).toBe('ok')
  })
})

describe('CardStatusLight：四档就是四档', () => {
  it('puts a distinct tone marker on every tone so the four states cannot collapse', async () => {
    for (const tone of CARD_STATUS_LIGHT_TONES) {
      await remount(tone)
      expect(light()?.getAttribute('data-tone')).toBe(tone)
      expect(light()?.className).toContain(`card-status-light--${tone}`)
    }
  })

  it('names every tone from the platform table — not only the two that happen to be spot-checked', async () => {
    // 四档各自都要：既有用例只断过 ok 与 bad，warn / muted 的读屏名断了没人知道。
    for (const tone of CARD_STATUS_LIGHT_TONES) {
      await remount(tone)
      const el = light()!
      expect(el.getAttribute('data-card-status-light')).toBe(tone)
      expect(el.getAttribute('role')).toBe('img')
      expect(el.getAttribute('aria-label')).toBe(resolveCardStatusLightState('zh-CN', STATE_KEY[tone]))
      expect(el.getAttribute('aria-label')).not.toBe('')
    }
  })
})

/**
 * 波纹是**红档专用**的：用户 2026-12-09 要「红色的时候要有波纹动画」。
 *
 * 两条会被静默做坏的事：把波纹节点无条件渲染（绿/琥珀也跟着呼吸，读者会以为那也在报警），
 * 以及让波纹自己变成第二个可访问元素（读屏读到一颗空图）。
 */
describe('CardStatusLight：波纹只属于红档', () => {
  it('renders the ripple node only for bad, and never as a second accessible element', async () => {
    for (const tone of CARD_STATUS_LIGHT_TONES) {
      await remount(tone)
      if (tone === 'bad') {
        expect(ripple()).not.toBeNull()
        expect(ripple()?.parentElement).toBe(light())
        // 空图不该被读屏念一遍：波纹是纯装饰，状态由根节点的 aria-label 说。
        expect(ripple()?.getAttribute('aria-hidden')).toBe('true')
        expect(ripple()?.textContent).toBe('')
      } else {
        expect(ripple()).toBeNull()
      }
      // 根节点的语义不因波纹改变。
      expect(light()?.getAttribute('role')).toBe('img')
      expect(light()?.getAttribute('aria-label')).not.toBe('')
    }
  })
})
