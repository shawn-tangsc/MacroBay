import type { NotificationContentByLanguage } from './notificationContracts'
import {
  composeBothLanguages,
  fillTemplate,
  type SentenceLanguage
} from './notificationSentenceTemplate'

/**
 * 信号通知的成品句子拼装（契约 v2.56）：平台只按读者语言把骨架填满、挑一份，不写任何领域话术。
 *
 * 领域话术（有哪几种变体、每种怎么说）由产出该信号的能力声明；平台只给骨架形状和拼装这一步：
 * - 标题 `{asset} {headline}`：资产在前，读者可能同时在盯几个资产；
 * - 正文模板由能力的骨架表给，槽全部由能力的源头填好；数字按语言格式化后才进来；
 * - 「为什么推了」也走成品句子（手机上它与正文一起发）。
 *
 * 拼不出就返回 `undefined`（某一格缺失），由调用点放弃这次提交——这是「源头没拼完」，不是平台降级。
 */
export type SignalNotificationLanguageSheet<Variant extends string> = Readonly<{
  /** 标题模板：`{asset}` + `{headline}`。 */
  title: string
  /** 标题里那一句「发生了什么」，按规则与档位选。 */
  headline: Readonly<Record<Variant, string>>
  /** 正文模板：槽全部由源头填好；数字按语言格式化后才进来。 */
  body: Readonly<Record<Variant, string>>
  /** 「为什么推了」：手机上会跟在正文后面一起发，所以它也必须是成品句子。 */
  reason: string
}>

export type SignalNotificationLanguageSheets<Variant extends string> = Readonly<
  Record<SentenceLanguage, SignalNotificationLanguageSheet<Variant>>
>

export function renderSignalSentence<Variant extends string>(
  sheets: SignalNotificationLanguageSheets<Variant>,
  input: Readonly<{ asset: string; variant: Variant }>,
  bodyValues: (language: SentenceLanguage) => Readonly<Record<string, string | null>>
): NotificationContentByLanguage | undefined {
  return composeBothLanguages((language) => {
    const sheet = sheets[language]
    const title = fillTemplate(sheet.title, { asset: input.asset, headline: sheet.headline[input.variant] })
    const body = fillTemplate(sheet.body[input.variant], bodyValues(language))
    if (title === undefined || body === undefined) return undefined
    return { title, body, reason: sheet.reason }
  })
}
