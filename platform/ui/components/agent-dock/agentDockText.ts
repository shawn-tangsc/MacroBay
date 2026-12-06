import { useCallback } from 'react'

import type { AppLanguage } from '../../../settings/schema/appSettings'
import { useShellLanguage } from '../../shell/ShellLanguageContext'

/**
 * 停靠位自己的文案表：只有关闭键一句。
 *
 * 按钮的可访问名归产品（`labelKey` + 产品给的解析器），标题也不在这里——面板不画标题，
 * 只有 `aria-label`，读屏名用产品的那个按钮名。所以平台只需要「关闭」这一个句子。
 */
export const AGENT_DOCK_CLOSE_KEY = 'ui.agentDock.close' as const

type AgentDockTextKey = typeof AGENT_DOCK_CLOSE_KEY

const ZH_CN: Record<AgentDockTextKey, string> = { 'ui.agentDock.close': '关闭助手' }
const EN_US: Record<AgentDockTextKey, string> = { 'ui.agentDock.close': 'Close assistant' }

const COPY: Record<AppLanguage, Record<AgentDockTextKey, string>> = { 'zh-CN': ZH_CN, 'en-US': EN_US }

/** 纯函数：给定语言返回关闭键的读屏名。兜底取中文，不会返回空串。 */
export function resolveAgentDockText(language: AppLanguage, key: AgentDockTextKey = AGENT_DOCK_CLOSE_KEY): string {
  return COPY[language]?.[key] ?? ZH_CN[AGENT_DOCK_CLOSE_KEY]
}

/** 组件自己用的入口：语言取自壳层，调用方不传、也不许覆盖。 */
export function useAgentDockText(): (key?: AgentDockTextKey) => string {
  const language = useShellLanguage()
  return useCallback((key: AgentDockTextKey = AGENT_DOCK_CLOSE_KEY) => resolveAgentDockText(language, key), [language])
}
