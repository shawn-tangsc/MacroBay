import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The standard is only worth having if the next page cannot quietly fork it. These guards read the
 * tree instead of a component, because the drift they catch is *new* code that never imported the
 * standard at all.
 */
const repoRoot = resolve(import.meta.dirname, '../../../..')
const sourceRoots = ['apps/desktop-shell/src/renderer/src', 'products', 'platform', 'capabilities']
const standardCss = 'platform/ui/components/loading/loadingState.css'

/**
 * 设计稿动画的**具名例外**（不是放行名单）：用户 2026-12-17 确认的首页静态视觉稿把星座脉冲
 * （`mbh-pulse`）与在线点闪烁（`mbh-blink`）画进了设计，要求「1:1 照设计、零发挥」；
 * 它们不是加载提示，也不是可删的装饰。例外必须写理由，且样式表必须带 `prefers-reduced-motion`
 * 停动降级——缺了降级就不算合法例外。两条动效守卫（常驻 infinite、常驻 rotate(360deg)）都认这份
 * 例外表：设计定稿的常驻装饰同样不是加载提示，降级条件相同。
 */
const DESIGNED_MOTION_EXCEPTIONS: ReadonlyArray<{ path: string; reason: string }> = [
  {
    path: 'apps/desktop-shell/src/renderer/src/shell/home/home.css',
    reason: '首页静态视觉稿的星座脉冲/在线点闪烁（2026-12-17 用户确认，1:1 照设计），带 prefers-reduced-motion 停动'
  },
  {
    path: 'capabilities/we-media/ui/newsroom/newsroom.css',
    reason:
      '巳蛇·新闻编辑部 22:48 设计稿的常驻装饰动效 1:1（轨道/光晕/状态点脉冲，用户 2026-12-22 定样式与动画不改设计），带 prefers-reduced-motion 停动'
  },
  {
    path: 'capabilities/intelligence/ui/bazaar/bazaar.css',
    reason:
      '申猴·情报黑市 v2 设计稿的常驻装饰动效 1:1（全息盘/立绘呼吸/脉冲/进度条，只在忙碌态 data-task="busy" 播放，空闲态静止，带 prefers-reduced-motion 停动）'
  },
  {
    path: 'capabilities/derivatives/ui/cockpit/detail/dogDetail.css',
    reason:
      '戌狗详情页设计稿的常驻装饰动效 1:1（脉冲/呼吸/扫描/全息盘/光晕，用户 2026-12-22 定样式与动画不改设计），带 prefers-reduced-motion 停动（dcdaa5222）'
  },
  {
    path: 'capabilities/event-trade/ui/workbench/dragonWorkbench.css',
    reason:
      '辰龙工作台 12-24 设计稿的常驻装饰动效 1:1（立绘呼吸/全息盘三环/舞台脉冲，用户 2026-12-24 定静态版照稿），带 prefers-reduced-motion 停动与页签不活动 paused'
  },
  {
    path: 'capabilities/event-watch/ui/workbench/oxWorkbench.css',
    reason:
      '丑牛事件工作台 12-23 设计稿的常驻装饰动效 1:1（舞台粒子网/全息盘三环/扫光/beam/状态点脉冲，用户 2026-12-23 定与巳蛇、申猴主页一致），带 prefers-reduced-motion 停动与页签不活动 paused'
  },
  {
    path: 'products/crypto/desktop/pages/rooster-analysis/roosterDesign.css',
    reason:
      '酉鸡策略页设计稿的常驻装饰动效 1:1（立绘呼吸/扫描/全息盘三环/扫光/beam/状态点脉冲，用户 12-27 设计稿还原），带 prefers-reduced-motion 停动'
  }
]
function walk(root: string, extensions: readonly string[]): string[] {
  const found: string[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      found.push(...walk(path, extensions))
    } else if (extensions.some((extension) => entry.name.endsWith(extension))) {
      found.push(path)
    }
  }
  return found
}

