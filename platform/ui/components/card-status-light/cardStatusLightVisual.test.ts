import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 灯的**视觉值**判据（用户 2026-12-09：「还不够亮」）。
 *
 * 这一份不挂 DOM：读取真样式表与真 token，把「说好的数」变成能反向跑红的判据。
 * - 灯芯亮度：把 CSS 里那条 `color-mix` 的百分比解析出来，按 sRGB 通道混色算出灯芯 RGB，
 *   再跟两种主题下**每一种可能落在灯后面的卡面**算对比度（两套主题各测一次，阈值 4.5:1）；
 * - 辉光：近层/远层尺寸与不透明度，红档最亮、绿/琥珀同档、灰档最弱但看得见；
 * - 波纹：1.8s 的同心圆从 8px 扩到 22px、opacity 从 .7 淡到 0，`prefers-reduced-motion` 下不播；
 * - 颜色来源：组件 CSS 里一个颜色字面量都不许有（色值只准来自 token 或 `color-mix`）。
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

/** 每个主题要用的 token：平台表 + 壳层表各取一块，合成一份。 */
const THEMES = {
  dark: {
    tokenBlock: ruleBlock(TOKENS_CSS, ':root'),
    shellBlock: ruleBlock(SHELL_CSS, ':root')
  },
  light: {
    tokenBlock: ruleBlock(TOKENS_CSS, ':root[data-theme="light"]'),
    shellBlock: ruleBlock(SHELL_CSS, ':root[data-theme="light"]')
  }
} as const

const TONE_TOKEN = { ok: 'success', warn: 'caution', bad: 'danger', muted: 'muted' } as const
type Tone = keyof typeof TONE_TOKEN
const TONES: readonly Tone[] = ['ok', 'warn', 'bad', 'muted']

/** 灯芯的混色比例从 CSS 里读：深色一档、浅色另一档。 */
function coreShare(theme: keyof typeof THEMES): number {
  const block =
    theme === 'dark'
      ? ruleBlock(LIGHT_CSS, '.card-status-light')
      : ruleBlock(LIGHT_CSS, ":root[data-theme='light'] .card-status-light")
  const match = /--csl-lit:\s*color-mix\(in srgb, var\(--csl-core\) (\d+(?:\.\d+)?)%, var\(--text-strong\)\)/u.exec(block)
  if (match === null) throw new Error(`${theme} 主题的灯芯那一条 color-mix 不见了——亮度就是从这里来的`)
  return Number(match[1]) / 100
}

function themeColor(theme: keyof typeof THEMES, name: string): Rgb {
  const { tokenBlock, shellBlock } = THEMES[theme]
  const token = declarations(tokenBlock).get(name) ?? declarations(shellBlock).get(name)
  if (token === undefined) throw new Error(`${theme} 主题里找不到 token --${name}`)
  return rgb(token, `${theme} 的 --${name}`)
}

