import type { NotificationRecord } from '../contracts/notificationContracts'
import type { NotificationDiagnosticsSink } from '../contracts/notificationContracts'
import type { NotificationCopyPort } from '../contracts/notificationCopyPort'

/**
 * 文案解析不到时，这条通知**不许进中心**（2026-12-12，用户：列表里全是「有一条新通知」）。
 *
 * 判据在提交阶段做，一次：
 * - 有 `rendered`（读者语言那份有标题）→ 能显示，放行；
 * - 没有 `rendered` → 用 `titleKey` 去文案表解析，解析不到就不进中心；
 * - 既没有 `rendered` 也没有 `titleKey` → 解析不到。
 *
 * 记录本身照旧落库（审计、去重、手机路径都靠它），只是把 `center` 这一面从
 * `appliedLevels` / `channels` 里摘掉——中心列表因此看不到它。兜底句只留给
 * 「手机推送必须有一句」的极端情形，中心不再拿它充数。
 */
export function applyCopyGate(input: {
  record: NotificationRecord
  copy: NotificationCopyPort | undefined
  language: 'zh-CN' | 'en-US'
  diagnostics: NotificationDiagnosticsSink
  now: string
}): NotificationRecord {
  const rendered = input.record.rendered?.[input.language]
  if (rendered !== undefined && rendered.title.trim() !== '') return input.record
  // 没有文案端口就无从判「解析不到」：宁可放行，不误摘中心。
  if (input.copy === undefined) return input.record
  const key = input.record.titleKey
  if (key !== undefined && input.copy !== undefined) {
    const params = input.record.titleParams === undefined ? {} : { params: input.record.titleParams }
    const ref = input.record.productId === undefined
      ? { scope: 'platform' as const, key: key as never, ...params }
      : { scope: 'product' as const, productId: input.record.productId, key: key as never, ...params }
    const resolved = input.copy.resolve(ref, input.language)
    if (resolved !== null && resolved.trim() !== '') return input.record
  }
  // 解析不到：只摘中心这一面，并留一行痕（带事件类型与原因）。
  input.diagnostics({
    code: 'copy-unresolved',
    level: 'warn',
    eventTypeId: input.record.eventTypeId,
    recordId: input.record.id,
    key: key ?? undefined,
    reason: key === undefined ? 'no-title-key' : 'key-missing',
    at: input.now
  })
  return {
    ...input.record,
    appliedLevels: (input.record.appliedLevels ?? []).filter((level) => level !== 'center'),
    channels: input.record.channels.filter((channel) => channel !== 'center')
  }
}
