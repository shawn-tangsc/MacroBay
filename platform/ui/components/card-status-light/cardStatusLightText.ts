import { useCallback } from 'react'

import type { AppLanguage } from '../../../settings/schema/appSettings'
import { useShellLanguage } from '../../shell/ShellLanguageContext'

/**
 * 状态灯自己的一句提示（Tooltip 里的那一行）。
 *
 * 只放**解释**：为什么这颗灯是绿的/琥珀的/红的/灰的。状态词本身不在这里——它是调用方传进来的
 * `ariaLabelKey`（读屏先读到的是那句，颜色只是第二信号）。
 */
/**
 * 四档状态词的键（`ui.cardStatus.<tone>`）。
 *
 * 它们住在组件自己的表里，**不借调用方的词表**：读屏名是这颗灯的唯一非颜色信号，
 * 推给调用方就等于「每个产品自己再写四个同义词」，同一件事迟早有两套话（资金情绪那条线
 * 就因为平台键解不出来，在产品词表里加了四个同义键）。
 */
export const CARD_STATUS_LIGHT_STATE_KEYS = [
  'ui.cardStatus.ok',
  'ui.cardStatus.warn',
  'ui.cardStatus.bad',
  'ui.cardStatus.muted'
] as const

export type CardStatusLightStateKey = (typeof CARD_STATUS_LIGHT_STATE_KEYS)[number]

const STATE_ZH_CN: Record<CardStatusLightStateKey, string> = {
  'ui.cardStatus.ok': '正常',
  'ui.cardStatus.warn': '需留意',
  'ui.cardStatus.bad': '读取失败',
  'ui.cardStatus.muted': '未启用'
}

const STATE_EN_US: Record<CardStatusLightStateKey, string> = {
  'ui.cardStatus.ok': 'Normal',
  'ui.cardStatus.warn': 'Needs attention',
  'ui.cardStatus.bad': 'Could not read',
  'ui.cardStatus.muted': 'Not enabled'
}

/**
 * 平台默认的状态词。`resolveText` 不给时用它——**不传也能念出来**是这颗灯的底线，
 * 否则「颜色不许是唯一信号」这条就成了一句空话。
 */
export function resolveCardStatusLightState(language: AppLanguage, key: CardStatusLightStateKey): string {
  return (language === 'en-US' ? STATE_EN_US : STATE_ZH_CN)[key] ?? STATE_ZH_CN[key]
}

/** 收 `string` 的那一档：组件里「平台默认 / 调用方覆盖」两条路共用一个可调用形状，不必靠断言。 */
export function resolveCardStatusLightStateByKey(language: AppLanguage, key: string): string {
  return STATE_KEYS_SET.has(key)
    ? resolveCardStatusLightState(language, key as CardStatusLightStateKey)
    : ''
}

const STATE_KEYS_SET: ReadonlySet<string> = new Set(CARD_STATUS_LIGHT_STATE_KEYS)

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

/** 状态词同理：组件自己解析，调用方只在这颗灯要改措辞时才覆盖。 */
export function useCardStatusLightState(): (key: string) => string {
  const language = useShellLanguage()
  return useCallback((key: string) => resolveCardStatusLightStateByKey(language, key), [language])
}
