import type { JobScheduleTriggerView } from '@platform/jobs'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import type { PlatformText } from '../../../i18n/platformText'

type ScheduleLabels = PlatformText['taskAutomation']['schedule']

/** 时间戳为空/不可解析时返回 null，由调用方渲染本地化的「—」。 */
export function formatJobTimestamp(iso: string | null, language: AppLanguage, timeZone?: string): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return new Intl.DateTimeFormat(language, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(timeZone ? { timeZone } : {})
  }).format(new Date(ms))
}

/** 间隔调度按最大整数单位展示（小时 > 分钟 > 秒），保留真实数值不做四舍五入。 */
function formatIntervalSchedule(intervalMs: number, labels: ScheduleLabels): string {
  if (Number.isFinite(intervalMs) && intervalMs > 0 && intervalMs % 3_600_000 === 0) {
    return labels.everyHours(intervalMs / 3_600_000)
  }
  if (Number.isFinite(intervalMs) && intervalMs > 0 && intervalMs % 60_000 === 0) {
    return labels.everyMinutes(intervalMs / 60_000)
  }
  return labels.everySeconds(Math.max(1, Math.round(intervalMs / 1_000)))
}

export function formatJobSchedule(trigger: JobScheduleTriggerView, labels: ScheduleLabels): string {
  if (trigger.kind === 'interval') return formatIntervalSchedule(trigger.intervalMs, labels)
  if (trigger.kind === 'cron') {
    const expression = labels.cron(trigger.expression)
    return trigger.timezone ? `${expression} · ${trigger.timezone}` : expression
  }
  if (trigger.kind === 'event') return labels.event(trigger.topic)
  if (trigger.kind === 'startup') return labels.startup
  return labels.manual
}

/**
 * 来源显示名。拿不到产品名时绝不回退内部 product id，退回本地化的「产品」。
 */
export function resolveJobSourceName(
  productNames: Readonly<Record<string, string>>,
  productId: string | null | undefined,
  fallback: string
): string {
  const name = productId === null || productId === undefined ? undefined : productNames[productId]
  return name !== undefined && name.trim() !== '' ? name : fallback
}
