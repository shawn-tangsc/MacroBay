import { httpRequest, type HttpClientOptions, type HttpClientRequest } from '@platform/jobs/transport/httpClient'
import { getPlatformFetch } from '@platform/network/platformFetch'

export function intelligenceHttpRequest(
  request: HttpClientRequest,
  options: Omit<HttpClientOptions, 'fetchImpl'> = {}
) {
  return httpRequest(request, {
    ...options,
    fetchImpl: getPlatformFetch()
  })
}
