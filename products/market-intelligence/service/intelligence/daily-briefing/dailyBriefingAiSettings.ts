export type DailyBriefingEditorialModel =
  | Readonly<{ state: 'disabled' }>
  /** 卯兔的 DSH 会话自己决定模型：平台不再校验/记录默认模型。 */
  | Readonly<{ state: 'agent-session' }>
  | Readonly<{
    state: 'agent'
    providerId: string
    modelId: string
    source: 'default' | 'custom'
    fallback?: 'custom-unavailable'
  }>
  | Readonly<{ state: 'unavailable'; reason: 'default-unavailable' }>
