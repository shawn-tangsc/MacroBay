// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { BYPASS_EMBED_LOG_PREFIX } from './bypassEmbedEvents'
import { describeLayoutChain } from './BypassEmbedSurface'

/**
 * 诊断链的两条判据（2026-12-05 页签塌成一条之后补的）。
 *
 * 为什么需要：我在自搭页面里量到 780 就当成好了——因为复刻页没有真实链上的某一层。
 * 真机的数只有壳层里有，所以每次 attach 打一条「逐层高度」的日志；下次再塌能直接读出哪一层先塌。
 *
 * 两条：
 *  - 前缀必须和主进程的转发前缀一致（否则这条日志根本进不了 app.log，等于没留痕）；
 *  - 链必须真的逐层往上读，不是只读自己那一层。
 */

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')

describe('诊断日志前缀：两边必须同一个值', () => {
  it('渲染层常量 == 主进程的转发前缀', () => {
    const main = read('platform/desktop/main/bypassEmbed/bypassEmbedMenu.ts')
    const declared = /export const BYPASS_EMBED_PROBE_PREFIX = '([^']+)'/u.exec(main)?.[1]
    expect(declared).toBe(BYPASS_EMBED_LOG_PREFIX)
  })
})

describe('布局链诊断：逐层往上读', () => {
  it('从被量元素起，把祖先按「类名=高度」列出来', () => {
    const outer = document.createElement('div')
    outer.className = 'workspace-page-body'
    const page = document.createElement('div')
    page.className = 'bypass-embed-page'
    const surface = document.createElement('div')
    surface.className = 'bypass-embed-page__surface'
    page.append(surface)
    outer.append(page)
    document.body.append(outer)

    const chain = describeLayoutChain(surface, 3)
    const levels = chain.split(' < ')
    expect(levels).toHaveLength(3)
    expect(levels[0]).toContain('bypass-embed-page__surface=')
    expect(levels[1]).toContain('bypass-embed-page=')
    expect(levels[2]).toContain('workspace-page-body=')
    // 浅挖会把外层（真正决定高度的那一层）漏掉——这正是上次量错的形态。
    expect(levels[2]).not.toContain('bypass-embed-page=')

    outer.remove()
  })

  it('元素不存在时返回空串，不抛', () => {
    expect(describeLayoutChain(null)).toBe('')
  })
})
