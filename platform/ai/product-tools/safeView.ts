export function sanitizeSafeView<T extends Record<string, unknown>>(value: T): T {
  assertSafeValue(value)
  return value
}

function assertSafeValue(value: unknown): void {
  if (typeof value === 'string') {
    if (/apiKey=|apiSecret=|authorization=|payloadBody/i.test(value)) {
      throw new Error('Unsafe intelligence view contained secret-like content.')
    }
    return
  }

  if (Array.isArray(value)) {
    value.forEach(assertSafeValue)
    return
  }

  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) {
      assertSafeValue(nested)
    }
  }
}
