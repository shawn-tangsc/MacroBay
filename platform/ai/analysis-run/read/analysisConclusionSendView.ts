import type { NotificationSuppressedLevel } from '@platform/notifications/contracts/notificationSubmitContracts'

/** 平台记录上手机投递那一档，状态名原样照抄。 */
export type PushChannelReading = Readonly<{
  channelName?: string
  state: 'queued' | 'sent-accepted' | 'sent-unconfirmed' | 'failed'
  reason?: string
}>

export type PushDeliveryReading = Readonly<{
  state: 'queued' | 'sent-accepted' | 'sent-unconfirmed' | 'failed'
  reason?: string
  channels?: readonly PushChannelReading[]
}>

export type SuppressionReason = NotificationSuppressedLevel['reason']

export type DeliveryReading = Readonly<{
  push?: PushDeliveryReading | undefined
  suppressed?: readonly Readonly<{ level: string; reason: string }>[] | undefined
}>

/** 一次提交的回执，按判定需要的最小形状。 */
export type SendReceiptView =
  | Readonly<{ kind: 'accepted'; delivery?: DeliveryReading | undefined }>
  | Readonly<{ kind: 'rejected'; reason: string }>
