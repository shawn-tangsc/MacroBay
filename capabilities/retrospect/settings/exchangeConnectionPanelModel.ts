/**
 * 配置面纯模型：状态药丸档位、focusTarget 解释（午马约定）、必填字段、状态摘要。
 * 通用代码不写死交易所名。
 */
import type { StatusPillTone } from '@platform/ui/components/status-pill'

import type {
  ConnectionTestView,
  ExchangeSlotView,
  PermissionCheckView
} from '../contracts/connectionState'
import type { ConnectionFailureCode, ConnectionStatus } from '../contracts/states'
import type { RetrospectLanguage } from '../i18n/tables'
import { localizedRetrospectText } from '../i18n/tables'

export function statusTone(status: ConnectionStatus): StatusPillTone {
  switch (status) {
    case 'ready': return 'ok'
    case 'failed': return 'bad'
    case 'testing': return 'info'
    case 'disabled': return 'muted'
    case 'not-configured': return 'muted'
  }
}

export function permissionTone(status: PermissionCheckView['status']): StatusPillTone {
  switch (status) {
    case 'available': return 'ok'
    case 'missing-permission': return 'warn'
    case 'check-failed': return 'bad'
    case 'unchecked': return 'muted'
  }
}

export type FocusTargetPlan = Readonly<{
  exchangeId: string
  focus: 'heading' | 'form' | 'tradeSync'
}>

const TRADE_SYNC_SUFFIX = ':trade-sync'

/**
 * 配置面解释 `focusTarget`（Chief 2026-12-22 裁定；settings-hub 只透传不解析）：
 * - `<connectionId>:trade-sync` → 选中该连接、焦点落交易同步开关；
 * - 已配置连接的 `connectionId`（或 `exchangeId` 且已配置）→ 选中连接卡、焦点落设置面标题；
 * - 未配置连接的 `exchangeId` → 选中该所未配置卡与表单、焦点落第一个必填凭据输入。
 */
export function planFocusTarget(
  focusTarget: string,
  slots: readonly ExchangeSlotView[]
): FocusTargetPlan | null {
  if (focusTarget.endsWith(TRADE_SYNC_SUFFIX)) {
    const key = focusTarget.slice(0, -TRADE_SYNC_SUFFIX.length)
    const slot = slots.find((item) => item.connectionId === key) ?? slots.find((item) => item.exchangeId === key)
    return slot === undefined ? null : Object.freeze({ exchangeId: slot.exchangeId, focus: 'tradeSync' as const })
  }
  const byConnectionId = slots.find((item) => item.connectionId === focusTarget)
  if (byConnectionId !== undefined) {
    return Object.freeze({
      exchangeId: byConnectionId.exchangeId,
      focus: byConnectionId.hasCredentials ? 'heading' as const : 'form' as const
    })
  }
  const byExchangeId = slots.find((item) => item.exchangeId === focusTarget)
  if (byExchangeId === undefined) return null
  return Object.freeze({
    exchangeId: byExchangeId.exchangeId,
    focus: byExchangeId.hasCredentials ? 'heading' as const : 'form' as const
  })
}

export function missingRequiredFieldIds(
  fields: Readonly<Record<string, string>>,
  slot: ExchangeSlotView
): readonly string[] {
  return slot.credentialFields
    .filter((field) => field.required && (fields[field.id] ?? '').trim() === '')
    .map((field) => field.id)
}

export function missingPermissionTitles(
  permissions: readonly PermissionCheckView[],
  language: RetrospectLanguage
): readonly string[] {
  return permissions
    .filter((item) => item.status === 'missing-permission')
    .map((item) => localizedRetrospectText(language, item.title))
}

export function credentialPlaceholderKey(fieldId: string): string {
  switch (fieldId) {
    case 'apiKey': return 'retrospect.settings.keyPlaceholder'
    case 'apiSecret': return 'retrospect.settings.secretPlaceholder'
    case 'passphrase': return 'retrospect.settings.passphrasePlaceholder'
    default: return 'retrospect.settings.keyPlaceholder'
  }
}

export function failureErrorKey(code: ConnectionFailureCode): string {
  return `retrospect.settings.error.${code}`
}

/** 不带占位符的短因（命令失败提示与「最近错误」用；避免漏传 {missing} 时露出占位符）。 */
export function failureLabelKey(code: ConnectionFailureCode): string {
  return `retrospect.settings.failure.${code}`
}

export function testNoticeOf(test: ConnectionTestView): Readonly<{ tone: 'info' | 'caution' | 'danger'; key: string }> {
  if (test.passed) return { tone: 'info', key: 'retrospect.settings.formTestPass' }
  if (test.failureCode === 'permission-insufficient') {
    return { tone: 'caution', key: 'retrospect.settings.formTestPartial' }
  }
  return { tone: 'danger', key: 'retrospect.settings.formTestFail' }
}

export type PanelNotice = Readonly<{
  tone: 'info' | 'caution' | 'danger'
  key: string
  params?: Readonly<Record<string, string | number>>
}>
