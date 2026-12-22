/**
 * Display-only context card attached to a chat user message.
 *
 * The raw reference stays in the message text; this shape only carries what the
 * transcript renders above the question.
 */
export type AgentChatContextReference = {
  kind: string
  label: string
  detail?: string
  /** Product-owned identity for renderers/actions; never displayed raw. */
  payload?: Record<string, unknown>
}
