import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 灯的**视觉值**判据（用户 2026-12-09 三次真机意见后的定稿：一颗实心、饱和的亮球）。
 *
 * 这一份不挂 DOM：读取真样式表与真配色变量，把「说好的数」变成能反向跑红的判据。
 * - 形状：12px 实心球 + 左上高光，中心不是白点；
 * - 亮度：底色与最不利卡面 ≥4.5:1（两套主题各测一次）；
 * - 外发光：贴边 3px 柔光 + 7px 很淡的外沿，没有大雾圈；
 * - 波纹与 reduced-motion；色值只来自配色变量与 color-mix。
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

/** 彩度（最大通道 − 最小通道，0–255）：判「实心饱和」看颜色有没有被洗淡。 */
function chroma(color: Rgb): number {
  return Math.max(...color) - Math.min(...color)
}

function hue(color: Rgb): number {
  const [red, green, blue] = color.map((channel) => channel / 255) as unknown as Rgb
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  if (delta === 0) return 0
  const raw =
    max === red ? ((green - blue) / delta) % 6 : max === green ? (blue - red) / delta + 2 : (red - green) / delta + 4
  return (raw * 60 + 360) % 360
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

/** 球体底色：档位色留 `share`，其余混当前主题的最强墨色。比例从 CSS 读，不在这里写死。 */
function solidShare(): number {
  const base = ruleBlock(LIGHT_CSS, '.card-status-light')
  const match = /--csl-solid:\s*color-mix\(in srgb, var\(--csl-core\) (\d+(?:\.\d+)?)%, var\(--text-strong\)\)/u.exec(base)
  if (match === null) throw new Error('球体底色那一条 color-mix 不见了')
  return Number(match[1]) / 100
}

function solid(theme: keyof typeof THEMES, tone: Tone): Rgb {
  return mix(themeColor(theme, TONE_TOKEN[tone]), themeColor(theme, 'text-strong'), 1 - solidShare())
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
        const center = solid(theme, tone)
        for (const [name, behind] of backgrounds(theme)) {
          const ratio = contrast(center, behind)
          if (ratio < 4.5) {
            failures.push(`${theme}/${tone} 球体 ${hex(center)} 压 ${name} ${hex(behind)} 只有 ${ratio.toFixed(2)}:1`)
          }
        }
      }
    }
    expect(failures).toEqual([])
  })
})

