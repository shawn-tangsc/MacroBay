import type { ProviderStateAccessor } from '../providers/modelProviderTypes'
import { requestOpenAiCompatibleChatCompletion } from './openAiChatCompletionClient'
import { resolveChatModelForRuntime, resolveSafeModelLabelsFromState } from './resolveChatModel'
import type {
  SafeModelInvocationTrace,
  StructuredModelInvocationErrorCode,
  StructuredModelMessage,
  StructuredModelTaskRequest,
  StructuredModelTaskResult,
  TransportErrorKind
} from './structuredModelInvocationTypes'
import { classifyTransportError } from './transportErrorKind'


/**
 * 结构化输出的 JSON 提取（2026-12-08）：本地小模型经常把 JSON 包在 ```json 围栏里、
 * 或前后带一句解释。**只放宽包装形式**——字段判据仍由调用方的 `parse` 负责，不在这里放宽。
 *
 * 顺序：纯 JSON 优先；否则剥 ```json / ``` 围栏；否则从第一个 `{` 起取第一个括号配平的对象。
 * 都提不出来才算 `invalid-json`。
 */
export function parseStructuredJsonContent(content: string): { ok: true; value: unknown } | { ok: false } {
  const direct = tryParseJson(content)
  if (direct.ok) return direct

  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(content)
  if (fence?.[1]) {
    const fenced = tryParseJson(fence[1].trim())
    if (fenced.ok) return fenced
  }

  const start = content.indexOf('{')
  if (start < 0) return { ok: false }
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < content.length; index += 1) {
    const char = content[index]!
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        const object = tryParseJson(content.slice(start, index + 1))
        return object.ok ? object : { ok: false }
      }
    }
  }
  return { ok: false }
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

const DEFAULT_TIMEOUT_MS = 45_000
const DEFAULT_MAX_CONCURRENT = 4

export type StructuredModelInvocationService = ReturnType<typeof createStructuredModelInvocationService>

