import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The standard is only worth having if the next page cannot quietly fork it. These guards read the
 * tree instead of a component, because the drift they catch is *new* code that never imported the
 * standard at all.
 */
const repoRoot = resolve(import.meta.dirname, '../../../..')
const sourceRoots = ['apps/desktop-shell/src/renderer/src', 'products', 'platform']
const standardCss = 'platform/ui/components/loading/loadingState.css'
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

    expect(offenders).toEqual([])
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
