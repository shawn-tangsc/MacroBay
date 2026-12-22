/**
 * 凭据探针的失败词汇（各 provider 共用；不含 provider 细节与凭据材料，可交给渲染层）。
 */
export type CredentialProbeFailureCode =
  | 'credential-invalid'
  | 'credential-not-configured'
  | 'authentication-failed'
  | 'plan-restricted'
  | 'credits-exhausted'
  | 'rate-limited'
  | 'transport-unavailable'
  | 'request-timeout'
  | 'response-unavailable'
  | 'response-shape-invalid'
