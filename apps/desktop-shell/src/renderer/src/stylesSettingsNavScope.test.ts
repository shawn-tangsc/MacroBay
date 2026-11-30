import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 1080 以下的「菜单做成一行扁平标签」只属于**设置页**，不属于复用同一个类名的配置抽屉。
 *
 * 2026-12-01 真机缺陷：抽屉里的七屏菜单（数据源 / 采集与数据 / …）在窗口 ≤1080 时被这条媒体查询
 * 压成横向滚动条——抽屉的 208px 菜单列塞不下七个横排项，字被截断、内容被推到右边，左侧留一大条空白。
 * 抽屉的菜单与设置页的菜单共用 `.settings-nav` 这套类名，所以这条覆写必须带 `.settings-layout` 前缀。
 *
 * 判据：`@media (max-width: 1080px)` 里任何提到 `settings-nav` 的选择器，每一段都必须以
 * `.settings-layout` 开头。给别的容器用，就得自己带上自己的前缀。
 */
const STYLES = join(__dirname, 'styles.css')

function mediaBlock(source: string, header: string): string {
  const blocks: string[] = []
  let cursor = 0
  for (;;) {
    const start = source.indexOf(header, cursor)
    if (start < 0) break
    const open = source.indexOf('{', start)
    let depth = 0
    let end = source.length
    for (let index = open; index < source.length; index += 1) {
      if (source[index] === '{') depth += 1
      if (source[index] === '}') {
        depth -= 1
        if (depth === 0) {
          end = index
          break
        }
      }
    }
    blocks.push(source.slice(open + 1, end))
    cursor = end
  }
  return blocks.join('\n')
}

/** 选择器行（以 `{` 结尾、含 settings-nav 的那些），返回每一段选择器。 */
function navSelectors(block: string): string[][] {
  return block
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.endsWith('{') && line.includes('settings-nav'))
    .map((line) => line.slice(0, -1).split(',').map((part) => part.trim()))
}

describe('narrow-window nav override belongs to the settings page only', () => {
  const block = mediaBlock(readFileSync(STYLES, 'utf8'), '@media (max-width: 1080px)')

  it('finds the media block and the nav rules inside it', () => {
    // 空转守卫比没有守卫更糟：块没找到、或里面一条 nav 规则都没有时要红，不能安静通过。
    expect(block.length).toBeGreaterThan(0)
    expect(navSelectors(block).length).toBeGreaterThan(0)
  })

  it('scopes every settings-nav selector to .settings-layout', () => {
    const unscoped = navSelectors(block)
      .flat()
      .filter((selector) => !selector.startsWith('.settings-layout'))
    expect(unscoped).toEqual([])
  })
})
