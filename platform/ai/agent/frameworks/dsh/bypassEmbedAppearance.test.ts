import { describe, expect, it, vi } from 'vitest'

import {
  BYPASS_EMBED_BRAND_CSS,
  BYPASS_EMBED_CALM_CSS,
  BYPASS_EMBED_BRAND_NAME,
  createBypassEmbedThemeSync,
  nativeThemeSourceFor
} from './bypassEmbedAppearance.ts'
import { BRAND_MARK_DATA_URL } from './brandMark.ts'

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

/**
 * 品牌两处的判据（2026-12-04）。
 *
 * **只能断到选择器与 display**：真渲染发生在它自己那个进程的页面里，jsdom 不算伪元素，
 * 所以「侧栏收起时长什么样」「空态那一行好不好看」都**标待真机**，这里不断言。
 * 断的是三条会静默失效的东西：
 *  - 选择器必须打在它真实的结构上（打偏了不报错，只是不生效）；
 *  - 两处共用同一个名字常量（各写一份迟早不一致，而不一致没人报错）；
 *  - 窄档那条规则必须在（漏了就是「观潮」被压成半截，没人会拦）。
 */
describe('品牌：左上角品牌块', () => {
  it('藏掉它自己的标记与名字', () => {
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="brandMark"], [class*="brandName"] { display: none !important; }')
  })

  it('补上我们的波形标记，走遮罩以便跟着那一行的文字色', () => {
    const block = BYPASS_EMBED_BRAND_CSS.slice(
      BYPASS_EMBED_BRAND_CSS.indexOf('[class*="brandIdentity"]::before'),
      BYPASS_EMBED_BRAND_CSS.indexOf('[class*="brandIdentity"]::after')
    )
    expect(block).toContain(`url("${BRAND_MARK_DATA_URL}")`)
    expect(block).toContain('mask:')
    expect(block).toContain('background-color: currentColor')
    expect(block).toMatch(/width: 18px/)
  })

  it('名字取自共享常量，不在样式串里另写一份', () => {
    expect(BYPASS_EMBED_BRAND_CSS).toContain(`content: "${BYPASS_EMBED_BRAND_NAME}"`)
    expect(BYPASS_EMBED_BRAND_NAME).toBe('观潮')
  })

  it('窄档只留标记：收起时把文字整段隐藏，不截字', () => {
    expect(BYPASS_EMBED_BRAND_CSS)
      .toContain('[data-sidebar-collapsed="true"] [class*="brandIdentity"]::after { display: none; }')
  })
})

describe('品牌：空态欢迎块', () => {
  it('藏掉它的鲸鱼（子节点全隐，位置还在）', () => {
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="fishHitbox"] > * { display: none !important; }')
  })

  it('标题按位置藏、字补在 titleGroup::before 上', () => {
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="titleGroup"] > span:first-child { display: none !important; }')
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="titleGroup"]::before { content: "观潮"; }')
  })

  it('「预览版」小标藏掉', () => {
    expect(BYPASS_EMBED_BRAND_CSS).toContain('[class*="previewBadge"] { display: none !important; }')
  })

  it('两处共用同一个名字：只有两处带字的 content 声明，且都取自常量', () => {
    // 只数带字的 `content:`：标记那条是 `content: ""`（空盒子挂遮罩），注释里提到「观潮」也不算文案。
    const declared = (BYPASS_EMBED_BRAND_CSS.match(/content: "[^"]+"/gu) ?? [])
    expect(declared).toEqual([
      `content: "${BYPASS_EMBED_BRAND_NAME}"`,
      `content: "${BYPASS_EMBED_BRAND_NAME}"`
    ])
  })
})

/**
 * 压空转（2026-12-14）：用户口径是「耗能动画一律删掉」，但这一页是**别人的页面**，
 * 我们只能压、不能删元素。三条判据：
 *  - 压成一次 + 压短（次数、动画时长、转场时长三样都压）；
 *  - **加载指示不许被压掉**（切回来 300ms 内要看得见它在转）——带加载语义的元素整条排除；
 *  - 不是用「让它消失」省电：不写 display/visibility/animation:none。
 */
describe('压空转：CALM_CSS', () => {
  it('把常驻动效压成一次、长动画与长转场压短', () => {
    expect(BYPASS_EMBED_CALM_CSS).toContain('animation-iteration-count: 1')
    expect(BYPASS_EMBED_CALM_CSS).toMatch(/animation-duration:\s*[\d.]+s/)
    expect(BYPASS_EMBED_CALM_CSS).toMatch(/transition-duration:\s*[\d.]+s/)
  })

  it('不压加载指示：带加载语义的元素被 :not 排除在压缩之外', () => {
    for (const marker of ['spin', 'load', 'progress', 'shimmer', 'aria-busy', 'progressbar']) {
      expect(BYPASS_EMBED_CALM_CSS).toContain(marker)
    }
    expect(BYPASS_EMBED_CALM_CSS).toContain(':not(')
  })

  it('不是靠「让它消失」省电：不写 display:none / visibility:hidden / animation:none', () => {
    expect(BYPASS_EMBED_CALM_CSS).not.toContain('display: none')
    expect(BYPASS_EMBED_CALM_CSS).not.toContain('visibility: hidden')
    expect(BYPASS_EMBED_CALM_CSS).not.toContain('animation: none')
  })
})