export function createStructuredModelInvocationService(deps: {
  getProviderState: ProviderStateAccessor
  /** 出网通道，必传；由组合根注入。 */
  fetch: typeof fetch
  defaultTimeoutMs?: number
  maxConcurrent?: number
}) {
  const defaultTimeoutMs = deps.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxConcurrent = deps.maxConcurrent ?? DEFAULT_MAX_CONCURRENT
  let activeCount = 0
  const waitQueue: Array<() => void> = []

  async function acquireSlot(): Promise<void> {
    if (activeCount < maxConcurrent) {
      activeCount += 1
      return
    }

    await new Promise<void>((resolve) => {
      waitQueue.push(resolve)
    })
    activeCount += 1
  }

  function releaseSlot(): void {
    activeCount = Math.max(0, activeCount - 1)
    const next = waitQueue.shift()
    next?.()
  }

  return {
    async resolveSafeModelLabels(providerId?: string, modelId?: string) {
      const providerState = await deps.getProviderState()
      return resolveSafeModelLabelsFromState(providerState, providerId, modelId)
    },

    async invoke<TOutput>(
      request: StructuredModelTaskRequest<TOutput>
    ): Promise<StructuredModelTaskResult<TOutput>> {
      const startedAt = Date.now()
      await acquireSlot()

      try {
        const resolved = await resolveChatModelForRuntime(deps.getProviderState, request.providerId, request.modelId)
        if (!resolved.ok) {
          return failure(request.taskId, resolved.errorCode, startedAt)
        }

        // A caller that is already aborted must not spend a request at all: the answer is known
        // before the connection is opened, and `cancelled` says why.
        const externalAbort = request.abortSignal
        if (externalAbort?.aborted) {
          return failure(request.taskId, 'cancelled', startedAt, resolved.model.providerId, resolved.model.modelId)
        }

        const abortController = new AbortController()
        const timeoutMs = request.timeoutMs ?? defaultTimeoutMs
        // Who ended the call decides what the caller is told. Only this budget turning over is a
        // timeout; an abort from the caller (window closed, job cancelled, app shutting down) is
        // reported as `cancelled`, and the two used to arrive as one code.
        let timedOut = false
        // The budget must release the caller **even if the transport ignores the abort**. Electron's
        // `net.fetch` was observed holding a promise open for eight hours after the signal fired:
        // the timeout existed, the call was abandoned, and the analysis run stayed `running` for
        // good. So the deadline is also raced against the call; the abort is only a best effort.
        let expire = (): void => undefined
        const deadline = new Promise<'deadline'>(resolve => { expire = () => resolve('deadline') })
        const timeoutId = setTimeout(() => {
          timedOut = true
          abortController.abort()
          expire()
        }, timeoutMs)
        const onExternalAbort = () => abortController.abort()
        externalAbort?.addEventListener('abort', onExternalAbort, { once: true })

        try {
          const call = requestOpenAiCompatibleChatCompletion({
            baseUrl: resolved.model.baseUrl,
            apiKey: resolved.model.apiKey,
            modelId: resolved.model.modelId,
            messages: request.messages,
            jsonMode: true,
            fetch: deps.fetch,
            abortSignal: abortController.signal
          })
          // An abandoned call may still reject later; that must not surface as an unhandled
          // rejection, and its answer no longer belongs to anyone.
          call.catch(() => undefined)
          const completion = await Promise.race([call, deadline])

          if (completion === 'deadline') {
            return failure(request.taskId, 'timeout', startedAt, resolved.model.providerId, resolved.model.modelId)
          }
          if (!completion.ok) {
            return failure(
              request.taskId,
              completion.errorCode,
              startedAt,
              resolved.model.providerId,
              resolved.model.modelId,
              {
                ...(completion.status === undefined ? {} : { httpStatus: completion.status }),
                ...(completion.transportErrorKind === undefined ? {} : { transportErrorKind: completion.transportErrorKind }),
                ...(completion.bodyPreview === undefined ? {} : { responseBodyPreview: completion.bodyPreview })
              }
            )
          }

          const extracted = parseStructuredJsonContent(completion.content)
          if (!extracted.ok) {
            return failure(
              request.taskId,
              'invalid-json',
              startedAt,
              resolved.model.providerId,
              resolved.model.modelId
            )
          }
          const parsedJson = extracted.value

          let output: TOutput
          try {
            output = request.parse(parsedJson)
          } catch {
            return failure(
              request.taskId,
              'schema-validation-failed',
              startedAt,
              resolved.model.providerId,
              resolved.model.modelId
            )
          }

          return {
            ok: true,
            output,
            providerId: resolved.model.providerId,
            modelId: resolved.model.modelId,
            trace: createTrace(request.taskId, startedAt, resolved.model.providerId, resolved.model.modelId)
          }
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            return failure(
              request.taskId,
              timedOut ? 'timeout' : 'cancelled',
              startedAt,
              resolved.model.providerId,
              resolved.model.modelId
            )
          }
          return failure(
            request.taskId,
            'provider-error',
            startedAt,
            resolved.model.providerId,
            resolved.model.modelId,
            { transportErrorKind: classifyTransportError(error) }
          )
        } finally {
          clearTimeout(timeoutId)
          externalAbort?.removeEventListener('abort', onExternalAbort)
        }
      } finally {
        releaseSlot()
      }
    },

    /**
     * 纯文本调用（2026-12-08）：本地小模型的三问只回 `bearish` / `4` / 译文，不是 JSON。
     * 与 `invoke` 共用模型解析、并发、超时与取消；只是不解析、不跑 `parse`，把原文交回。
     */
    async invokeText(request: Readonly<{
      taskId: string
      providerId?: string
      modelId?: string
      messages: StructuredModelMessage[]
      timeoutMs?: number
      abortSignal?: AbortSignal
    }>): Promise<
      | Readonly<{
        ok: true
        text: string
        providerId: string
        modelId: string
        /** 服务端报的真实用量（有些源不回）：日志里的 prompt_tokens 只认它，不认估算。 */
        usage?: Readonly<{ promptTokens?: number; completionTokens?: number }>
        trace: SafeModelInvocationTrace
      }>
      | StructuredModelTaskResult<never>
    > {
      const startedAt = Date.now()
      await acquireSlot()
      try {
        const resolved = await resolveChatModelForRuntime(deps.getProviderState, request.providerId, request.modelId)
        if (!resolved.ok) return failure(request.taskId, resolved.errorCode, startedAt)

        const externalAbort = request.abortSignal
        if (externalAbort?.aborted) {
          return failure(request.taskId, 'cancelled', startedAt, resolved.model.providerId, resolved.model.modelId)
        }

        const abortController = new AbortController()
        const timeoutMs = request.timeoutMs ?? defaultTimeoutMs
        let timedOut = false
        let expire = (): void => undefined
        const deadline = new Promise<'deadline'>(resolve => { expire = () => resolve('deadline') })
        const timeoutId = setTimeout(() => {
          timedOut = true
          abortController.abort()
          expire()
        }, timeoutMs)
        const onExternalAbort = () => abortController.abort()
        externalAbort?.addEventListener('abort', onExternalAbort, { once: true })

        try {
          const call = requestOpenAiCompatibleChatCompletion({
            baseUrl: resolved.model.baseUrl,
            apiKey: resolved.model.apiKey,
            modelId: resolved.model.modelId,
            messages: request.messages,
            jsonMode: false,
            fetch: deps.fetch,
            abortSignal: abortController.signal
          })
          call.catch(() => undefined)
          const completion = await Promise.race([call, deadline])

          if (completion === 'deadline') {
            return failure(request.taskId, 'timeout', startedAt, resolved.model.providerId, resolved.model.modelId)
          }
          if (!completion.ok) {
            return failure(
              request.taskId,
              completion.errorCode,
              startedAt,
              resolved.model.providerId,
              resolved.model.modelId,
              {
                ...(completion.status === undefined ? {} : { httpStatus: completion.status }),
                ...(completion.transportErrorKind === undefined ? {} : { transportErrorKind: completion.transportErrorKind }),
                ...(completion.bodyPreview === undefined ? {} : { responseBodyPreview: completion.bodyPreview })
              }
            )
          }
          return {
            ok: true,
            text: stripChatTemplateTokens(completion.content),
            providerId: resolved.model.providerId,
            modelId: resolved.model.modelId,
            ...(completion.usage === undefined ? {} : { usage: completion.usage }),
            trace: createTrace(request.taskId, startedAt, resolved.model.providerId, resolved.model.modelId)
          }
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            return failure(request.taskId, timedOut ? 'timeout' : 'cancelled', startedAt, resolved.model.providerId, resolved.model.modelId)
          }
          return failure(request.taskId, 'provider-error', startedAt, resolved.model.providerId, resolved.model.modelId, {
            transportErrorKind: classifyTransportError(error)
          })
        } finally {
          clearTimeout(timeoutId)
          externalAbort?.removeEventListener('abort', onExternalAbort)
        }
      } finally {
        releaseSlot()
      }
    }
  }
}

