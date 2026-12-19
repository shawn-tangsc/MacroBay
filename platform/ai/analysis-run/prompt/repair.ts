import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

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
