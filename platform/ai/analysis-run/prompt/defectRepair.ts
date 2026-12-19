import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import { repairMessagesFrom } from './repair'

/** 一次拒收的公共形状；领域话术与码值由能力提供。 */
export type AnalysisDefect = Readonly<{
  errorCode: string
  rule?: string
  repairHint?: string
  detail?: string
}>

export type DefectRepairPolicy = Readonly<{
  instructions: Readonly<Record<string, string>>
  /** 没有命中具体话术时的通用提示。 */
  fallbackInstruction: string
  /** 按 `rule` 上前缀命中，命中后使用同前缀的那条话术。 */
  rulePrefixInstructionKey: string
  /** `errorCode` 命中时匹配的码值。 */
  errorCodeMatch: string
  /** `errorCode` 命中时使用的话术键。 */
  errorCodeInstructionKey: string
  /** 消息最前面的必说规则（可为空串）。 */
  leadingRule: string
  /** 话术之后统一的收尾要求。 */
  closingInstruction: string
}>

function repairInstructionFor(defect: AnalysisDefect, policy: DefectRepairPolicy): string {
  const rule = defect.rule ?? ''
  const where = defect.repairHint ?? defect.detail
  const specific = where === undefined ? '' : `具体是这一处：${where}。`
  if (rule.startsWith(policy.rulePrefixInstructionKey)) {
    return `${policy.instructions[policy.rulePrefixInstructionKey] ?? policy.fallbackInstruction}${specific}`
  }
  if (defect.errorCode === policy.errorCodeMatch) {
    return `${policy.instructions[policy.errorCodeInstructionKey] ?? policy.fallbackInstruction}${specific}`
  }
  return `${policy.instructions[rule] ?? policy.fallbackInstruction}${specific}`
}

/** 被拒回答截断带回 + 点名缺陷的一句修复要求。 */
export function repairMessageForDefect(
  defect: AnalysisDefect,
  policy: DefectRepairPolicy,
  previous?: unknown
): StructuredModelMessage[] {
  return repairMessagesFrom({
    previous,
    instruction: `${policy.leadingRule}${repairInstructionFor(defect, policy)}${policy.closingInstruction}`
  })
}
