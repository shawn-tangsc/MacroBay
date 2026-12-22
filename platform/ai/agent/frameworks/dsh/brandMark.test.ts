import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { BRAND_MARK_DATA_URL, BRAND_MARK_SVG } from './brandMark.ts'

/**
 * 内联标记的判据（2026-12-04）。
 *
 * 主进程读不到渲染层那份资源（Vite 打进了渲染层包），旁路页又是另一个源、样式里引不到文件，
 * 所以只能内联一份源文本。**这份拷贝必须与源文件逐字一致**，否则两处标记会各长一样，
 * 而且没有任何报错——只有用户看得出「左上角那个图标跟别处不一样」。
 *
 * 反向判据：改动源文件里的任何一笔（换颜色、改路径）这条就红，逼人同步两份。
 */
const SOURCE_MARK = join(
  process.cwd(),
  'apps/desktop-shell/src/renderer/src/assets/brand/mark.svg'
)

describe('内联的波形标记与源文件一致', () => {
  it('与 apps/desktop-shell/src/renderer/src/assets/brand/mark.svg 逐字相同', () => {
    expect(BRAND_MARK_SVG.trim()).toBe(readFileSync(SOURCE_MARK, 'utf8').trim())
  })

  it('编成 data URL 时把 # 转义掉（否则 CSS 在那里截断颜色，图标缺一半）', () => {
    expect(BRAND_MARK_DATA_URL.startsWith('data:image/svg+xml,')).toBe(true)
    const payload = BRAND_MARK_DATA_URL.slice('data:image/svg+xml,'.length)
    expect(payload).not.toContain('#')
    expect(payload).toContain('%23')
  })
})
