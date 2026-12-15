import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 灯的**视觉值**判据（用户 2026-12-09 给第三份参考 `glow_orb.html` 后定稿的形态）。
 *
 * 这一份不挂 DOM：读取真样式表与真配色变量，把「说好的数」变成能反向跑红的判据。
 * - 结构：球体两层径向渐变 1:1 照参考；参考里 display:none 的三个小件这里也不许出现；
 * - 亮度：主体色与最不利卡面 ≥4.5:1（两套主题各测一次）；
 * - 外圈光与呼吸；红档波纹；`prefers-reduced-motion`。
 *
 * 为什么读文件而不在组件里导出这些数：导出常量会被「断言常量等于常量」的用例满足，
 * 那种绿不守护任何读者看得见的东西；这里量的是**会真的画出来的值**。
 */

const REPO = join(__dirname, '../../../..')
const read = (path: string): string => readFileSync(join(REPO, path), 'utf8')

const LIGHT_CSS = read('platform/ui/components/card-status-light/cardStatusLight.css')
const TOKENS_CSS = read('platform/ui/tokens/tokens.css')
const SHELL_CSS = read('apps/desktop-shell/src/renderer/src/styles.css')

/** 取一条规则块的内容（按花括号配对，不会截到后面的规则）。 */
function ruleBlock(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`样式表里找不到规则：${selector}`)
  let depth = 0
  for (let index = css.indexOf('{', start); index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    if (css[index] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(css.indexOf('{', start) + 1, index)
    }
  }
  throw new Error(`规则没有闭合：${selector}`)
}

function declarations(block: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const match of block.matchAll(/--([\w-]+):\s*([^;]+);/gu)) out.set(match[1]!, match[2]!.trim())
  return out
}

type Rgb = readonly [number, number, number]

function rgb(value: string, where: string): Rgb {
  const match = /^#([0-9a-f]{6})$/iu.exec(value)
  if (match === null) throw new Error(`${where} 不是可解析的十六进制色值：${value}`)
  const hex = match[1]!
  return [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as unknown as Rgb
}

/** `color-mix(in srgb, …)` 在 sRGB 空间就是通道按权重相加（CSS 的 srgb 是非线性编码的那一套）。 */
function mix(share: Rgb, rest: Rgb, restShare: number): Rgb {
  const own = 1 - restShare
  return [0, 1, 2].map((index) => share[index]! * own + rest[index]! * restShare) as unknown as Rgb
}

/** oklab 混色（深色主题的色阶走 `color-mix(in oklab, …)`）。 */
function toLinear(channel: number): number {
  const value = channel / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}
function toSrgb(value: number): number {
  const channel = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
  return Math.round(channel * 255)
}
function toOklab(color: Rgb): [number, number, number] {
  const [red, green, blue] = color.map(toLinear) as unknown as Rgb
  const l = 0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue
  const m = 0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue
  const s = 0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue
  const [lc, mc, sc] = [l, m, s].map((value) => Math.cbrt(value)) as [number, number, number]
  return [
    0.2104542553 * lc + 0.793617785 * mc - 0.0040720468 * sc,
    1.9779984951 * lc - 2.428592205 * mc + 0.4505937099 * sc,
    0.0259040371 * lc + 0.7827717662 * mc - 0.808675766 * sc
  ]
}
function fromOklab(lab: [number, number, number]): Rgb {
  const [L, a, b] = lab
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  ]
}
function oklabMix(base: Rgb, rest: Rgb, restShare: number): Rgb {
  const own = toOklab(base)
  const other = toOklab(rest)
  return fromOklab([0, 1, 2].map((index) => own[index]! * (1 - restShare) + other[index]! * restShare) as [number, number, number])
}

