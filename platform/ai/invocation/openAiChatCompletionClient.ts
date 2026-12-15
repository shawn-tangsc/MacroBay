import { buildChatCompletionsUrl } from '../providers/providerEndpoints'
import type { StructuredModelMessage, TransportErrorKind } from './structuredModelInvocationTypes'
import { classifyTransportError } from './transportErrorKind'

export type ChatCompletionRequest = {
  baseUrl: string
  apiKey: string
  modelId: string
  messages: StructuredModelMessage[]
  temperature?: number
  jsonMode?: boolean
  /** 出网通道，必传；由组合根注入 `platformFetch`。 */
  fetch: typeof fetch
  abortSignal?: AbortSignal
}

export type ChatCompletionResult =
  | {
      ok: true
      content: string
      /** 服务端报的用量（有些自托管服务不回这一块）：真实 token 数只能从这里来，不能估算。 */
      usage?: Readonly<{ promptTokens?: number; completionTokens?: number }>
    }
  | {
      ok: false
      errorCode: 'rate-limited' | 'provider-error'
      /** 收到响应时带的状态码；没收到响应时没有它，改由 `transportErrorKind` 说明。 */
      status?: number
      /** 没收到响应时底层错误的归类（DNS / 拒绝 / 重置 / TLS / 超时 / 中止 / 未知）。 */
      transportErrorKind?: TransportErrorKind
      /**
       * 响应体前 200 字（2026-12-08）：非 2xx 时服务端说的话是排查的唯一线索，
       * 「HTTP 500」本身说明不了是哪一步坏了。截断在这里做，调用方拿到的是已经收窄的文本。
       */
      bodyPreview?: string
    }

export async function requestOpenAiCompatibleChatCompletion(
  input: ChatCompletionRequest
): Promise<ChatCompletionResult> {
  try {
    const response = await input.fetch(buildChatCompletionsUrl(input.baseUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: input.modelId,
        messages: input.messages,
        temperature: input.temperature ?? 0.1,
        response_format: input.jsonMode === false ? undefined : { type: 'json_object' }
      }),
      signal: input.abortSignal
    })

    if (!response.ok) {
      const bodyPreview = await readBodyPreview(response)
      if (response.status === 429) {
        return { ok: false, errorCode: 'rate-limited', status: response.status, ...(bodyPreview === undefined ? {} : { bodyPreview }) }
      }
      return { ok: false, errorCode: 'provider-error', status: response.status, ...(bodyPreview === undefined ? {} : { bodyPreview }) }
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
    }
    const content = payload.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) {
      return { ok: false, errorCode: 'provider-error' }
    }

    const promptTokens = typeof payload.usage?.prompt_tokens === 'number' ? payload.usage.prompt_tokens : undefined
    const completionTokens = typeof payload.usage?.completion_tokens === 'number' ? payload.usage.completion_tokens : undefined
    return {
      ok: true,
      content: content.trim(),
      ...(promptTokens === undefined && completionTokens === undefined
        ? {}
        : { usage: { ...(promptTokens === undefined ? {} : { promptTokens }), ...(completionTokens === undefined ? {} : { completionTokens }) } })
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error
    }
    // 没收到任何响应：把底层错误归进闭集，交给上层按事实判 `connect-failed` / `gateway-timeout`。
    return { ok: false, errorCode: 'provider-error', transportErrorKind: classifyTransportError(error) }
  }
}

/**
 * 非 2xx 的响应体前 200 字。读不出来就是「读不到」——不编空串，也不让读取失败盖住状态码。
 */
async function readBodyPreview(response: Response): Promise<string | undefined> {
  try {
    const text = (await response.text()).trim()
    return text.length === 0 ? undefined : text.slice(0, 200)
  } catch {
    return undefined
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}
