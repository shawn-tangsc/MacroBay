import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { dailyBriefingText } from '../../i18n/dailyBriefingText'
import { briefingUiText } from '../../i18n/briefingUiText'

/**
 * 日报页面内的产品文案兼容表：只提供日报页实际用到的三处（dashboard.dailyBriefing、
 * policyPath 两词、analysisWorkspace.conclusionDirection）。页面组件搬入能力包后不能再 import
 * 产品 productText；同名导出让原调用点保持不变。
 */
export const productText = {
  'zh-CN': {
    pages: {
      intelligence: {
        portal: {
          dashboard: {
            dailyBriefing: dailyBriefingText['zh-CN'],
            policyPath: briefingUiText['zh-CN'].policyPath
          },
          dailyBriefingGeneratedBanner: briefingUiText['zh-CN'].dailyBriefingGeneratedBanner,
          analysisWorkspace: {
            conclusionDirection: briefingUiText['zh-CN'].conclusionDirection,
            triggerOrigin: { zodiac: { dailyBriefing: briefingUiText['zh-CN'].zodiacDailyBriefing } }
          }
        }
      }
    }
  },
  'en-US': {
    pages: {
      intelligence: {
        portal: {
          dashboard: {
            dailyBriefing: dailyBriefingText['en-US'],
            policyPath: briefingUiText['en-US'].policyPath
          },
          dailyBriefingGeneratedBanner: briefingUiText['en-US'].dailyBriefingGeneratedBanner,
          analysisWorkspace: {
            conclusionDirection: briefingUiText['en-US'].conclusionDirection,
            triggerOrigin: { zodiac: { dailyBriefing: briefingUiText['en-US'].zodiacDailyBriefing } }
          }
        }
      }
    }
  }
} as const

export type BriefingProductTextLanguage = keyof typeof productText

/** 点分键查值；未知键返回空串（与产品解析器同一口径）。 */
export function resolveProductTextKey(
  language: BriefingProductTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  let node: unknown = productText[language]
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return ''
    node = (node as Record<string, unknown>)[part]
  }
  if (typeof node !== 'string') return ''
  if (params === undefined) return node
  return node.replace(/\{(\w+)\}/gu, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export function useProductTextKey(): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  const language = useShellLanguage()
  return useMemo(() => (key: string, params?: Readonly<Record<string, string | number>>) => resolveProductTextKey(language, key, params), [language])
}
