import { providerCategoryOf } from '@platform/ai/providers/providerPresets'

export const analysisLocalModelRejectionCode = 'analysis-local-model-not-allowed' as const

export function hostOfBaseUrl(baseUrl: string | undefined): string | undefined {
  const trimmed = baseUrl?.trim() ?? ''
  if (trimmed.length === 0) return undefined
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `http://${trimmed}`)
    const host = url.hostname.trim().toLowerCase()
    return host.length === 0 ? undefined : host
  } catch {
    return undefined
  }
}

export function isLocalOrPrivateHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/gu, '')
  if (normalized.length === 0) return false
  if (normalized === 'localhost' || normalized === '::1' || normalized === '0.0.0.0') return true
  if (normalized.endsWith('.local') || normalized.endsWith('.localhost')) return true
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(normalized)
  if (match === null) return false
  const [a, b] = [Number(match[1]), Number(match[2])]
  if (a === 127 || a === 10 || a === 0) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return false
}

export function analysisModelRejectionOf(
  input: Readonly<{ providerId: string; baseUrl?: string }>
): string | undefined {
  const providerId = input.providerId.trim()
  if (providerId.length === 0) return undefined
  if (providerCategoryOf(providerId) === 'local') return analysisLocalModelRejectionCode
  const host = hostOfBaseUrl(input.baseUrl)
  if (host !== undefined && isLocalOrPrivateHost(host)) return analysisLocalModelRejectionCode
  return undefined
}
