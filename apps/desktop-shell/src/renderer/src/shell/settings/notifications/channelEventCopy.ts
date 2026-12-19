import { notificationCopy } from '@platform/i18n/notificationCopy'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import * as generatedProducts from '@products/generated/productNotificationCopy'

/**
 * 事件标题解析：给平台通知设置页的「推送提醒」逐事件开关找读者能读的名字。
 *
 * 事件目录由产品声明（`titleKey` 是 `notification.event.<id>.title`），文案在
 * `manifest.notificationCopy` 里。平台不许 import 产品代码，所以产品那半来自生成的
 * `@products/generated/shellRegistry` 的 `productNotificationCopy`（纯数据，与
 * `productApprovalFieldLabels` 同一个做法）；`platform.*` 事件走平台的 `notificationCopy`。
 *
 * 有些事件的标题带运行时参数（如 `{asset} {headline}`），设置页没有那些参数：把占位符
 * 去掉再展示，去完不剩字就交给调用方的兜底文案，**绝不把 `{asset}` 原样或键名摆上屏**。
 */
type CopyEntry = { productId?: string; titleKey?: string }

function readableTitle(template: string | undefined): string | null {
  if (typeof template !== 'string') return null
  const trimmed = template
    .replace(/\{[^}]*\}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/[\s·:：\-—]+$/u, '')
    .trim()
  return trimmed === '' ? null : trimmed
}

export function resolveChannelEventTitle(entry: CopyEntry, language: AppLanguage): string | null {
  const titleKey = entry.titleKey
  if (typeof titleKey !== 'string' || titleKey === '') return null
  if (entry.productId === 'platform') {
    const table = notificationCopy[language] as Readonly<Record<string, string>>
    return readableTitle(table[titleKey])
  }
  const productId = entry.productId
  if (typeof productId !== 'string' || productId === '') return null
  const productCopy = (generatedProducts as {
    productNotificationCopy?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, string>>>>>>
  }).productNotificationCopy
  return readableTitle(productCopy?.[productId]?.[language]?.[titleKey])
}