function relative(path: string): string {
  return path.slice(repoRoot.length + 1)
}

/** 注释里提到 `infinite` 不算动效：判据看的是真声明，不是解释这句话的注释。 */
function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, '')
}

const files = sourceRoots.flatMap((root) => walk(resolve(repoRoot, root), ['.ts', '.tsx', '.css']))
const productionFiles = files.filter((path) => !/\.test\.(ts|tsx)$/.test(path))

describe('the loading standard', () => {
  it('no stylesheet animates forever except the loading state itself', () => {
    /**
     * 2026-12-13（用户：「去掉左右的 css 动画」「这种耗能的动画都删掉」）。
     *
     * 上一个用例只挡「rotate(360deg) 与 infinite 同时出现」，于是两个 5px 状态点用
     * `opacity` + `box-shadow` 的无限脉冲从缝里过去了 —— 它们不转，但同样是「屏幕闲着还在动」。
     * 现在判据放到最根上：**`infinite` 只许加载态自己写**。等的是「正在读」，那本来就该一直动；
     * 状态点是「现在是这样」，静止即可，颜色与状态词都不动。
     *
     * 另：SMIL 不属于 CSS，另由 `cockpitArtworkMotion.test.ts` 守（资产里出现 `animate*` 即红）。
     */
    const offenders = productionFiles
      .filter((path) => path.endsWith('.css'))
      .filter((path) => /\binfinite\b/.test(withoutComments(readFileSync(path, 'utf8'))))
      .map(relative)
      .filter((path) => path !== standardCss)
      .filter((path) => !DESIGNED_MOTION_EXCEPTIONS.some((exception) => exception.path === path))

    expect(offenders).toEqual([])
  })
  it('keeps each designed-motion exception justified and reduced-motion safe', () => {
    for (const exception of DESIGNED_MOTION_EXCEPTIONS) {
      expect(exception.reason.trim().length, exception.path).toBeGreaterThan(0)
      const css = readFileSync(resolve(repoRoot, exception.path), 'utf8')
      expect(css, `${exception.path} must stop motion under prefers-reduced-motion`).toContain('prefers-reduced-motion')
      expect(css, `${exception.path} must turn animations off in that block`).toContain('animation: none')
    }
  })
  it('keeps rotation-for-its-own-sake out: only the loading state may rotate forever', () => {
    /**
     * 2026-12-09：**具名例外撤回**（时钟卡的流光原本常驻自转 8s，实测让 GPU 一直忙）。
     * 现在的判据不是「谁都不许写 rotate(360deg)」——一次性扫光/摆动的关键帧照样用它，
     * 那是一次过渡，不是「正在加载」的暗示。被禁的是**常驻旋转**：
     * `rotate(360deg)` 与 `infinite` 同时出现在一份样式表里，只许是加载态自己。
     */
    const rotating = productionFiles
      .filter((path) => path.endsWith('.css'))
      .filter((path) => {
        const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
        return /rotate\(\s*360deg\s*\)/.test(css) && /\binfinite\b/.test(css)
      })
      .map(relative)
      .filter((path) => !DESIGNED_MOTION_EXCEPTIONS.some((exception) => exception.path === path))

    expect(rotating.sort()).toEqual([standardCss])
  })

  it('is the only spinner glyph — no component keeps a static loader icon', () => {
    const offenders = productionFiles
      .filter((path) => path.endsWith('.tsx'))
      .filter((path) => /\b(Loader2|LoaderCircle)\b/.test(readFileSync(path, 'utf8')))
      .map(relative)

    expect(offenders).toEqual([])
  })

  it('is not bypassed by a locally animated ".spin" class', () => {
    const offenders = productionFiles
      .filter((path) => path.endsWith('.css'))
      .filter((path) => /\.spin\b/.test(readFileSync(path, 'utf8')))
      .map(relative)

    expect(offenders).toEqual([])
  })
})