/**
 * 剥掉 ChatML 家族的模板 token（`<|im_end|>`、`<|eot_id|>`、`<|endoftext|>`…），再 `trim()`。
 *
 * 2026-12-08 本机千问实测：每条回复末尾都带 `<|im_end|>`，`finish_reason` 是 `stop`，加 `stop`
 * 参数也去不掉——只能调用侧剥。留在文本里会静默改坏下游判据：闭集字段（事件类）比不中就被降级成
 * `other`，译文则把 token 一起存进库。
 *
 * 只认 `<|…|>` 这一种形状。**不许**把普通文本里的 `|` 当分隔符剥掉——`a | b` 是下游自己的语法。
 */
export function stripChatTemplateTokens(text: string): string {
  return text.replace(/<\|[^<>|]*\|>/g, '').trim()
}

function failure(
  taskId: string,
  errorCode: StructuredModelInvocationErrorCode,
  startedAt: number,
  providerId?: string,
  modelId?: string,
  evidence?: Readonly<{ httpStatus?: number; transportErrorKind?: TransportErrorKind; responseBodyPreview?: string }>
): StructuredModelTaskResult<never> {
  return {
    ok: false,
    errorCode,
    ...(evidence?.httpStatus === undefined ? {} : { httpStatus: evidence.httpStatus }),
    ...(evidence?.transportErrorKind === undefined ? {} : { transportErrorKind: evidence.transportErrorKind }),
    ...(evidence?.responseBodyPreview === undefined ? {} : { responseBodyPreview: evidence.responseBodyPreview }),
    trace: createTrace(taskId, startedAt, providerId, modelId, errorCode)
  }
}

function createTrace(
  taskId: string,
  startedAt: number,
  providerId?: string,
  modelId?: string,
  errorCode?: StructuredModelInvocationErrorCode
): SafeModelInvocationTrace {
  return {
    taskId,
    providerId,
    modelId,
    durationMs: Date.now() - startedAt,
    errorCode
  }
}
