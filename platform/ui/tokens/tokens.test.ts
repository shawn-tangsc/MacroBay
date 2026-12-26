import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { WINDOW_ANTD_COLOR_TOKENS } from '../theme/windowTheme'

const ROOT = join(__dirname, '../../..')
const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8')
const [dark, light = ''] = css.split(':root[data-theme="light"]')

/** WCAG 2 相对亮度与对比度：本文件里两处需要判「这色够不够」，共用这一份实现。 */
const luminance = (hex: string): number => {
  const value = hex.replace('#', '')
  const channel = (offset: number): number => {
    const raw = parseInt(value.slice(offset, offset + 2), 16) / 255
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

const contrast = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

/** `color-mix(in srgb, a weight, b)`：sRGB 里按权重插值——浏览器就是这么算的，不是线性光。 */
function mixSrgb(accent: string, base: string, weight: number): string {
  const channel = (hex: string, index: number): number => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16)
  const mixed = [0, 1, 2].map((index) =>
    Math.round(channel(accent, index) * weight + channel(base, index) * (1 - weight))
  )
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

const hexOf = (block: string, name: string): string => {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)
  if (match?.[1] === undefined) throw new Error(`missing --${name}`)
  return match[1]
}

describe('UI token file', () => {
  it('defines --caution with the one agreed value in both theme blocks', () => {
    expect(dark).toMatch(/--caution:\s*#c48a1a;/)
    expect(light).toMatch(/--caution:\s*#a2691a;/)
  })

  it('defines the three metric sizes in both theme blocks', () => {
    for (const block of [dark, light]) {
      expect(block).toMatch(/--font-metric-sm:\s*24px;/)
      expect(block).toMatch(/--font-metric-md:\s*30px;/)
      expect(block).toMatch(/--font-metric-lg:\s*42px;/)
    }
  })

  /**
   * 阅读字号三档与它们的行高：列表行的标题 12、meta 11、分组标题 11.5。
   *
   * 这几个数以前在壳层与产品里各写各的，同一屏出现三档、同一张卡两处差 0.5px。它们现在只在
   * 这里出现一次——两个主题块都要有，且值就是这个数：改值等于改所有列表行的排版，必须是
   * 一次带着界面签字的独立改动，不是顺手调一点。
   */
  it('defines the reading type scale and its line heights in both theme blocks', () => {
    for (const block of [dark, light]) {
      expect(block).toMatch(/--font-body:\s*12px;/)
      expect(block).toMatch(/--line-body:\s*1\.5;/)
      expect(block).toMatch(/--font-meta:\s*11px;/)
      expect(block).toMatch(/--line-meta:\s*1\.5;/)
      expect(block).toMatch(/--font-section:\s*11\.5px;/)
      expect(block).toMatch(/--line-section:\s*1\.6;/)
      expect(block).toMatch(/--font-card-title:\s*13px;/)
      expect(block).toMatch(/--line-card-title:\s*1\.4;/)
      expect(block).toMatch(/--font-page-title:\s*16px;/)
      expect(block).toMatch(/--line-page-title:\s*1\.35;/)
    }
  })

  it('keeps --warning as an alias of --caution, not a second yellow', () => {
    expect(dark).toMatch(/--warning:\s*var\(--caution\);/)
    expect(light).toMatch(/--warning:\s*var\(--caution\);/)
    expect(css).not.toMatch(/--warning:\s*#/)
  })

  /**
   * 层级 token 与主题无关：只在 `:root` 定义一次，**不进浅色块**。
   *
   * 这条是**棘轮**（防数值倒退/重复），不是行为负向验证：行为在真机上看，这里只钉住顺序与来源。
   *
   * 2026-12-10 用户定「悬浮钮层级应该最高」：它要压过卡片、页签内容、产品抽屉面板与抽屉遮罩
   * （antd 遮罩 1000），所以 `--layer-agent-dock` 放在 1150 之上、1200（右键菜单）之下。
   * 2026-12-06 `768617cc0` 退役了旧产品浮钮（连同 `--mi-agent-floating-z`），这里改钉现役这一档。
   *
   * 两条退化方向都要红：把停靠钮调回 1000 以下（又会被遮罩压住）、或让菜单低于它（角落菜单被盖）。
   */
  it('keeps the dock above the antd modal layer and below the context menu, by token only', () => {
    expect((css.match(/--layer-modal-top\s*:/g) ?? [])).toHaveLength(1)
    expect(dark).toMatch(/--layer-modal-top:\s*1150;/)
    expect(light).not.toMatch(/--layer-modal-top/)

    expect((css.match(/--layer-agent-dock\s*:/g) ?? [])).toHaveLength(1)
    expect(dark).toMatch(/--layer-agent-dock:\s*1180;/)
    expect(light).not.toMatch(/--layer-agent-dock/)

    const dockCss = readFileSync(join(ROOT, 'platform/ui/components/agent-dock/agentDock.css'), 'utf8')
    const menuCss = readFileSync(join(ROOT, 'platform/ui/components/menu/contextMenu.css'), 'utf8')
    const menu = Number(/z-index:\s*(\d+)/.exec(menuCss)?.[1])
    const top = Number(/--layer-modal-top:\s*(\d+)/.exec(css)?.[1])
    const dockLayer = Number(/--layer-agent-dock:\s*(\d+)/.exec(css)?.[1])

    // 停靠钮的 z-index 只许来自 token：字面量就是第二份层级表（不许出现 9999 那种魔法值）。
    expect(dockCss).toMatch(/\.agent-dock__button\s*\{[^}]*z-index:\s*var\(--layer-agent-dock\)/u)
    expect(dockCss).not.toMatch(/\.agent-dock__button\s*\{[^}]*z-index:\s*\d/u)

    // antd 的 1000 是 rc-dialog 内联的，不是我们的 token，只能当常量比较。
    expect(top).toBeGreaterThan(1000)
    expect(dockLayer).toBeGreaterThan(top)
    expect(menu).toBeGreaterThan(dockLayer)
  })

  it('has no colour fallback at the call site', () => {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(withoutComments).not.toMatch(/var\([^)]*,\s*#/)
  })

  /**
   * `--surface-raised` 的对比度**算出来**，不靠眼睛看。
   *
   * 这条判据的来源是封版那天的一句：可算的对比度不要留给眼睛，眼睛只判「这个信号该不该由
   * 底色承担」。所以方向对不对、够不够，一律跑算式——以后谁再动这个 token，红了就知道。
   *
   * 两个条件缺一不可：
   * ① 两套主题都 > 1.1：低于这个数，「浮起」在屏幕上看不出来；
   * ② 必须**比被它替换掉的值大**：`--surface-raised` 曾经是 `--surface-strong` 的别名，
   *    深色下那个值比容器更暗（#191d23 对 #222832 = 1.14），所以选中态读成「陷下去」。
   *    只判 ① 会放过「更暗但对比更高」的值——那是同一个 bug 换个方向。
   */
  it('keeps --surface-raised lighter than its container in both themes, by more than the alias it replaced', () => {
    // 容器的两个值住在壳层的 `styles.css` 里，不在这个文件——**这本身是一处该收拢的债**：
    // 判断 `--surface-raised` 够不够，必须同时读两个层。所以这里跨过去读，并把这件事写下来，
    // 而不是在测试里硬编码两个色值——硬编码的色值会在下一次调色时悄悄过期。
    const shell = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
    const shellDark = shell.slice(shell.indexOf(':root {'), shell.indexOf(':root[data-theme="light"]'))
    const shellLight = shell.slice(shell.indexOf(':root[data-theme="light"]'), shell.indexOf(':root[data-platform='))

    for (const [block, shellBlock] of [
      [dark, shellDark],
      [light, shellLight]
    ] as const) {
      const container = hexOf(shellBlock, 'surface-soft')
      const raised = hexOf(block, 'surface-raised')
      const replaced = hexOf(shellBlock, 'surface-strong')

      // ① 看得出是一层。
      expect(contrast(raised, container)).toBeGreaterThan(1.1)
      // ② 方向必须朝亮，而且比原来那个别名更好——否则就是「更暗但更有对比」的同一个 bug。
      expect(luminance(raised)).toBeGreaterThan(luminance(container))
      expect(contrast(raised, container)).toBeGreaterThan(contrast(replaced, container))
    }
  })

  /**
   * `--caution` 做 11px 文字压在设计稿说的浮层底上，两套主题都必须过 4.5:1。
   *
   * 这条不是形式主义：时钟环的名字浮层里，**预期值就是 `--caution` 的橘色**（2026-11 用户定，
   * 数字单独一层、整行不染）。浅色主题实测只有 4.59——比阈值高 0.09，谁把橘色调浅一点，
   * 第一眼坏在浅色上。浮层底取 antd 的 `colorBgElevated`（`WINDOW_ANTD_COLOR_TOKENS`），
   * 不在这里写第二个色值：主题改色时这条会跟着一起量。
   */
  it('keeps --caution readable as expectation text on the elevated surface', () => {
    for (const variant of ['dark', 'light'] as const) {
      const block = variant === 'dark' ? dark : light
      const expectText = hexOf(block, 'caution')
      const surface = WINDOW_ANTD_COLOR_TOKENS[variant].colorBgElevated
      expect(contrast(expectText, surface), `${variant}：${expectText} 压在 ${surface} 上`)
        .toBeGreaterThanOrEqual(4.5)
    }
  })

  /**
   * `--danger` 当**正文**压 `--surface` 时，两套主题都必须过 4.5:1。
   *
   * `check:danger-color` 只数出现次数、不量对比度：谁把红调一点，计数不变、门禁照样绿，字就掉到 4.5
   * 以下。深色现值 `#e04a4f` 压 `#14171c` 是 4.5009——余量 0.0009，再深一点就破线；浅色 5.3276。
   * 两处 `--danger` / `--surface` 都住在壳层 `styles.css` 的两个主题块里，跨块读法与上面两条同源。
   * 这是**正文**判据；下面那条 3:1 的是月格红点，两件事不互相顶替。
   */
  it('keeps --danger readable as body text on --surface, in both themes', () => {
    const shell = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
    const blocks = {
      dark: shell.slice(shell.indexOf(':root {'), shell.indexOf(':root[data-theme="light"]')),
      light: shell.slice(shell.indexOf(':root[data-theme="light"]'), shell.indexOf(':root[data-platform='))
    } as const
    for (const theme of ['dark', 'light'] as const) {
      const danger = hexOf(blocks[theme], 'danger')
      const surface = hexOf(blocks[theme], 'surface')
      expect(contrast(danger, surface), `${theme === 'dark' ? '深色' : '浅色'}：${danger} 压在 ${surface} 上`)
        .toBeGreaterThanOrEqual(4.5)
    }
  })

  /**
   * 深色 `--danger` 当**非文字危险标记**（月格里那颗红点）用时，量的是它实际压着的两种格子底色，
   * 门槛是图形 3:1——不是正文的 4.5（正文那条归 `check:danger-color` 的基线，两件事不互相顶替）。
   *
   * 两种底色都是默认态：普通格的 `--surface`，和「今天 + 选中」那一格的
   * `color-mix(in srgb, var(--accent) 12%, var(--surface))`（`styles.css` 里就这一条算式，这里照它算）。
   * 旧值 `#d9393e` 在这两格上是 3.94 / **2.87**：普通格过、默认选中那格不过——所以把它改回去，这条必红。
   * 口径见 `docs/ui-rules.md`（2026-11-26）：够不到就改 token 或改底色，不许按格调色、不许登记例外。
   */
  it('keeps the dark danger mark legible on the two cell fills it is drawn on', () => {
    const shell = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
    const shellDark = shell.slice(shell.indexOf(':root {'), shell.indexOf(':root[data-theme="light"]'))
    const danger = hexOf(shellDark, 'danger')
    const surface = hexOf(shellDark, 'surface')
    const selectedToday = mixSrgb(hexOf(shellDark, 'accent'), surface, 0.12)

    expect(contrast(danger, surface), `深色 ${danger} 压在普通格 ${surface} 上`).toBeGreaterThanOrEqual(3)
    expect(contrast(danger, selectedToday), `深色 ${danger} 压在「今天+选中」格 ${selectedToday} 上`)
      .toBeGreaterThanOrEqual(3)
  })

  /**
   * `--info-mark` 是**非文字信息标记**（当前唯一使用处：月格上边缘的期权交割蓝线），所以量它压着的
   * 三种格子底色：普通格 `--surface`、hover 格（`--accent` 6% 压 surface）、「今天 + 选中」格（12%）。
   * 门槛是图形 3:1，不是正文 4.5——它不承载任何句子。
   *
   * 两种主题都要量，而且方向不同（架构师 `bf28a2b3f`）：**深色往暗、浅色往浅**都会掉到 3 以下。
   * 数字对现在的值：深 5.61 / 4.87 / 4.09，浅 4.84 / 4.48 / 4.13。
   */
  it('keeps the info-mark legible on the three cell fills it can sit on, in both themes', () => {
    const shell = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
    const shellBlocks = {
      dark: shell.slice(shell.indexOf(':root {'), shell.indexOf(':root[data-theme="light"]')),
      light: shell.slice(shell.indexOf(':root[data-theme="light"]'), shell.indexOf(':root[data-platform='))
    } as const
    const tokenBlocks = { dark, light } as const

    for (const theme of ['dark', 'light'] as const) {
      const mark = hexOf(tokenBlocks[theme], 'info-mark')
      const surface = hexOf(shellBlocks[theme], 'surface')
      const accent = hexOf(shellBlocks[theme], 'accent')
      const fills = {
        普通格: surface,
        'hover 格（accent 6%）': mixSrgb(accent, surface, 0.06),
        '今天+选中格（accent 12%）': mixSrgb(accent, surface, 0.12)
      }
      for (const [name, fill] of Object.entries(fills)) {
        expect(contrast(mark, fill), `${theme}：${mark} 压在${name} ${fill} 上`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  /** `--info-mark` 只许在这张表里按主题各定义一次：第二处定义就是第二个颜色来源。 */
  it('defines --info-mark once per theme and nowhere else', () => {
    expect(css.match(/--info-mark\s*:/g) ?? []).toHaveLength(2)
    expect(dark).toMatch(/--info-mark:\s*#4c8dff;/)
    expect(light).toMatch(/--info-mark:\s*#2a6fd6;/)
  })

  /**
   * 遮罩**只有一个值**（架构师 2026-11-26 签，`644367d1c` 已把口径写进 ui-rules）。
   *
   * 自绘层读 `--scrim`，antd 的 Drawer/Modal 读 `colorBgMask`——两边必须是同一个 rgba。
   * 这条棘轮就是「一个值」的判据：改任一边（哪怕只换 alpha 的写法）都会红。
   * 45% 是 antd 出厂那一档、用户已经看过的那一档；58% 只是两处字面量，没有设计记录。
   */
  it('keeps --scrim and antd colorBgMask at one and the same rgba', () => {
    const alphas = [dark, light].map((block) => /--scrim:\s*rgb\(0 0 0 \/ (\d+)%\)/.exec(block)?.[1])
    // 两个主题块各写一次、且同值：只写一个块，另一个主题就退化成继承。
    expect(alphas[0]).toBeDefined()
    expect(alphas[1]).toBe(alphas[0])
    expect(css.match(/--scrim\s*:/g) ?? []).toHaveLength(2)

    const expected = Number(alphas[0]) / 100
    for (const variant of ['dark', 'light'] as const) {
      // 比**数**不比写法：`0.5` 与 `0.50` 是同一个遮罩，棘轮咬的是值，不是字体。
      const mask = /rgba\(0, 0, 0, ([\d.]+)\)/.exec(WINDOW_ANTD_COLOR_TOKENS[variant].colorBgMask)?.[1]
      expect(Number(mask), `${variant} 的 colorBgMask 与 --scrim 不是同一个值`).toBe(expected)
    }
  })

  /**
   * 浅色面板与「遮罩合成底」仍要分得开：面板 `--surface` 对 `--bg` 压上遮罩后的底色 ≥ 3:1
   * （实测 3.36）。扣住这个下限，是为了「有人把 alpha 一路调低、遮罩变成看不见的薄膜」时会红。
   *
   * 深色**不作判据**：深色 `--bg` 本来就只有 #0b0d10，任何 alpha 的合成底对面板都只有 1.13 上下
   * （45% 是 1.12）——那一档的分离由 `--border` 与面板外阴影承担，遮罩不负责，断言它等于钉死一个
   * 物理上到不了的数。
   */
  it('keeps the light panel separable from the background the scrim dims', () => {
    const shell = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
    const lightShell = shell.slice(shell.indexOf(':root[data-theme="light"]'), shell.indexOf(':root[data-platform='))

    const alpha = Number(/--scrim:\s*rgb\(0 0 0 \/ (\d+)%\)/.exec(light)?.[1]) / 100
    // 遮罩是纯黑半透明：合成后每个通道乘 `1 - alpha`（sRGB 里就是这么算的，不是线性光）。
    const dimmed = `#${(hexOf(lightShell, 'bg').slice(1).match(/.{2}/gu) ?? [])
      .map((pair) => Math.round(parseInt(pair, 16) * (1 - alpha)).toString(16).padStart(2, '0'))
      .join('')}`

    expect(contrast(hexOf(lightShell, 'surface'), dimmed)).toBeGreaterThanOrEqual(3)
  })

  /**
   * `--pnl-gain` / `--pnl-loss`：只用于盈亏/收益数值文字着字（2026-12-22 §12）。
   * 不用于状态词、普通数字或实底，也不用 `--success` / `--danger` 顶替。
   * 判据按它实际会压着的三种表面量：`--surface` / `--surface-soft` / `--surface-raised`，两主题都 ≥4.5:1。
   */
  it('defines --pnl-gain and --pnl-loss in both themes, distinct from status colours and >= 4.5:1 on every surface', () => {
    const shell = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
    const shellBlocks = {
      dark: shell.slice(shell.indexOf(':root {'), shell.indexOf(':root[data-theme="light"]')),
      light: shell.slice(shell.indexOf(':root[data-theme="light"]'), shell.indexOf(':root[data-platform='))
    } as const
    const tokenBlocks = { dark, light } as const

    for (const theme of ['dark', 'light'] as const) {
      for (const name of ['pnl-gain', 'pnl-loss']) {
        expect(css.match(new RegExp(`--${name}\\s*:`, 'g')) ?? [], `${name} 定义次数`).toHaveLength(2)
        expect(hexOf(tokenBlocks[theme], name), `${theme} --${name} 必须是字面色值`).toMatch(/^#[0-9a-f]{6}$/i)
        expect(tokenBlocks[theme]).not.toMatch(new RegExp(`--${name}:\\s*var\\(--(success|danger)\\)`))
      }
      expect(hexOf(tokenBlocks[theme], 'pnl-gain')).not.toBe(hexOf(tokenBlocks[theme], 'success'))
      expect(hexOf(tokenBlocks[theme], 'pnl-loss')).not.toBe(hexOf(shellBlocks[theme], 'danger'))

      const fills = {
        '--surface': hexOf(shellBlocks[theme], 'surface'),
        '--surface-soft': hexOf(shellBlocks[theme], 'surface-soft'),
        '--surface-raised': hexOf(tokenBlocks[theme], 'surface-raised')
      }
      for (const name of ['pnl-gain', 'pnl-loss']) {
        for (const [fillName, fill] of Object.entries(fills)) {
          expect(contrast(hexOf(tokenBlocks[theme], name), fill), `${theme} --${name} on ${fillName}`)
            .toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
})
