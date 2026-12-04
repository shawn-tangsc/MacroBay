import { describe, expect, it, vi } from 'vitest'

import {
  BYPASS_EMBED_BRAND_CSS,
  createBypassEmbedThemeSync,
  nativeThemeSourceFor
} from './bypassEmbedAppearance'

/**
 * 外观两件的判据：
 *  - 主题走**标准信号**（nativeTheme → prefers-color-scheme），观潮三个 themeMode 一一对应；
 *  - 读不到设置时**不动**它（保持它自己的 system 默认），不因为一次读失败把页面刷成别的色；
 *  - 品牌是 CSS 覆盖，选择器必须指向它那一行的三件（否则注入等于没做）。
 */
describe('主题：观潮 themeMode → nativeTheme.themeSource', () => {
  it.each([
    ['light', 'light'],
    ['dark', 'dark'],
    ['system', 'system']
  ] as const)('%s → %s', (mode, expected) => {
    expect(nativeThemeSourceFor(mode)).toBe(expected)
  })

  it('同步时把解析后的值交给 nativeTheme', async () => {
    const setThemeSource = vi.fn()
    await createBypassEmbedThemeSync({ getThemeMode: async () => 'light', setThemeSource }).sync()
    expect(setThemeSource).toHaveBeenCalledWith('light')
  })

  it('读设置失败 → 一次都不设（保持它自己的默认，不闪一下别的色）', async () => {
    const setThemeSource = vi.fn()
    await createBypassEmbedThemeSync({
      getThemeMode: async () => {
        throw new Error('settings-unreadable')
      },
      setThemeSource
    }).sync()
    expect(setThemeSource).not.toHaveBeenCalled()
  })
})

describe('品牌：CSS 覆盖要打中它那一行的三件', () => {
  it('藏掉标识与文字、补上观潮', () => {
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="brandMark"]')
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="brandName"]')
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="brandIdentity"]::after')
    expect(BYPASS_EMBED_BRAND_CSS).toContain('content: "观潮"')
  })
})
