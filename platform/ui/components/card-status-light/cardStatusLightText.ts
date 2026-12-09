import { useCallback } from 'react'

import type { AppLanguage } from '../../../settings/schema/appSettings'
import { useShellLanguage } from '../../shell/ShellLanguageContext'

/**
 * 状态灯自己的一句提示（Tooltip 里的那一行）。
 *
 * 只放**解释**：为什么这颗灯是绿的/琥珀的/红的/灰的。状态词本身不在这里——它是调用方传进来的
 * `ariaLabelKey`（读屏先读到的是那句，颜色只是第二信号）。
 */
export const CARD_STATUS_LIGHT_HINT_KEYS = [
  'ui.cardStatus.hint.ok',
  'ui.cardStatus.hint.warn',
  'ui.cardStatus.hint.bad',
  'ui.cardStatus.hint.muted'
] as const

export type CardStatusLightHintKey = (typeof CARD_STATUS_LIGHT_HINT_KEYS)[number]

const ZH_CN: Record<CardStatusLightHintKey, string> = {
  'ui.cardStatus.hint.ok': '这项数据最近一次读取正常',
  'ui.cardStatus.hint.warn': '这项数据可能不是最新的，或已降级读取',
  'ui.cardStatus.hint.bad': '这项数据这次没读到，卡片里显示的不是最新值',
  'ui.cardStatus.hint.muted': '这项数据还没接入或未启用'
}

const EN_US: Record<CardStatusLightHintKey, string> = {
  'ui.cardStatus.hint.ok': 'This data read normally the last time',
  'ui.cardStatus.hint.warn': 'This data may be out of date, or was read in a degraded way',
  'ui.cardStatus.hint.bad': 'This data could not be read this time; the card is not showing the latest values',
  'ui.cardStatus.hint.muted': 'This data is not connected or not enabled yet'
}

const COPY: Record<AppLanguage, Record<CardStatusLightHintKey, string>> = { 'zh-CN': ZH_CN, 'en-US': EN_US }

/** 纯函数：给定语言返回提示句。兜底取中文，不会返回空串（Tooltip 遇到空串会整条不渲染）。 */
export function resolveCardStatusLightHint(
  language: AppLanguage,
  key: CardStatusLightHintKey
): string {
  return COPY[language]?.[key] ?? ZH_CN[key]
}

/** 组件自己用的入口：语言取自壳层，调用方不传、也不许覆盖。 */
export function useCardStatusLightHint(): (key: CardStatusLightHintKey) => string {
  const language = useShellLanguage()
  return useCallback((key: CardStatusLightHintKey) => resolveCardStatusLightHint(language, key), [language])
}
