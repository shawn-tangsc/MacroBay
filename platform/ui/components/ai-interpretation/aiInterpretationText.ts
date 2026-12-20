import { useCallback } from 'react'

import type { AppLanguage } from '../../../settings/schema/appSettings'
import { useShellLanguage } from '../../shell/ShellLanguageContext'

/**
 * 「AI 解读」小节自己的文案表，就一句：说明按钮的读屏名。
 *
 * 与 `drawerText` / `modalText` 同结构、同理由：句子归 `platform/ui`，不从调用方的
 * `resolveText` 借。可访问名是这颗按钮**唯一的名字**，而调用方的解析器对未知键按约定返回空串——
 * 走那条路，按钮就会没有名字。正文与领域措辞由调用方通过 `copy` 注入，这里只管组件自己的钮。
 */

export const AI_INTERPRETATION_INFO_ARIA_KEY = 'ui.aiInterpretation.infoAria' as const

type AiInterpretationTextKey = typeof AI_INTERPRETATION_INFO_ARIA_KEY

const ZH_CN: Record<AiInterpretationTextKey, string> = { 'ui.aiInterpretation.infoAria': '这一节说明什么' }
const EN_US: Record<AiInterpretationTextKey, string> = { 'ui.aiInterpretation.infoAria': 'What this section explains' }

const COPY: Record<AppLanguage, Record<AiInterpretationTextKey, string>> = { 'zh-CN': ZH_CN, 'en-US': EN_US }

/** 纯函数：给定语言返回这句说明。兜底取中文，不会返回空串。 */
export function resolveAiInterpretationText(
  language: AppLanguage,
  key: AiInterpretationTextKey = AI_INTERPRETATION_INFO_ARIA_KEY
): string {
  return COPY[language]?.[key] ?? ZH_CN[AI_INTERPRETATION_INFO_ARIA_KEY]
}

/** 组件自己用的入口：语言取自壳层，调用方不传、也不许覆盖。 */
export function useAiInterpretationText(): (key?: AiInterpretationTextKey) => string {
  const language = useShellLanguage()
  return useCallback(
    (key: AiInterpretationTextKey = AI_INTERPRETATION_INFO_ARIA_KEY) => resolveAiInterpretationText(language, key),
    [language]
  )
}
