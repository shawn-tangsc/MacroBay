import { createElement } from 'react'

import {
  AiInterpretationSection as PlatformAiInterpretationSection,
  type AiInterpretationSectionViewProps
} from '@platform/ui/components/ai-interpretation'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import rawFixture from './__fixtures__/productCopyFixture.json'

type CopyLanguage = 'zh-CN' | 'en-US'

const fixture = rawFixture as unknown as Readonly<{
  productText: Readonly<Record<CopyLanguage, Readonly<Record<string, unknown>>>>
  actionCopy: Readonly<Record<CopyLanguage, Readonly<Record<string, string>>>>
  intelligenceNotificationKeys: Readonly<Record<CopyLanguage, readonly string[]>>
}>

/** 迁移出的 UI 测试夹具：冻结产品文案快照，能力包不反向 import 产品。 */
export const productText = fixture.productText

export const OPEN_SENTIMENT_ACTION_KEY = 'notification.action.market-intelligence.open-sentiment'

export const marketIntelligenceNotificationCopy = fixture.actionCopy

export const intelligenceNotificationText = Object.fromEntries(
  (['zh-CN', 'en-US'] as const).map(language => [
    language,
    Object.fromEntries(fixture.intelligenceNotificationKeys[language].map(key => [key, '']))
  ])
) as Readonly<Record<CopyLanguage, Readonly<Record<string, string>>>>

export function formatProductText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveProductTextKey(
  language: CopyLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  let value: unknown = productText[language]
  for (const part of key.split('.')) {
    if (typeof value !== 'object' || value === null) return ''
    value = (value as Record<string, unknown>)[part]
  }
  return typeof value === 'string' ? formatProductText(value, params) : ''
}

/** 平台 AI 解读小节 + 夹具文案的本地适配（测试用）。 */
export function AiInterpretationSection(props: AiInterpretationSectionViewProps) {
  const language = useShellLanguage()
  return createElement(PlatformAiInterpretationSection, {
    ...props,
    copy: (productText[language] as { mi: { aiInterpretation: never } }).mi.aiInterpretation
  })
}
