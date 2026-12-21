import { renderToStaticMarkup } from 'react-dom/server'

import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { productText } from '../../shared/i18n/productText'
import { ProductAiInterpretationSection } from './MarketAnalysisAgentWorkspace'

/**
 * 原来的产品壳（desktop/features/shared/AiInterpretationSection）删掉后，
 * 产品侧唯一的责任——按当前语言把 `productText.mi.aiInterpretation` 注入平台组件——留在调用方。
 * 平台组件的结构用例在 `@platform/ui/components/ai-interpretation`；这里只钉语言注入。
 */
function render(language: 'zh-CN' | 'en-US', state: 'pending' | 'failed'): string {
  return renderToStaticMarkup(
    <ShellLanguageProvider language={language}>
      {state === 'pending'
        ? <ProductAiInterpretationSection state="pending" />
        : <ProductAiInterpretationSection state="failed" failure={{ sentence: 'failed-x', canRetry: true }} onRetry={() => undefined} />}
    </ShellLanguageProvider>
  )
}

describe('AI 解读槽位按当前语言注入产品文案', () => {
  it('标题与生成中状态词来自当前语言产品文案，切语言跟着变', () => {
    const zh = render('zh-CN', 'pending')
    const en = render('en-US', 'pending')
    expect(zh).toContain(productText['zh-CN'].mi.aiInterpretation.title)
    expect(zh).toContain(productText['zh-CN'].mi.aiInterpretation.generating)
    expect(en).toContain(productText['en-US'].mi.aiInterpretation.title)
    expect(en).toContain(productText['en-US'].mi.aiInterpretation.generating)
    expect(productText['zh-CN'].mi.aiInterpretation.title).not.toBe(productText['en-US'].mi.aiInterpretation.title)
  })

  it('失败态的重试动作词也按当前语言注入', () => {
    expect(render('zh-CN', 'failed')).toContain(productText['zh-CN'].mi.aiInterpretation.retry)
    expect(render('en-US', 'failed')).toContain(productText['en-US'].mi.aiInterpretation.retry)
  })
})