describe('CardStatusLight：一颗实心、饱和的亮球', () => {
  const base = (): string => ruleBlock(LIGHT_CSS, '.card-status-light')

  it('is a 12px bead, not the old 8px dot', () => {
    expect(base()).toContain('width: 12px')
    expect(base()).toContain('height: 12px')
  })

  it('fills the whole bead with the tone colour and keeps it saturated', () => {
    // 「实心、饱和」的判据：底色与档位色同色相、饱和度不被洗淡；不是「白心 + 色边」。
    const share = solidShare()
    expect(share).toBeGreaterThan(0.7)
    for (const theme of ['dark', 'light'] as const) {
      for (const tone of TONES) {
        const token = themeColor(theme, TONE_TOKEN[tone])
        const bead = solid(theme, tone)
        if (chroma(token) > 16) {
          expect(Math.abs(hue(bead) - hue(token))).toBeLessThan(6)
          // 往主题墨色混 24% 只该压掉一点彩度，不该把球洗成灰调（实测保留 76% 彩度）。
          expect(chroma(bead)).toBeGreaterThan(chroma(token) * 0.7)
        }
        // 中心不是白点：最亮通道明显低于白。
        expect(Math.max(...bead)).toBeLessThan(250)
      }
    }
  })

  it('builds the seven-stop main gradient from the reference orb, centred at 34%/28%', () => {
    const background = /background:([\s\S]*?);/u.exec(base())?.[1] ?? ''
    // 12px 上重排（不再等比）：白核到 14%、亮部 45%、中间 65%、主体 82%、边缘 96%、deep 100%。
    // 半径写死 6px：默认 farthest-corner 会把「主体」推到 9.6px，12px 的球走不到。
    expect(background).toContain('circle 6px at 34% 28%')
    for (const stop of [
      'var(--csl-hi) 0%',
      'var(--csl-hi) 14%',
      'var(--csl-hi) 45%',
      'var(--csl-mid) 65%',
      'var(--csl-solid) 82%',
      'var(--csl-edge) 96%',
      'var(--csl-deep) 100%'
    ]) {
      expect(background).toContain(stop)
    }
    // 透亮核心是另一层，位置与参考一致（48%/46%）。
    expect(background).toContain('circle 6px at 48% 46%')
    // 七段都从档位色推出来，不是写死的色值。
    for (const name of ['ice', 'hi', 'mid']) {
      expect(base()).toContain(`--csl-${name}: color-mix(in oklab, var(--csl-solid)`)
    }
    for (const name of ['edge', 'deep']) {
      expect(base()).toContain(`--csl-${name}: color-mix(in srgb, var(--csl-solid)`)
    }
  })

  it('adds the reference specular as a rotated pseudo-element, sharp and small', () => {
    const specular = ruleBlock(LIGHT_CSS, '.card-status-light::after')
    expect(specular).toContain('left: 17%')
    expect(specular).toContain('top: 12%')
    expect(specular).toContain('width: 17%')
    expect(specular).toContain('height: 13%')
    expect(specular).toContain('rotate(-36deg)')
    // 参考里这块高光不模糊：「小、亮、边缘清楚」。
    expect(specular).not.toContain('blur')
  })

  it('keeps the outer glow small: -24% halo, and it fades out inside 10px', () => {
    // 用户 2026-12-09 两次拍板：先「辉光降低」，再「辉光小一点」。球外只许有一圈很小的光。
    const halo = ruleBlock(LIGHT_CSS, '.card-status-light::before')
    expect(halo).toContain('inset: -4px')
    expect(halo).toContain('z-index: -1')
    // 光只画在球边之外：前 80% 透明，之后才开始淡出，球边内外不互相渗透。
    expect(halo).toContain('transparent 42%')
    for (const alpha of ['58%', '22%', '5%']) {
      expect(halo).toContain(`var(--csl-core) ${alpha}, transparent`)
    }
    // 自己的层叠上下文：`z-index:-1` 只排到球后面，不会跑到卡面后面。
    expect(base()).toContain('isolation: isolate')
  })

  it('lays the glass shell: bright rim, lit top-left, thick dark bottom-right, bottom glow', () => {
    const shadow = /box-shadow:([\s\S]*?);/u.exec(base())?.[1] ?? ''
    // 玻璃亮边 1px（参考 2px 缩到 0.13px，12px 上按判据取最小可见 1px）。
    expect(shadow).toContain('inset 0 0 0 1px')
    expect(shadow).toContain('inset 0 0 0 2px')
    expect(shadow).toContain('inset 0.9px 1px 1.4px')
    expect(shadow).toContain('inset -1.2px -1.4px 2px')
    expect(shadow).toContain('inset 0 -1px 1.4px')
    // 向外的只有两层很小的光：5px/1px/.55 与 10px/3px/.21（上一版是 6px/.55 与 14px/.30）。
    expect(shadow).toContain('0 0 3px 0')
    expect(shadow).toContain('0 0 6px 1px')
    expect(shadow).toContain('76%, transparent)')
    expect(shadow).toContain('28%, transparent)')
  })

  it('derives every tone from its own palette variable, with no per-tone override', () => {
    const tone = (name: string, variable: string): void => {
      const block = ruleBlock(LIGHT_CSS, `.card-status-light--${name}`)
      expect(block).toContain(`--csl-core: var(--${variable})`)
      // 七段渐变、玻璃内阴影与光晕都从 --csl-core 推出来：任何一档都不许自己再写一组色。
      expect(block).not.toContain('csl-solid')
      expect(block).not.toContain('box-shadow')
    }
    tone('ok', 'success')
    tone('warn', 'caution')
    tone('bad', 'danger')
    tone('muted', 'muted')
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

  it('expands a 12px ring to about 28px over 1.8s, fading from .8 to 0', () => {
    expect(rippleRule()).toContain('inset: 0')
    expect(rippleRule()).toMatch(/animation:\s*card-status-light-ripple 1\.8s/u)
    expect(rippleRule()).toMatch(/infinite/u)
    const end = /100%\s*\{[^}]*scale\(([\d.]+)\)/u.exec(LIGHT_CSS)?.[1]
    expect(end).toBeDefined()
    const diameter = 12 * Number(end)
    expect(diameter).toBeGreaterThanOrEqual(16)
    expect(diameter).toBeLessThanOrEqual(20)
    expect(/0%\s*\{[^}]*opacity:\s*0?\.6\b/u.test(LIGHT_CSS)).toBe(true)
    expect(/100%\s*\{[^}]*opacity:\s*0\b/u.test(LIGHT_CSS)).toBe(true)
  })

  it('breathes the glow only: 3.6s alternate, opacity 0.55→1, scale within ±8%', () => {
    const halo = ruleBlock(LIGHT_CSS, '.card-status-light::before')
    expect(halo).toMatch(/animation:\s*card-status-light-breathe 2\.8s ease-in-out infinite alternate/u)
    expect(ruleBlock(LIGHT_CSS, '.card-status-light')).toContain('--csl-breathe-min: 0.5')
    const frames = /@keyframes card-status-light-breathe \{([\s\S]*?)\n\}/u.exec(LIGHT_CSS)?.[1] ?? ''
    expect(frames).toContain('opacity: var(--csl-breathe-min)')
    expect(frames).toContain('opacity: 1')
    // 只许动 opacity / transform；blur 会掉帧，动画里一个 filter 都不许有。
    expect(frames).not.toContain('filter')
    const scales = [...frames.matchAll(/scale\(([\d.]+)\)/gu)].map((match) => Number(match[1]))
    expect(scales.length).toBeGreaterThan(0)
    for (const scale of scales) {
      // 圈不放大：1 与 1.06。
      expect(Math.abs(scale - 1)).toBeLessThanOrEqual(0.061)
    }
    // 灰档是「未接」，呼吸幅度减半。
    expect(ruleBlock(LIGHT_CSS, '.card-status-light--muted')).toContain('--csl-breathe-min: 0.72')
  })

  it('does not play under prefers-reduced-motion, and keeps the static bead', () => {
    const reduced = mediaBlock()
    expect(reduced).not.toBe('')
    expect(reduced).toContain('.card-status-light__ripple')
    // 呼吸也停：静态辉光保留（opacity 回到 1），球体不受影响。
    expect(reduced).toContain('.card-status-light::before')
    expect(reduced.match(/animation:\s*none/gu) ?? []).toHaveLength(2)
    // 动效去掉，球与柔光留下：那一档的「亮」不属于动效。
    expect(reduced).not.toMatch(/::after|filter|box-shadow/u)
    expect(ruleBlock(LIGHT_CSS, '.card-status-light')).toContain('box-shadow')
  })
})

describe('CardStatusLight：色值只从配色变量与 color-mix 推导', () => {
  const code = (): string => LIGHT_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')

  it('has no hard-coded colour literal anywhere in the component stylesheet', () => {
    expect(code()).not.toMatch(/#[0-9a-f]{3,8}\b/iu)
    expect(code()).not.toMatch(/\brgba?\(/u)
    expect(code()).not.toMatch(/\bhsla?\(/u)
  })

  it('uses only `white` and `black` as the physics endpoints of the ramp — no other named colour', () => {
    // 白核与最暗的边缘是这颗球的物理端点，不是调色板里的颜色；除它们之外不许出现任何具名颜色。
    const named = code().match(/\b(?:red|blue|green|yellow|orange|purple|pink|gray|grey|cyan|magenta|lime|navy|teal)\b/giu) ?? []
    expect(named).toEqual([])
    expect(code()).toContain('var(--csl-hi) 0%')
    expect(code()).toMatch(/color-mix\(in srgb, var\(--csl-solid\) \d+%, black\)/u)
  })

  it('takes each tone colour from its own palette variable', () => {
    expect(ruleBlock(LIGHT_CSS, '.card-status-light')).toContain('--csl-core: var(--muted)')
    const tone = (name: string, variable: string): void => {
      expect(ruleBlock(LIGHT_CSS, `.card-status-light--${name}`)).toContain(`--csl-core: var(--${variable})`)
    }
    tone('ok', 'success')
    tone('warn', 'caution')
    tone('bad', 'danger')
  })
})
