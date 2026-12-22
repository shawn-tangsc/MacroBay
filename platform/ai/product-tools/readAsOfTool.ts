/**
 * 工具面声明的是任意 RFC3339 `date-time`；读口要求规范 UTC 毫秒形式。
 * 规范化与错误映射只放这一处，能力工具拿到 `asOf` 都先过它。
 */
export function canonicalAsOfOf(input: unknown): string | undefined {
  const raw = (input as { asOf?: unknown } | null)?.asOf
  if (typeof raw !== 'string') return undefined
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined
}

export function requireCanonicalAsOf(input: unknown): Record<string, unknown> {
  const parsed = (input ?? {}) as Record<string, unknown>
  const asOf = canonicalAsOfOf(parsed)
  if (asOf === undefined) {
    throw Object.assign(new Error('as-of-required'), { code: 'invalid-input' })
  }
  return { ...parsed, asOf }
}

export async function readWithNormalizedAsOf<T>(
  input: unknown,
  read: (parsed: Record<string, unknown>) => Promise<T>
): Promise<T> {
  const parsed = requireCanonicalAsOf(input)
  try {
    return await read(parsed)
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
      code: (error as { code?: unknown } | null)?.code ?? 'query-failed'
    })
  }
}
