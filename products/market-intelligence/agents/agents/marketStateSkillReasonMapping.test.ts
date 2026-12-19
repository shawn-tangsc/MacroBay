import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 子鼠 skill：`unavailable` 的四个原因必须各自落到读者看到的那一句话（用户 2026-12-09 拍板）。
 *
 * 这是这一档唯一不能含糊的地方——`missing` 与 `insufficient` 的读者说法相反
 * （源没给 vs 读不到），留给模型自己猜就会把「确实没有」写成「拿不到」。
 */
const SKILL = readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'capabilities', 'market-watch', 'skills', 'market-state', 'SKILL.md'), 'utf8')

describe('子鼠 skill：读不到的原因落到读者那一句', () => {
  it('maps every unavailable reason to the reader-facing state', () => {
    for (const reason of ['missing', 'insufficient', 'zero-variance', 'stale']) expect(SKILL).toContain(`\`${reason}\``)
    // 两个缺数据的原因写法相反，各配一句读者说法。
    expect(SKILL).toMatch(/`missing`[\s\S]{0,40}源未给出/u)
    expect(SKILL).toMatch(/`insufficient`[\s\S]{0,40}暂时读不到/u)
    // 另两个不是缺口：没有波动不许补成 0% / 持平；过期读数是旧读数，不是缺口。
    expect(SKILL).toMatch(/`zero-variance`[\s\S]{0,60}持平/u)
    expect(SKILL).toMatch(/`stale`[\s\S]{0,60}旧读数/u)
    // 「尚未公布」是发布口径，不是这四值之一——写清才不会把它套到读数上。
    expect(SKILL).toMatch(/尚未公布[\s\S]{0,40}(日历|发布)/u)
  })
})
