import { describe, expect, it } from 'vitest'

import {
  ZODIAC_AVATAR_IDS,
  ZODIAC_AVATAR_LABELS,
  ZODIAC_AVATAR_SHAPES,
  type ZodiacAvatarId
} from './zodiacAvatarShapes'

/**
 * 形状表的数据守卫（设计交付 `ACCEPTANCE.md` 的口径固化）。
 *
 * 这张表是**产品数据**：12 只、顺序固定、几何落在 4–96 的画布里、眼睛是挖孔、可见 path 不写死色相。
 * 它同时喂给平台 `VectorAvatar`，所以错一条就等于界面上有一只画歪的动物，而且**没有任何编译错**——
 * 所以要用例钉住，不能靠人看。
 */

/** 从 `d` 里取出所有坐标对：命令字母都不带负号，所以数字流按 x,y,x,y… 成对读。 */
function pointsOf(d: string): [number, number][] {
  const numbers = (d.match(/-?\d+(?:\.\d+)?/gu) ?? []).map(Number)
  const points: [number, number][] = []
  for (let index = 0; index + 1 < numbers.length; index += 2) points.push([numbers[index]!, numbers[index + 1]!])
  return points
}

/** 交付的画布留白：所有点必须在 4–96 之间（贴边会被裁掉，出界就是画到框外）。 */
function boundsAreInside(d: string): boolean {
  const points = pointsOf(d)
  if (points.length === 0) return false
  return points.every(([x, y]) => x >= 4 && x <= 96 && y >= 4 && y <= 96)
}

const ALL_IDS = ZODIAC_AVATAR_IDS as readonly ZodiacAvatarId[]

describe('生肖形状表：12 只、顺序固定', () => {
  it('has exactly the twelve ids in the agreed order', () => {
    expect([...ALL_IDS]).toEqual([
      'rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig'
    ])
    expect(Object.keys(ZODIAC_AVATAR_SHAPES)).toHaveLength(12)
    // 序号就是顺序：1..12 各一次，不从表里另存一份「第几号」。
    expect(ALL_IDS.map((id) => ZODIAC_AVATAR_LABELS[id].order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })

  it('gives every id a name and a body', () => {
    for (const id of ALL_IDS) {
      expect(ZODIAC_AVATAR_LABELS[id].zodiac.trim(), id).not.toBe('')
      expect(ZODIAC_AVATAR_SHAPES[id].body.startsWith('M'), id).toBe(true)
    }
  })
})

describe('生肖形状表：几何在画布里', () => {
  it('keeps every point of every visible path inside the 4–96 drawing area', () => {
    for (const id of ALL_IDS) {
      const shape = ZODIAC_AVATAR_SHAPES[id]
      const paths = [shape.body, shape.shade, shape.light, ...(shape.paints ?? []).map((paint) => paint.d)]
        .filter((path): path is string => path !== undefined)
      for (const path of paths) expect(boundsAreInside(path), `${id} 有坐标出界`).toBe(true)
    }
  })

  it('never produces a negative coordinate', () => {
    for (const id of ALL_IDS) {
      const shape = ZODIAC_AVATAR_SHAPES[id]
      const paths = [shape.body, shape.shade, shape.light, ...(shape.paints ?? []).map((paint) => paint.d)]
        .filter((path): path is string => path !== undefined)
      for (const path of paths) expect(/(?:^|[L])-\d/u.test(path), `${id} 有负坐标`).toBe(false)
    }
  })

  it('keeps every animal a different silhouette', () => {
    const bodies = ALL_IDS.map((id) => ZODIAC_AVATAR_SHAPES[id].body)
    // 两两不同：共用轮廓就分不出「这是哪一只」，而那正是这套头像的全部意义。
    expect(new Set(bodies).size).toBe(12)
  })

  it('cuts exactly two eyes per animal, each a five-number capsule', () => {
    for (const id of ALL_IDS) {
      const eyes = ZODIAC_AVATAR_SHAPES[id].eyes
      expect(eyes, id).toHaveLength(2)
      for (const eye of eyes) {
        expect(eye, id).toHaveLength(5)
        for (const value of eye) expect(Number.isFinite(value), `${id} 的眼睛坐标必须是数字`).toBe(true)
      }
    }
  })

  it('keeps each animal to a sane path count (a silhouette, not a haystack)', () => {
    for (const id of ALL_IDS) {
      const shape = ZODIAC_AVATAR_SHAPES[id]
      const count = 1 + (shape.shade === undefined ? 0 : 1) + (shape.light === undefined ? 0 : 1) + (shape.paints ?? []).length
      expect(count, `${id} 的 path 太多了`).toBeLessThanOrEqual(8)
    }
  })

  it('never hard-codes a hue in a visible path — colour comes from the ink token', () => {
    for (const id of ALL_IDS) {
      const shape = ZODIAC_AVATAR_SHAPES[id]
      const paths = [shape.body, shape.shade, shape.light, ...(shape.paints ?? []).map((paint) => paint.d)]
        .filter((path): path is string => path !== undefined)
      for (const path of paths) expect(path, `${id} 的几何里出现了颜色`).not.toMatch(/#[0-9a-f]{3,8}/iu)
    }
  })
})
