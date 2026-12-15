import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 翻译偏好这一块：**三处都不许再有**（用户 2026-12-12 定，`8eba896b9` 整块删除，
 * 默认用平台的翻译模型）。
 *
 * 旧契约是「只从抽屉来源屏摘掉、内容屏与设置页各保留一份」，所以这三条原来一否两肯定；
 * 整块删掉之后三条都变成「不许回来」——留着肯定式断言，等于要求一个已经被删掉的功能存在。
 *
 * 这一条是源码级守卫（不做 DOM 断言）：`DashboardSourcesPanel` 的渲染要先挂一整套设置 hook 与 IPC 模拟，
 * 而「摘掉」这件事的判据就是**这一屏不再持有那份数据**——源码里 0 命中比 DOM 更贴近事实。
 */
const ROOT = process.cwd()
const read = (relative: string): string => readFileSync(join(ROOT, relative), 'utf8')

describe('the drawer keeps translation in one screen only', () => {
  it('leaves no translation at all in the drawer sources screen', () => {
    const source = read('products/market-intelligence/desktop/pages/intelligence/DashboardSourcesPanel.tsx')
    // 连 hook、import、prop 都不该留；留一个读了不用的 hook 也算没摘干净。
    expect(source).not.toContain('translation')
    expect(source).not.toContain('useIntelligenceTranslationSettings')
  })

  it('leaves no translation preference in the drawer content screen either', () => {
    // 用户 2026-12-12（`8eba896b9`）：整块删掉，默认用平台的翻译模型。原来这条钉「内容屏保留一份
    // 自己的实现」；现在反过来钉它**不许回来**（更强的那条在 `ProcessingSettingsPanel.test.tsx`：
    // 整屏没有「翻译」字样、文案里 `translationPreferences` 必须不存在）。
    const source = read('products/market-intelligence/desktop/pages/intelligence/ProcessingSettingsPanel.tsx')
    expect(source).not.toContain('useIntelligenceTranslationSettings')
    expect(source).not.toContain('data-processing-section="translation"')
  })

  it('leaves no translation preference on the settings page', () => {
    // 设置页那一层原来把翻译的数据与队列入口透传下去（`translation=` / `onQueueMissing`）；
    // 整块删掉之后同样不许再出现。
    const source = read('products/market-intelligence/desktop/settings/intelligence-sources/index.tsx')
    expect(source).not.toContain('useIntelligenceTranslationSettings')
    expect(source).not.toContain('onQueueMissing')
  })
})
