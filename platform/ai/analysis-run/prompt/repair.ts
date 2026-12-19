import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'

/** 值得再采样一次的拒收：形状/证据引用问题，不是策略或环境失败（所有分析线共用）。 */
export const repairableRejection: ReadonlySet<string> = new Set([
  ANALYSIS_ERROR_CODES.invalidJson,
  ANALYSIS_ERROR_CODES.invalidOutputSchema,
  ANALYSIS_ERROR_CODES.missingEvidence
])

/** 被拒回答带回去给模型看（截断上限由平台统一）；领域修复话术由能力拼。 */
export function rejectedAnswerMessage(output: unknown, limit = 4_000): StructuredModelMessage | undefined {
  try {
    const text = JSON.stringify(output)
    if (!text || text === '{}') return undefined
    return { role: 'assistant', content: text.length > limit ? `${text.slice(0, limit)}…` : text }
  } catch {
    return undefined
  }
}

export function repairMessagesFrom(input: Readonly<{ instruction: string; previous?: unknown }>): StructuredModelMessage[] {
  const answer = input.previous === undefined ? undefined : rejectedAnswerMessage(input.previous)
  return [
    ...(answer === undefined ? [] : [answer]),
    { role: 'user', content: input.instruction }
  ]
}
