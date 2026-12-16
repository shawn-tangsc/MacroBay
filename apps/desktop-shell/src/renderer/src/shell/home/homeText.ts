/**
 * 首页的文案装配：把 `platformText.home` 投影成引擎要的两块（状态词、终端动词、HUD 模板）。
 *
 * 这里是**唯一**把「家具文案」与「数据文案」拼到一起的地方：壳只提供状态词/动词/模板，
 * 名字、身份、读数一律来自快照。拼句子只在模板里做，不在组件里手拼。
 */
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { platformText } from '../../i18n/platformText'
import type { HomeSceneText } from './homeScene'
import type { ResolvedHomeScreen } from './homeScreenText'

/** 把 `{name}` 占位的模板填成一句话；缺参数时保留占位（宁可见到花括号，也不静默丢字段）。 */
export function fillTemplate(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

/** 读者可见的当前时刻：跟设置时区，24 小时制（系统口径：可见时刻走统一格式化）。 */
export function createHomeClock(language: AppLanguage, timeZone: string | undefined): () => string {
  const locale = language === 'zh-CN' ? 'zh-CN' : 'en-US'
  const formatter = new Intl.DateTimeFormat(locale, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    ...(timeZone === undefined ? {} : { timeZone })
  })
  return () => formatter.format(new Date())
}

export function createHomeSceneText(
  language: AppLanguage,
  screen: ResolvedHomeScreen,
  timeZone: string | undefined
): HomeSceneText {
  const text = platformText[language].home
  const topologyTemplate = screen.topologyTemplate
  return Object.freeze({
    status: text.status,
    terminal: text.terminal,
    hud: {
      scan: (params) => fillTemplate(text.hud.scan, params),
      camOrbit: (azimuth) => fillTemplate(text.hud.camOrbit, { az: azimuth }),
      camSpin: (azimuth) => fillTemplate(text.hud.camSpin, { az: azimuth }),
      loop: text.hud.loop,
      tryCount: (attempt) => fillTemplate(text.hud.tryCount, { n: attempt }),
      topology: (params) => (topologyTemplate === undefined ? (screen.subtitle ?? '') : fillTemplate(topologyTemplate, params))
    },
    now: createHomeClock(language, timeZone)
  })
}
