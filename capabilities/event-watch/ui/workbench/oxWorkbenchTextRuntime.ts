import { useCallback } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { oxWorkbenchTextOf, type OxWorkbenchText } from '../../i18n/oxWorkbenchText'

/** 工作台文案：两语表在能力包 i18n，按壳层语言取一份。 */
export function useOxWorkbenchText(): OxWorkbenchText {
  const language = useShellLanguage()
  return oxWorkbenchTextOf(language)
}

/** 给平台组件（Drawer）的键→句子解析器；只认工作台自己的键，其余原样回键。 */
export function useOxWorkbenchResolveText(): (key: string) => string {
  const language = useShellLanguage()
  return useCallback((key: string): string => {
    if (key === 'oxWorkbench.title') return language === 'en-US' ? 'Ox · Event Workbench' : '丑牛 · 事件工作台'
    if (key === 'oxWorkbench.detailTitle') return language === 'en-US' ? 'Event details' : '事件详情'
    return key
  }, [language])
}
