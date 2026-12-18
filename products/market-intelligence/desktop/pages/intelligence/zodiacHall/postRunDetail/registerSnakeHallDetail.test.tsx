import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 分层守卫（用户 2026-12-13）：
 * 殿的默认注册文件只认识 12 个 actorKey 的默认实现，**不许出现任何业务记录类型**
 * （askbot: / postgen: 这些 workKey 前缀属于发帖线）。那两类内容页的分派归发稿线自己的注册文件。
 */
const here = __dirname

describe('殿详情分层的守卫', () => {
  it('zodiacHallDetailDefaults 里不出现业务记录类型与业务内容组件', () => {
    const source = readFileSync(join(here, '..', 'zodiacHallDetailDefaults.tsx'), 'utf8')
    for (const forbidden of ['postgen', 'askbot:', 'PostGenerationDetailContent', 'PostRunDetailBody', 'POST_GENERATION_WORK_KEY_PREFIX']) {
      expect(source).not.toContain(forbidden)
    }
  })

  it('发稿线自己的注册文件：askbot 走老发稿单；postgen 走定稿八块内容页', () => {
    const source = readFileSync(join(here, '../../../../../../../capabilities/we-media/ui/postRunDetail/registerSnakeHallDetail.tsx'), 'utf8')
    expect(source).toContain('askbot:')
    expect(source).toContain('PostRunDetailBody')
    // 用户 2026-12-13 点头定稿：postgen 走新内容页（只 import 现成零件与同一份 CSS）。
    expect(source).toContain('postgen:')
    expect(source).toContain('<PostGenerationDetailContent')
  })
})
