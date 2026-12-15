import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { VECTOR_AVATAR_MOTIONS } from './VectorAvatar'

/**
 * `prefers-reduced-motion` 必须**四档都覆盖**，而且只留透明度/亮度——位移与缩放要归零。
 *
 * 为什么逐档写而不是一条 `animation: none`：那样连「有新东西」的提亮也一起删掉了，信息跟着动效
 * 没了。所以这里的判据是两条：① 四档各自在媒体块里有自己的规则；② 媒体块里一个 `transform`
 * 都不许出现（归零要写得很明确，不能靠继承）。
 */

const css = readFileSync(join(__dirname, 'vectorAvatar.css'), 'utf8')

/** 只取那个媒体块本身：它后面还有关键帧，不能截到文件尾。 */
function mediaBlock(text: string): string {
  const start = text.indexOf('@media (prefers-reduced-motion: reduce)')
  if (start < 0) return ''
  let depth = 0
  for (let index = text.indexOf('{', start); index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1)
    }
  }
  return text.slice(start)
}

describe('VectorAvatar：减少动效下四档都覆盖', () => {
  const reduced = mediaBlock(css)

  it('has a rule for every motion tier, not just one blanket rule', () => {
    expect(reduced).not.toBe('')
    for (const motion of VECTOR_AVATAR_MOTIONS) {
      expect(reduced, `${motion} 档没有覆盖`).toContain(`[data-motion='${motion}']`)
    }
  })

  it('zeroes movement and scale there, leaving only opacity or brightness', () => {
    // 位移/缩放一律归零：媒体块里不许出现 transform（写 none 也不必要——根本别给）。
    expect(reduced).not.toMatch(/transform\s*:/u)
    expect(reduced).not.toMatch(/translate[XY]?\(/u)
    expect(reduced).not.toMatch(/scale\(/u)
    // 但信息还在：提亮 / 透明度必须出现。
    expect(reduced).toMatch(/opacity|brightness/u)
  })

  it('still gives "something new" and "working" a visible signal without motion', () => {
    // 这两档在静止版里靠关键帧的透明度/亮度表达，而不是「什么都不动」。
    expect(css).toMatch(/@keyframes vector-avatar-fresh-still/u)
    expect(css).toMatch(/@keyframes vector-avatar-working-still/u)
    const freshStill = css.slice(css.indexOf('@keyframes vector-avatar-fresh-still'))
    const workingStill = css.slice(css.indexOf('@keyframes vector-avatar-working-still'))
    for (const block of [freshStill, workingStill]) {
      const body = block.slice(0, block.indexOf('}'))
      expect(body).not.toMatch(/transform|translate|scale/u)
      expect(body).toMatch(/opacity|brightness/u)
    }
  })
})
