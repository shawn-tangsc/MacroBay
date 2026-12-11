import { net } from 'electron'

import { reportInterfaceCallFailure } from '../notifications/producers/failureReportingPort'

/**
 * 出站 HTTP 的唯一入口。这里只判**传输层**失败（网络错误、超时、非 2xx）——
 * 内容不可解析不在这一层判：这里拿不到消费方的期望形状，硬判要么改所有调用方、
 * 要么造误报；那类失败已由源级连续失败事件覆盖（翻案条件：消费方把期望形状传进来）。
 *
 * 显示名用**主机名**：传输层没有产品标签，主机名不含路径、查询与凭据，是这里能拿到的最小事实。
 */
function hostOf(input: RequestInfo | URL): string {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    return new URL(raw).host
  } catch {
    return 'unknown-host'
  }
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: unknown } | null | undefined)?.name
  return name === 'TimeoutError' || name === 'AbortError'
}

export function getPlatformFetch(): typeof fetch {
  const base = net.fetch.bind(net)
  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let response: Response
    try {
      response = await base(input as never, init as never)
    } catch (error) {
      reportInterfaceCallFailure({
        final: true,
        kind: isTimeout(error) ? 'timeout' : 'network',
        endpoint: hostOf(input),
        occurredAt: new Date().toISOString()
      })
      throw error
    }
    if (!response.ok) {
      reportInterfaceCallFailure({
        final: true,
        kind: 'non-2xx',
        endpoint: hostOf(input),
        occurredAt: new Date().toISOString()
      })
    }
    return response
  }
  return wrapped as typeof fetch
}
