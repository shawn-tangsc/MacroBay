/**
 * 利率路径读口的旧产品路径：C7-2 已把实现搬进 macro-research 能力包，这里只做转发，
 * 产品页面与既有测试仍从本路径取同一份客户端与校验器。
 */
export {
  policyPathReadingClient as policyPathClient,
  sanitizePolicyPathReadResult as sanitize,
  type PolicyPathReadResult
} from '@capabilities/macro-research/ui'
