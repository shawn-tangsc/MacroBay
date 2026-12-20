import type { CredentialProbeFailureCode } from '../schema/credentialProbeFailureCode'

/** 凭据探针的结果回执（纯形状）：成功，或失败并带一个共享失败词汇里的原因码。 */
export type CredentialProbeOutcome =
  | Readonly<{ state: 'succeeded' }>
  | Readonly<{ state: 'failed'; failureCode: CredentialProbeFailureCode }>