function luminance(color: Rgb): number {
  const [red, green, blue] = color.map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as unknown as Rgb
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((left, right) => right - left) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

const hex = (color: Rgb): string => `#${color.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`

/** 每套主题要用的配色变量：平台表 + 壳层表各取一块，合成一份。 */
const THEMES = {
  dark: { tokenBlock: ruleBlock(TOKENS_CSS, ':root'), shellBlock: ruleBlock(SHELL_CSS, ':root') },
  light: {
    tokenBlock: ruleBlock(TOKENS_CSS, ':root[data-theme="light"]'),
    shellBlock: ruleBlock(SHELL_CSS, ':root[data-theme="light"]')
  }
} as const

const TONE_TOKEN = { ok: 'success', warn: 'caution', bad: 'danger', muted: 'muted' } as const
type Tone = keyof typeof TONE_TOKEN
const TONES: readonly Tone[] = ['ok', 'warn', 'bad', 'muted']

function themeColor(theme: keyof typeof THEMES, name: string): Rgb {
  const { tokenBlock, shellBlock } = THEMES[theme]
  const token = declarations(tokenBlock).get(name) ?? declarations(shellBlock).get(name)
  if (token === undefined) throw new Error(`${theme} 主题里找不到 --${name}`)
  return rgb(token, `${theme} 的 --${name}`)
}

/**
 * 球体主体色：直接读灯专用 token（`--csl-tone-<tone>-body`）。
 * 组件里不再从语义色推导，这一份判据也就只认那一套来源。
 */
function body(theme: keyof typeof THEMES, tone: Tone): Rgb {
  const name = `csl-tone-${tone}-body`
  const { tokenBlock } = THEMES[theme]
  const token = declarations(tokenBlock).get(name)
  if (token === undefined) throw new Error(`${theme} 主题里找不到灯 token --${name}`)
  return rgb(token, `${theme} 的 --${name}`)
}

/** 灯背后可能出现的每一种底色：页面底色、卡面、以及页面顶部那层 5% 强调色罩。 */
function backgrounds(theme: keyof typeof THEMES): Array<[string, Rgb]> {
  const bg = themeColor(theme, 'bg')
  return [
    ['--bg', bg],
    ['--surface', themeColor(theme, 'surface')],
    ['顶部强调色罩', mix(themeColor(theme, 'accent'), bg, 0.95)]
  ]
}

describe('CardStatusLight：球体够亮（对比度 ≥4.5:1，两种主题各测一次）', () => {
  it('keeps every tone above 4.5:1 against every card background, in both themes', () => {
    const failures: string[] = []
    for (const theme of ['dark', 'light'] as const) {
      for (const tone of TONES) {
        const center = body(theme, tone)
        for (const [name, behind] of backgrounds(theme)) {
          const ratio = contrast(center, behind)
          if (ratio < 4.5) {
            failures.push(`${theme}/${tone} 主体 ${hex(center)} 压 ${name} ${hex(behind)} 只有 ${ratio.toFixed(2)}:1`)
          }
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe('CardStatusLight：球体结构照参考 1:1', () => {
  const base = (): string => ruleBlock(LIGHT_CSS, '.card-status-light')

  it('is 12.27px, the size the reference was tuned to', () => {
    // 参考就是 12.27px，别取整成 12。
    expect(base()).toContain('width: 12.27px')
    expect(base()).toContain('height: 12.27px')
  })

  it('draws the two reference gradients, unchanged in geometry', () => {
    const background = /background:([\s\S]*?);/u.exec(base())?.[1] ?? ''
    expect(background).toContain('ellipse 120% 110% at 34% 26%')
    expect(background).toContain('var(--csl-ice) 0%')
    expect(background).toContain('var(--csl-hi) 18%')
    expect(background).toContain('var(--csl-wash) 38%')
    expect(background).toContain('transparent 64%')
    expect(background).toContain('circle at 50% 48%')
    expect(background).toContain('var(--csl-mid) 0%')
    expect(background).toContain('var(--csl-body) 42%')
    expect(background).toContain('var(--csl-edge) 78%')
    expect(background).toContain('var(--csl-deep) 100%')
  })

  it('has none of the three parts the reference hides, and no rim or shell shadow', () => {
    // 参考里 `.spec` / `.spec2` / `.caustic` 是 display:none；这一版不许把它们加回来。
    const withoutComments = LIGHT_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
    expect(withoutComments).not.toContain('.card-status-light::after')
    expect(withoutComments).not.toContain('caustic')
    expect(withoutComments).not.toContain('box-shadow')
    // 球边也不加描边：参考的球本来就没有硬边。
    // `border-radius` 是圆的形状，不算描边。
    expect(base()).not.toMatch(/border(?!-radius)/u)
  })
})

describe('CardStatusLight：外圈光与呼吸', () => {
  const halo = (): string => ruleBlock(LIGHT_CSS, '.card-status-light::before')

  it('keeps the reference halo geometry and fade stops', () => {
    expect(halo()).toContain('inset: -62%')
    expect(halo()).toContain('z-index: -1')
    for (const alpha of ['66%', '34%', '12%', '3%']) {
      expect(halo()).toContain(`var(--csl-glow) ${alpha}, transparent`)
    }
    expect(halo()).toContain('transparent 74%')
  })

  it('breathes the glow only: 3.2s alternate ×3 then rests, opacity 0.5→1, scale within ±2%', () => {
    /**
     * **有限次**，不是 infinite（用户 12-11：空闲时屏幕上不该有还在转的东西）。
     * 判据反过来也成立：谁把它改回 infinite，这条立刻红。
     */
    expect(halo()).toMatch(/animation:\s*card-status-light-breathe 3\.2s ease-in-out 3 alternate/u)
    expect(halo()).toMatch(/animation-fill-mode:\s*forwards/u)
    expect(ruleBlock(LIGHT_CSS, '.card-status-light')).toContain('--csl-breathe-min: 0.5')
    const frames = /@keyframes card-status-light-breathe \{([\s\S]*?)\n\}/u.exec(LIGHT_CSS)?.[1] ?? ''
    expect(frames).toContain('opacity: var(--csl-breathe-min)')
    expect(frames).toContain('opacity: 1')
    expect(frames).not.toContain('filter')
    for (const match of frames.matchAll(/scale\(([\d.]+)\)/gu)) {
      expect(Math.abs(Number(match[1]) - 1)).toBeLessThanOrEqual(0.021)
    }
    // 灰档是「未接」，呼吸幅度减半。
    expect(ruleBlock(LIGHT_CSS, '.card-status-light--muted')).toContain('--csl-breathe-min: 0.72')
  })
})

describe('CardStatusLight：红档的波纹与「减少动态效果」', () => {
  const rippleRule = (): string => ruleBlock(LIGHT_CSS, '.card-status-light__ripple')
  const mediaBlock = (): string => {
    const start = LIGHT_CSS.indexOf('@media (prefers-reduced-motion: reduce)')
    if (start < 0) return ''
    let depth = 0
    for (let index = LIGHT_CSS.indexOf('{', start); index < LIGHT_CSS.length; index += 1) {
      if (LIGHT_CSS[index] === '{') depth += 1
      if (LIGHT_CSS[index] === '}') {
        depth -= 1
        if (depth === 0) return LIGHT_CSS.slice(start, index + 1)
      }
    }
    return ''
  }

  it('expands a 12px ring to about 18px over 1.8s ×2 then stops, fading from .8 to 0', () => {
    expect(rippleRule()).toContain('inset: 0')
    expect(rippleRule()).toMatch(/animation:\s*card-status-light-ripple 1\.8s ease-out 2/u)
    expect(rippleRule()).toMatch(/animation-fill-mode:\s*forwards/u)
    const end = /100%\s*\{[^}]*scale\(([\d.]+)\)/u.exec(LIGHT_CSS)?.[1]
    expect(end).toBeDefined()
    const diameter = 12.27 * Number(end)
    expect(diameter).toBeGreaterThanOrEqual(16)
    expect(diameter).toBeLessThanOrEqual(20)
    expect(/0%\s*\{[^}]*opacity:\s*0?\.8\b/u.test(LIGHT_CSS)).toBe(true)
  })

  it('does not play under prefers-reduced-motion, and keeps the static glow', () => {
    const reduced = mediaBlock()
    expect(reduced).not.toBe('')
    expect(reduced).toContain('.card-status-light__ripple')
    expect(reduced).toContain('.card-status-light::before')
    expect(reduced.match(/animation:\s*none/gu) ?? []).toHaveLength(2)
  })
})

describe('CardStatusLight：色值只从配色变量与 color-mix 推导', () => {
  const code = (): string => LIGHT_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')

  it('has no hard-coded colour literal anywhere in the component stylesheet', () => {
    // 参考给了十六进制值，但平台规范不许新增颜色字面量：色阶从档位 token 推导。
    expect(code()).not.toMatch(/#[0-9a-f]{3,8}\b/iu)
    expect(code()).not.toMatch(/\brgba?\(/u)
    expect(code()).not.toMatch(/\bhsla?\(/u)
  })

  it('takes every step of every tone from the lamp tokens, and derives nothing', () => {
    const steps = ['ice', 'hi', 'wash', 'mid', 'body', 'edge', 'deep', 'glow'] as const
    const tokenOf = { ice: 'core', hi: 'hi', wash: 'wash', mid: 'mid', body: 'body', edge: 'edge', deep: 'deep', glow: 'glow' }
    for (const tone of TONES) {
      const block = ruleBlock(LIGHT_CSS, `.card-status-light--${tone}`)
      for (const step of steps) {
        expect(block).toContain(`--csl-${step}: var(--csl-tone-${tone}-${tokenOf[step]})`)
      }
    }
    // 组件里不许再出现从语义色推导的中间变量（两套来源早晚会漂）。
    const withoutComments = LIGHT_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
    for (const semantic of ['--success', '--caution', '--danger', '--muted']) {
      expect(withoutComments).not.toContain(`var(${semantic})`)
    }
    expect(withoutComments).not.toContain('color-mix(in oklab')
  })
})
