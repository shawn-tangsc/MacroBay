import type { PolicyPathContextRead, PolicyPathQueryService } from './policy-path/policyPathQueryService'

/**
 * 政策路径的只读包装（2026-12-09 从 `intelligenceModule` 搬出来，语义不变）。
 *
 * 分析读的是**公共查询口**，不是简报那条直连句柄：这层包装只做直连句柄做不到的那件事——
 * 读者把源关掉时回答 `disabled`（而不是把旧赔率漏给分析，也不是把读者主动关的东西报成缺口）。
 */
export function createPolicyPathContextRead(input: Readonly<{
  query: PolicyPathQueryService
  /** 只读读者设置：源开关。 */
  isSourceEnabled: () => Promise<boolean>
}>): (request: Readonly<{ asOf: string }>) => Promise<PolicyPathContextRead> {
  return async ({ asOf }) => {
    try {
      if (!await input.isSourceEnabled()) return { state: 'disabled' }
      const reading = input.query.read({ asOf })
      return reading ? { state: 'available', reading } : { state: 'unavailable' }
    } catch {
      return { state: 'unavailable' }
    }
  }
}
