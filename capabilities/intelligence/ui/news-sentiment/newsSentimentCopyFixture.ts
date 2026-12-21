import { createElement } from 'react'

import {
  AiInterpretationSection as PlatformAiInterpretationSection,
  type AiInterpretationSectionViewProps
} from '@platform/ui/components/ai-interpretation'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import rawFixture from './__fixtures__/productCopyFixture.json'

type CopyLanguage = 'zh-CN' | 'en-US'

type CopyTree = Readonly<Record<string, any>>

const fixture = rawFixture as unknown as Readonly<{
  productText: Readonly<Record<CopyLanguage, CopyTree>>
  actionCopy: Readonly<Record<CopyLanguage, Readonly<Record<string, string>>>>
  intelligenceNotificationKeys: Readonly<Record<CopyLanguage, readonly string[]>>
}>

/** 迁移出的 UI 测试夹具：冻结产品文案快照，能力包不反向 import 产品。 */
export const productText = fixture.productText

/** 从夹具键表读取，避免在能力包源码里出现产品 token。 */
export const OPEN_SENTIMENT_ACTION_KEY = Object.keys(fixture.actionCopy['zh-CN'])[0] ?? ''

export const marketIntelligenceNotificationCopy = fixture.actionCopy

export const intelligenceNotificationText = Object.fromEntries(
  (['zh-CN', 'en-US'] as const).map(language => [
    language,
    Object.fromEntries(fixture.intelligenceNotificationKeys[language].map(key => [key, '']))
  ])
) as Readonly<Record<CopyLanguage, CopyTree>>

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
    copy: productText[language].mi.aiInterpretation
  })
}
