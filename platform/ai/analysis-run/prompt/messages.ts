import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

/** 提示词消息外壳：system/user 两轮；正文与 domain 段落由能力拼。 */
export function analysisPromptMessages(input: Readonly<{ system: string; user: string }>): StructuredModelMessage[] {
  return [
    { role: 'system', content: input.system },
    { role: 'user', content: input.user }
  ]
}