/** 灯芯最终画出来的颜色：档位色留 `share`，其余混当前主题的最强墨色。 */
function core(theme: keyof typeof THEMES, tone: Tone): Rgb {
  return mix(themeColor(theme, TONE_TOKEN[tone]), themeColor(theme, 'text-strong'), 1 - coreShare(theme))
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

describe('CardStatusLight：灯芯够亮（对比度 ≥4.5:1，两种主题各测一次）', () => {
  it('keeps every tone above 4.5:1 against every card background, in both themes', () => {
    const failures: string[] = []
    for (const theme of ['dark', 'light'] as const) {
      for (const tone of TONES) {
        const center = core(theme, tone)
        for (const [name, behind] of backgrounds(theme)) {
          const ratio = contrast(center, behind)
          if (ratio < 4.5) {
            failures.push(
              `${theme}/${tone} 灯芯 ${hex(center)} 压 ${name} ${hex(behind)} 只有 ${ratio.toFixed(2)}:1`
            )
          }
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('lifts the dark-theme core one step, and only presses the light-theme one as far as contrast needs', () => {
    // 深色：往白混 35%，灯芯比 token 亮一档；浅色：往近黑只混 15%——白底上再往白提亮就是褪色。
    const dark = coreShare('dark')
    const light = coreShare('light')
    expect(1 - dark).toBeGreaterThan(1 - light)
    expect(dark).toBeGreaterThan(0)
    expect(light).toBeLessThan(1)
    for (const tone of TONES) {
      expect(luminance(core('dark', tone))).toBeGreaterThan(luminance(themeColor('dark', TONE_TOKEN[tone])))
      expect(luminance(core('light', tone))).toBeLessThan(luminance(themeColor('light', TONE_TOKEN[tone])))
    }
  })
})

describe('CardStatusLight：灯芯是一颗热点，不是一块实心色', () => {
  /** oklab 混色：`color-mix(in oklab, A %, white)` —— 用户 2026-12-09 定的热点公式。 */
  const toLinear = (channel: number): number => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const toSrgb = (value: number): number => {
    const channel = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
    return Math.round(channel * 255)
  }
  const toOklab = (color: Rgb): [number, number, number] => {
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
  const fromOklab = (lab: [number, number, number]): Rgb => {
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

  /** 热点里那一条混色：比例从 CSS 读，白是 CSS 关键字 `white`（物理上限，不是调色板颜色）。 */
  function hotShare(): number {
    const match =
      /--csl-hot:\s*color-mix\(in oklab, var\(--csl-core\) (\d+(?:\.\d+)?)%, white\)/u.exec(ruleBlock(LIGHT_CSS, '.card-status-light'))
    if (match === null) throw new Error('中心热点那一条 oklab 混色不见了')
    return Number(match[1]) / 100
  }

  const hot = (tone: Tone): Rgb => {
    const own = toOklab(themeColor('dark', TONE_TOKEN[tone]))
    const white = toOklab([255, 255, 255])
    const share = hotShare()
    return fromOklab([0, 1, 2].map((index) => own[index]! * share + white[index]! * (1 - share)) as [number, number, number])
  }

  it('paints a radial hot spot from the tone colour out to white, in oklab', () => {
    const base = ruleBlock(LIGHT_CSS, '.card-status-light')
    expect(base).toMatch(/background:\s*radial-gradient\(/u)
    expect(base).toContain('var(--csl-hot)')
    expect(base).toContain('var(--csl-lit)')
    // `closest-side` 是判据不是装饰：默认的 `circle` 量到外接矩形角，8px 灯芯上渐变要到
    // 半径 5.66px 才走完，可见边缘停在热点与档位色之间，边缘对比度实测只剩 4.35:1。
    expect(base).toContain('circle closest-side at 50% 50%')
  })

  it('keeps the centre worth ≥200/255 in its brightest channel for all four tones', () => {
    // 用户 2026-12-09：「深色卡面上中心峰值亮度 ≥200/255」。按 45% 那条公式，最大通道 213–249。
    for (const tone of TONES) {
      const center = hot(tone)
      expect(Math.max(...center)).toBeGreaterThanOrEqual(200)
    }
  })

  it('makes the centre brighter than the rim in both themes, which is what a lit bead looks like', () => {
    for (const tone of TONES) {
      const center = hot(tone)
      expect(luminance(center)).toBeGreaterThan(luminance(core('dark', tone)))
      // 浅色主题的档位色更深、热点同样是朝白走的，所以中心照样比边缘亮。
      expect(luminance(center)).toBeGreaterThan(luminance(core('light', tone)))
    }
  })
})

describe('CardStatusLight：光晕四档都带，红最亮、灰最弱', () => {
  const base = (): string => ruleBlock(LIGHT_CSS, '.card-status-light')
  const percent = (block: string, name: string): number => {
    const match = new RegExp(`--${name}:\\s*(\\d+(?:\\.\\d+)?)%`, 'u').exec(block)
    if (match === null) throw new Error(`缺少 --${name}`)
    return Number(match[1])
  }

  it('stacks three glow layers off the lit core, not a flat dot', () => {
    const shadow = /box-shadow:([\s\S]*?);/u.exec(base())?.[1] ?? ''
    expect(shadow).toContain('0 0 10px')
    expect(shadow).toContain('0 0 18px 2px')
    expect(shadow).toContain('0 0 23px 3px')
    for (const layer of ['csl-glow-near', 'csl-glow-mid', 'csl-glow-far']) {
      expect(shadow).toContain(`var(--csl-lit) var(--${layer})`)
    }
  })

  it('orders the four tones: red brightest, green and amber together, grey weakest but not off', () => {
    const layers = ['csl-glow-near', 'csl-glow-mid', 'csl-glow-far'] as const
    const bad = ruleBlock(LIGHT_CSS, '.card-status-light--bad')
    const muted = ruleBlock(LIGHT_CSS, '.card-status-light--muted')

    for (const layer of layers) {
      const baseValue = percent(base(), layer)
      expect(percent(bad, layer)).toBeGreaterThan(baseValue)
      // 灰档最弱，但**不能是 0**：未启用也要看得出这颗灯在哪。
      expect(percent(muted, layer)).toBeLessThan(baseValue)
      expect(percent(muted, layer)).toBeGreaterThan(0)
    }
    // 绿/琥珀同档：两张卡都吃默认值，谁也不单独写一组。
    expect(ruleBlock(LIGHT_CSS, '.card-status-light--ok')).not.toContain('csl-glow')
    expect(ruleBlock(LIGHT_CSS, '.card-status-light--warn')).not.toContain('csl-glow')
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

  it('expands a 8px ring to about 26px over 1.8s, fading from .8 to 0', () => {
    expect(rippleRule()).toContain('inset: 0')
    expect(rippleRule()).toMatch(/animation:\s*card-status-light-ripple 1\.8s/u)
    expect(rippleRule()).toMatch(/infinite/u)
    // 从灯芯 8px 起步（inset 0），放大到 26px 左右（用户 2026-12-09：环扩到约 26px）。
    const end = /100%\s*\{[^}]*scale\(([\d.]+)\)/u.exec(LIGHT_CSS)?.[1]
    expect(end).toBeDefined()
    const diameter = 8 * Number(end)
    expect(diameter).toBeGreaterThanOrEqual(24)
    expect(diameter).toBeLessThanOrEqual(28)
    // 起始 opacity：用户追加要求提到 .8（.7 在 1x 上仍然偏淡）。
    expect(/0%\s*\{[^}]*opacity:\s*0?\.8\b/u.test(LIGHT_CSS)).toBe(true)
    expect(/100%\s*\{[^}]*opacity:\s*0\b/u.test(LIGHT_CSS)).toBe(true)
  })

  it('does not play under prefers-reduced-motion, and keeps the static glow', () => {
    const reduced = mediaBlock()
    expect(reduced).not.toBe('')
    expect(reduced).toContain('.card-status-light__ripple')
    expect(reduced).toMatch(/animation:\s*none/u)
    // 动效去掉，辉光留下：那一档的「亮」不属于动效。
    expect(reduced).not.toMatch(/box-shadow/u)
    expect(ruleBlock(LIGHT_CSS, '.card-status-light')).toContain('box-shadow')
  })
})

describe('CardStatusLight：色值只从 token 与 color-mix 推导', () => {
  it('has no hard-coded colour literal anywhere in the component stylesheet', () => {
    // `#hex` / `rgb()` / `hsl()` 一旦出现，主题切换与门禁就都管不住它了（注释里提过不算）。
    const code = LIGHT_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
    expect(code).not.toMatch(/#[0-9a-f]{3,8}\b/iu)
    expect(code).not.toMatch(/\brgba?\(/u)
    expect(code).not.toMatch(/\bhsla?\(/u)
  })

  it('uses the `white` keyword exactly once — the physical ceiling, not a palette colour', () => {
    // 注释里提到这个词不算色值：先去掉注释，再数声明。
    const code = LIGHT_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
    expect(code.match(/\bwhite\b/gu) ?? []).toHaveLength(1)
    expect(code).toContain('color-mix(in oklab, var(--csl-core)')
  })

  it('takes each tone colour from its own token, and the glow from the lit core', () => {
    const base = ruleBlock(LIGHT_CSS, '.card-status-light')
    expect(base).toContain('--csl-core: var(--muted)')
    const tone = (name: string, token: string): void => {
      expect(ruleBlock(LIGHT_CSS, `.card-status-light--${name}`)).toContain(`--csl-core: var(--${token})`)
    }
    tone('ok', 'success')
    tone('warn', 'caution')
    tone('bad', 'danger')
  })
})
