import { describe, expect, it } from 'vitest'

import { PRODUCT_SKILLS_DEV_DIR, PRODUCT_SKILLS_RESOURCE_DIR, resolveProductSkillsRoot } from './productSkillsRoot'

/**
 * 产品技能根的两条路径（用户 2026-12-06 21:2x）：
 * - **新装**：装完十二只 bot 各自读到自己那份（含辰龙 v2），一份不少；
 * - **升级**：新包换掉 `resourcesPath/skills/product`，技能内容自然就是新的——**不往用户目录复制**，
 *   也就没有「只补不覆盖」把旧技能留住的问题。
 *
 * 下面三条把「打包读哪里、开发读哪里、都没有怎么办」钉死；两处都没有时必须能报出来（不许静默）。
 */
const existsIn = (paths: readonly string[]) => (path: string) => paths.includes(path)

describe('resolveProductSkillsRoot', () => {
  it('reads the packaged resources directory after install', () => {
    const resolved = resolveProductSkillsRoot({
      packaged: true,
      cwd: '/Users/someone/Applications/MacroBay.app/Contents/MacOS',
      resourcesPath: '/Users/someone/Applications/MacroBay.app/Contents/Resources',
      exists: existsIn(['/Users/someone/Applications/MacroBay.app/Contents/Resources/skills/product'])
    })
    expect(resolved).toEqual({
      ok: true, source: 'packaged', root: '/Users/someone/Applications/MacroBay.app/Contents/Resources/skills/product'
    })
  })

  it('reads the repository directory in development', () => {
    const resolved = resolveProductSkillsRoot({
      packaged: false,
      cwd: '/Users/dev/MacroBay',
      resourcesPath: '/Users/dev/MacroBay/node_modules/electron/dist/Electron.app/Contents/Resources',
      exists: existsIn(['/Users/dev/MacroBay/products/market-intelligence/agents/skills'])
    })
    expect(resolved).toEqual({ ok: true, source: 'development', root: `/Users/dev/MacroBay/${PRODUCT_SKILLS_DEV_DIR}` })
  })

  it('reports both candidates instead of silently having no skills', () => {
    const resolved = resolveProductSkillsRoot({
      packaged: true,
      cwd: '/Users/someone',
      resourcesPath: '/Applications/MacroBay.app/Contents/Resources',
      exists: () => false
    })
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    // 两条候选都要带出来：读者/支持据此判断是「包没打进去」还是「装坏了」。
    expect(resolved.tried).toEqual([
      `/Applications/MacroBay.app/Contents/Resources/${PRODUCT_SKILLS_RESOURCE_DIR}`,
      `/Users/someone/${PRODUCT_SKILLS_DEV_DIR}`
    ])
  })

  it('prefers the packaged directory when both exist, and the repository when not packaged', () => {
    const both = ['/r/skills/product', '/repo/products/market-intelligence/agents/skills']
    expect(resolveProductSkillsRoot({ packaged: true, cwd: '/repo', resourcesPath: '/r', exists: existsIn(both) }))
      .toMatchObject({ source: 'packaged' })
    expect(resolveProductSkillsRoot({ packaged: false, cwd: '/repo', resourcesPath: '/r', exists: existsIn(both) }))
      .toMatchObject({ source: 'development' })
  })
})
