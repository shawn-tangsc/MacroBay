import type { DatabaseSync } from 'node:sqlite'

import type { StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'
import { redactDiagnosticText } from '@platform/secrets/redaction/redactDiagnostic'
import { CALENDAR_PRODUCT_ID } from '../../application/eventWatchIdentity'

import {
  calendarInterpretationDataKey, calendarInterpretationFailureCodes, calendarInterpretationTier,
  interpretationCitesOnlyEnvelopeNumbers, interpretationHasOutput, interpretationTextFits, interpretationTimeMismatches,
  type CalendarInterpretationFailureCode, type CalendarInterpretationValues
} from './calendarEventInterpretationPolicy'
import {
  calendarInterpretationTaskMessages, type CalendarInterpretationEnvelope, type CalendarInterpretationLocale
} from './calendarEventInterpretationEnvelope'
import { readCalendarInterpretation, readLatestCalendarInterpretation, writeCalendarInterpretation }
  from './calendarEventInterpretationStore'

/**
 * 生成一次解读（R36 技术方案 §4）。
 *
 * 顺序有意：**先判档，再看有没有现成的，最后才花模型调用**。
 * - 低档与未分级：直接 `not-applicable`，连信封都不建；
 * - 同一份数据已有 `ready`：直接返回它（读者点开第二次不重新调模型）；
 * - 失败行：**只有读者要求重试时才再试**（`trigger: 'request'`），自动路径碰上失败就停——
 *   否则一条每次都失败的模型调用会在每个采集周期重烧一遍。
 *
 * 校验只有两类：形状/长度（太短、太长、非法 JSON）与事实（引用了信封里没有的数字）。
 * 不查句式、不查词表：那种规则会随模型换说法而误判。
 */

export type CalendarInterpretationGeneratorDeps = Readonly<{
  database: DatabaseSync
  invoke: (request: Parameters<CalendarInterpretationInvoke>[0]) => ReturnType<CalendarInterpretationInvoke>
  now: () => string
  /**
   * 用量计数（产品 2026-11-25）：**按族 + 档**报一次，进了用量报告才好回答「高档是不是约 20 次/月」。
   * 计数不是节流：它只记，不拦。
   */
  /**
   * 用量计数一行。**`attempted` 是这一行的关键**（2026-12-10 真机）：同一天内已经失败过的事件，
   * 生成器会直接返回那条缓存失败（不再调模型），以前照样记一行 `state: failed`——运维看到
   * 「有失败、没有运行」就以为调度坏了。真调过模型才是「用量」，没调过要能一眼分开。
   */
  /**
   * 结构化日志出口（装配处注入）：`EMPTY_OUTPUT` 这类诊断必须进 `app.log`。
   * 2026-12-11 真机：那行只走了 `console.log`，`app.log` 里一条都没有——所以改成走这个口，
   * 没有注入时退回 `console.log`（用例仍能 spy 到）。
   */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  count?: (line: Readonly<{ eventKey: string; family: string; importance: string
    state: CalendarInterpretationGenerationResult['state'] | 'skipped'
    /** 这一次真的调了模型；`false`＝命中缓存/同日失败短接，没有任何调用。 */
    attempted: boolean
    /** 对读者说的失败档（闭集）；成功/不适用时没有这个键。 */
    failureCode?: CalendarInterpretationFailureCode
    /** **平台原始错误码**（`model-not-ready` / `provider-disabled` / `missing-api-key` / HTTP 类）：
     *  `failureCode` 把前三档并成 `model-unavailable`，真因只剩这一个字段能说清。 */
    upstreamCode?: string
    /** 实际用的那一对，来自 `result.trace`（解析失败时没有）。 */
    providerId?: string
    modelId?: string
    /**
     * 收到响应时的状态码；**没收到响应写 `'none'`**（2026-12-13 真机：只留一个 `provider-error`，
     * 401 / 402 / 超时 / 代理全线一个词，谁也判不出来）。留空与「没有这个字段」会被读成同一件事。
     */
    httpStatus?: number | 'none'
    /** 没收到响应时底层错误的归类（`timeout` / `dns` / `refused` / `tls` / `reset` / `unknown`）。 */
    transportErrorKind?: string
    /** 非 2xx 响应体的前 200 字（**先脱敏再截断**）：服务端原话是 401 与 402 的唯一区别。 */
    bodyPreview?: string
    /** **调用点的具名明细码**（`dsh-runtime-unavailable` / `dsh-invoke-failed` / DSH 自己的码）。 */
    detailCode?: string }>) => void
}>

/**
 * 一次调用的**身份**（事件键 + 数据指纹 + 语言 + 版本）：幂等键与回执行都从它取，
 * 调用方另算一份就会出现「同一份数据两个 key」。
 */
export type CalendarInterpretationCallIdentity = Readonly<{
  eventKey: string
  dataKey: string
  locale: CalendarInterpretationLocale
  generation: number
}>

/**
 * 调用的回执：平台结果 + **具名明细码**（`dsh-runtime-unavailable` / `dsh-invoke-failed` …）。
 *
 * 读者面的失败档仍是平台闭集（`errorCode`），明细码只进日志、回执行与用量行——
 * 三类并成一个 `model-unavailable` 之后，真因只剩这一栏能说清（2026-12-10 真机的教训）。
 */
export type CalendarInterpretationInvokeResult =
  StructuredModelTaskResult<{ text: string }> & Readonly<{ failureDetailCode?: string }>

export type CalendarInterpretationInvoke = (
  request: Readonly<{
    taskId: string
    identity: CalendarInterpretationCallIdentity
    messages: { role: 'system' | 'user'; content: string }[]
    parse: (value: unknown) => { text: string }
  }>
) => Promise<CalendarInterpretationInvokeResult>

export type CalendarInterpretationGeneration = Readonly<{
  eventKey: string
  importance: 'high' | 'medium' | 'low' | undefined
  /**
   * 指标码（`US.PPI.NSA.YOY`）：判「该不该自动出」时与重要性一起用（一级/二级也 auto）。
   * 拿不到就不传——判据退回只看重要性，不猜。
   */
  metricKey?: string
  locale: CalendarInterpretationLocale
  values: CalendarInterpretationValues
  /** 族（指标码第二段 / 官方标题键族名）：只用于用量计数，不参与判据。 */
  family: string
  /** 冻结信封：调用方按事件身份组好（往期、来源名都在里面），这里不读库拼它。 */
  buildEnvelope: () => Readonly<{ envelope: CalendarInterpretationEnvelope; snapshotHash: string; evidenceScope: readonly string[] }>
  /** `request`：读者点开或点重试；`auto`：高档的后台补生成，失败不重试。 */
  trigger: 'auto' | 'request'
  /**
   * 重生成（用户 2026-12-13）：跳过「已有 ready 就返回缓存」，真跑一次模型并写新一版。
   * 与自动路径同一个函数、同一个写口、同一条 onReady 链，不另开手动捷径。
   */
  regenerate?: boolean
  /** 这一版是第几次生成（重生成 +1）；不传就是 1。 */
  generation?: number
}>

export type CalendarInterpretationGenerationResult =
  | Readonly<{ state: 'ready'; text: string; generatedAt: string; snapshotHash: string; evidenceScope: readonly string[]; cached: boolean }>
  /** 这一档不生成：低档与未分级。**不是失败**，不落失败标记。 */
  | Readonly<{ state: 'not-applicable' }>
  | Readonly<{ state: 'failed'; failureCode: CalendarInterpretationFailureCode }>

export function createCalendarInterpretationGenerator(deps: CalendarInterpretationGeneratorDeps) {
  /**
   * **同一事件单飞**（产品 2026-11-25 成本护栏）：连点、双击、快速重开不产生第二次模型调用。
   * 键含 `data_key` 与 `locale`：同一事件的数据变了、或读者换了语言，本来就该是另一次生成。
   * 存在闭包里而不是模块级：两份服务实例（测试、演示装配）不共享在飞队列。
   */
  const inFlight = new Map<string, Promise<CalendarInterpretationGenerationResult>>()

  function generate(input: CalendarInterpretationGeneration): Promise<CalendarInterpretationGenerationResult> {
    const flightKey = `${input.eventKey}|${calendarInterpretationDataKey(input.values)}|${input.locale}`
    const pending = inFlight.get(flightKey)
    if (pending !== undefined) return pending
    const started = run(input)
      .then((outcome) => {
        deps.count?.({ eventKey: input.eventKey, family: input.family, importance: input.importance ?? 'ungraded',
          state: outcome.result.state, attempted: outcome.attempted, ...(outcome.evidence ?? {}) })
        return outcome.result
      })
      .finally(() => { inFlight.delete(flightKey) })
    inFlight.set(flightKey, started)
    return started
  }

  type Evidence = Readonly<{ failureCode?: CalendarInterpretationFailureCode; upstreamCode?: string
    providerId?: string; modelId?: string; httpStatus?: number | 'none'
    transportErrorKind?: string; bodyPreview?: string; detailCode?: string }>
  async function run(input: CalendarInterpretationGeneration): Promise<Readonly<{
    result: CalendarInterpretationGenerationResult; attempted: boolean; evidence?: Evidence }>> {
    if (calendarInterpretationTier({
      importance: input.importance,
      ...(input.metricKey === undefined ? {} : { metricKey: input.metricKey })
    }) === 'never') {
      return { result: { state: 'not-applicable' }, attempted: false }
    }
    const dataKey = calendarInterpretationDataKey(input.values)
    const key = { eventKey: input.eventKey, dataKey, locale: input.locale }
    const existing = readCalendarInterpretation(deps.database, key)
    /**
     * **重生成 = 用户主动要一份新稿**（用户 2026-12-13）：跳过「已有 ready 就返回缓存」，
     * 真跑一次模型并写新一版（`generation` +1）；自动路径的缓存语义一个字没变。
     */
    if (input.regenerate !== true && existing?.state === 'ready' && existing.text !== undefined) {
      return { attempted: false, result: { state: 'ready', text: existing.text, generatedAt: existing.generatedAt,
        snapshotHash: existing.snapshotHash, evidenceScope: existing.evidenceScope, cached: true } }
    }
    /**
     * 自动路径**一天最多重试一次**（Chief 2026-11-29）：从前这里一律不重试，一次供应商抖动
     * 就把那两场发布（`US.PCE.2026-10` / `US.CORE_PCE.2026-10`）的解读永久钉成 failed，
     * 读者再也拿不到。判据是失败行 `generated_at` 的 UTC 日：同一天不再花调用，
     * 过了这一天才试一次；仍失败就把 generated_at 推到今天（`fail()` 就是这么做），当天不再试。
     */
    /**
     * **「同一天最多一次」按事件算，不按数据指纹算**（2026-12-10 真机）：指纹一变（值多了一位精度、
     * 前值改了个写法）就查不到旧失败行，于是同一事件每 10 分钟真调一次——12:18–13:28 那十几批
     * 就是这么来的。这一档只看「这条事件今天有没有失败过」，与 `data_key` 无关。
     */
    const latestFailedToday = (() => {
      if (input.trigger !== 'auto') return undefined
      const latest = readLatestCalendarInterpretation(deps.database, { eventKey: input.eventKey, locale: input.locale })
      if (latest?.state !== 'failed') return undefined
      const failureCode = latest.failureCode
      if (failureCode === undefined) return undefined
      return retryOnLaterUtcDay(latest.generatedAt, deps.now()) ? undefined : { failureCode }
    })()
    if (latestFailedToday !== undefined) {
      return { attempted: false, result: { state: 'failed', failureCode: latestFailedToday.failureCode } }
    }
    if (existing?.state === 'failed' && existing.failureCode !== undefined && input.trigger === 'auto'
      && !retryOnLaterUtcDay(existing.generatedAt, deps.now())) {
      // 今天已经试过并失败：**没有调用**。账要记成「没试」，别记成又失败了一次。
      return { attempted: false, result: { state: 'failed', failureCode: existing.failureCode } }
    }
    const frozen = input.buildEnvelope()
    /**
     * 平台返回的形状探针（2026-12-11 真机）：三条 USAGE 全 `invalid-output`，正文取不到，
     * 但现场没有任何「模型到底返回了什么」的线索。这里记下原始值的类型/键/长度/前 200 字，
     * 只在解析为空的失败路径上打一行——目的是一次就能分出「返回空串」「JSON 里的正文不在
     * `.text`」「解析器把整段吞了」三种。截断、不落密钥（调用方只把这几个字段写日志）。
     */
    let outputProbe: Readonly<{ kind: string; keys?: readonly string[]; length: number; preview: string }> | undefined
    const result = await deps.invoke({
      taskId: `${CALENDAR_PRODUCT_ID}.calendar-interpretation:${input.eventKey}:${dataKey.slice(0, 12)}` as string,
      /**
       * 身份显式交出去（2026-12-15）：DSH 那条通道要用它做**幂等键**与回执行，
       * 让调用点从 taskId 里反解「事件键/指纹/语言/版本」是把格式当契约。
       */
      identity: { eventKey: input.eventKey, dataKey, locale: input.locale, generation: input.generation ?? 1 },
      messages: [...calendarInterpretationTaskMessages(frozen.envelope, input.locale)].map((message) => ({ ...message })),
      // 纯文本优先；平台若仍按结构化返回 `{text}` 也认——壳不再要求模型套（用户 2026-12-09）。
      parse: (value: unknown) => {
        outputProbe = probeOutputShape(value)
        return { text: interpretationOutputTextOf(value) }
      }
    })
    if (!result.ok) {
      const failureCode = mapFailure(result.errorCode)
      /**
       * **证据要跟着失败走**（2026-12-10）：平台的 `result` 里本来就有 `errorCode`、`trace.providerId/
       * modelId`、`httpStatus`，但以前只留下一个 `'provider-error'`——现场只能看到「失败了」。
       * 这一次真因就是这样丢的：`model-unavailable` 三档（没就绪 / 被停用 / 没凭据）并成一个词，
       * 谁也没法判断是哪一档。
       */
      const evidence = Object.freeze({
        failureCode,
        upstreamCode: result.errorCode,
        // 明细码：调用点说的「为什么失败」，与 upstreamCode 分开（一个闭集档、一个原始码）。
        ...(result.failureDetailCode === undefined ? {} : { detailCode: result.failureDetailCode }),
        ...(result.trace?.providerId === undefined ? {} : { providerId: result.trace.providerId }),
        ...(result.trace?.modelId === undefined ? {} : { modelId: result.trace.modelId }),
        /**
         * **现场三件必须写全**（2026-12-13 真机：只有 `provider-error` 一个词）：
         * - `httpStatus`：没收到响应就写 `'none'`——401（key）/ 402（额度）/ 超时 / 代理全线，
         *   差别首先在「有没有状态码」；
         * - `transportErrorKind`：没收到响应时它是唯一能区分超时、DNS、拒连、TLS 的字段；
         * - `bodyPreview`：非 2xx 的服务端原话（脱敏 + 截断），401 与 402 的正文完全不同。
         */
        httpStatus: result.httpStatus ?? 'none' as const,
        ...(result.transportErrorKind === undefined ? {} : { transportErrorKind: result.transportErrorKind }),
        ...(result.responseBodyPreview === undefined
          ? {} : { bodyPreview: bodyPreviewForLog(result.responseBodyPreview) })
      })
      /**
       * **模型未就绪也要落一行**（2026-12-10 改口径）：以前这一档不写库，理由是「那是配置状态，
       * 不该钉死一条解读」。代价是**没有去重的锚**——后台补生成每 10 分钟重看同一批，
       * 每次都当成第一次，于是 12:18–13:28 那十几次真调用全是同一个「没就绪」。
       * 现在落一行 `model-unavailable`：自动路径按「同一天最多一次」自然收口，
       * 读者点重试照旧绕过这条规则；模型修好后下一次成功会把这一行覆盖成 `ready`。
       */
      return { attempted: true, evidence,
        result: fail(deps, key, frozen, failureCode, modelRefOf(evidence), input.regenerate) }
    }
    const text = result.output.text
    /**
     * **内容不拦稿**（用户 2026-12-09「Never Gate AI Output Behind A Rule」）。
     *
     * 只有「没有输出」（空答案）才算失败；正文里的数找不到出处**照发**，只记一行可查的标记，
     * 读者看到的是模型原文。从前这里判 `fact-mismatch` 把整条丢掉，读者什么也看不到。
     */
    if (!interpretationHasOutput(text)) {
      /**
       * **invalid-output 必须可定性**（2026-12-11）：一行日志说清模型返回了什么形状、多长、开头
       * 是什么——只截 200 字、不落密钥。没有这一行，「取不到正文」只能靠猜。
       */
      const emptyOutputLine = {
        marker: 'MI_CALENDAR_INTERPRETATION_EMPTY_OUTPUT',
        eventKey: input.eventKey,
        /**
         * 这一档 `result.ok === true`（模型调用本身成功），所以平台没有 errorCode 可带；
         * 供应商与模型从 trace 里补上——不然这条日志看不出是哪家、哪个模型返回了取不到的形状。
         */
        ...(result.trace?.providerId === undefined ? {} : { providerId: result.trace.providerId }),
        ...(result.trace?.modelId === undefined ? {} : { modelId: result.trace.modelId }),
        ...(outputProbe === undefined
          ? { kind: 'no-output-returned' }
          : { kind: outputProbe.kind, length: outputProbe.length, preview: outputProbe.preview,
            ...(outputProbe.keys === undefined ? {} : { keys: outputProbe.keys }) })
      }
      if (deps.log === undefined) console.log(JSON.stringify(emptyOutputLine))
      else deps.log('warn', 'MI_CALENDAR_INTERPRETATION_EMPTY_OUTPUT', { ...emptyOutputLine })
      return { attempted: true, result: fail(deps, key, frozen, 'invalid-output', undefined, input.regenerate) }
    }
    if (!interpretationTextFits(text)) {
      console.log(JSON.stringify({ marker: 'CALENDAR_INTERPRETATION_LENGTH_OUTSIDE_RANGE', eventKey: input.eventKey, chars: text.trim().length }))
    }
    if (!interpretationCitesOnlyEnvelopeNumbers(text, frozen.envelope)) {
      console.log(JSON.stringify({ marker: 'CALENDAR_INTERPRETATION_UNMATCHED_NUMBERS', eventKey: input.eventKey, text: text.slice(0, 200) }))
    }
    /**
     * 发布时刻对不上：**记一条、正文照发**（AGENTS「Never Gate AI Output Behind A Rule」）。
     * 记录要能回答「哪一句、写的什么、正确是什么」，模型下次能改；这里不判失败、不换句。
     */
    for (const mismatch of interpretationTimeMismatches(text, frozen.envelope)) {
      console.log(JSON.stringify({
        marker: 'CALENDAR_INTERPRETATION_TIME_MISMATCH',
        eventKey: input.eventKey,
        sentence: mismatch.sentence,
        written: mismatch.written,
        scheduledAt: mismatch.scheduledAt
      }))
    }
    const generatedAt = deps.now()
    writeCalendarInterpretation(deps.database, {
      ...key, generation: input.generation ?? 1, state: 'ready', text,
      modelRef: `${result.providerId}/${result.modelId}`,
      generatedAt, snapshotHash: frozen.snapshotHash, evidenceScope: frozen.evidenceScope
    })
    return { attempted: true,
      result: { state: 'ready', text, generatedAt, snapshotHash: frozen.snapshotHash,
        evidenceScope: frozen.evidenceScope, cached: false } }
  }

  function fail(
    _deps: CalendarInterpretationGeneratorDeps,
    key: Readonly<{ eventKey: string; dataKey: string; locale: CalendarInterpretationLocale }>,
    frozen: Readonly<{ snapshotHash: string; evidenceScope: readonly string[] }>,
    failureCode: CalendarInterpretationFailureCode,
    /** 失败也要留「谁失败的」：`provider/model` 与成功行同一列，查库就能看见。 */
    modelRef?: string,
    /** 重生成失败：不落失败行（旧 ready 必须仍可读）。 */
    regenerate?: boolean
  ): CalendarInterpretationGenerationResult {
    // 失败**不写一行新版本**（重生成失败不能把旧 ready 盖掉/遮住）：原因随返回值返回，
    // 旧稿仍按 latest generation 读到；自动路径的失败标记写在这里的那一支保持原样。
    if (regenerate !== true) {
      writeCalendarInterpretation(deps.database, {
        ...key, generation: 1, state: 'failed', failureCode, generatedAt: deps.now(),
        ...(modelRef === undefined ? {} : { modelRef }),
        snapshotHash: frozen.snapshotHash, evidenceScope: frozen.evidenceScope
      })
    }
    return { state: 'failed', failureCode }
  }

  return { generate }
}

/**
 * 自动路径的失败重试窗口：失败行不是**今天**（UTC）写的就允许再试一次。
 * 时间戳读不出来时返回 `true`：坏掉的时间戳不该把一条解读永久钉死。
 */
/** `provider/model`：解析失败（没有 provider）时返回 `undefined`，不编一个名字。 */
function modelRefOf(evidence: Readonly<{ providerId?: string; modelId?: string }>): string | undefined {
  if (evidence.providerId === undefined) return undefined
  return `${evidence.providerId}/${evidence.modelId ?? 'default'}`
}

export function retryOnLaterUtcDay(failedAt: string, now: string): boolean {
  const day = failedAt.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return true
  return day !== now.slice(0, 10)
}

/** 平台错误码 → 我们对读者说的三类失败。闭集映射，表外一律 `provider-error`。 */
/**
 * 响应体片段进日志前的两道处理：**先脱敏、再压成一行、最后截断**。
 *
 * 保留服务端原话（401 与 402 的差别全在这句里），但凭据、URL 里的值、home 路径一律不许进日志；
 * 平台已经截到 200 字，这里再截一次是因为日志字段还会被序列化、不该无限长。
 */
export function bodyPreviewForLog(raw: string): string {
  return redactDiagnosticText(raw).replace(/\s+/gu, ' ').trim().slice(0, 200)
}

function mapFailure(code: string): CalendarInterpretationFailureCode {
  if (code === 'model-not-ready' || code === 'provider-disabled' || code === 'missing-api-key') return 'model-unavailable'
  if (code === 'timeout') return 'timeout'
  if (code === 'invalid-json' || code === 'schema-validation-failed') return 'invalid-output'
  return calendarInterpretationFailureCodes.includes(code as CalendarInterpretationFailureCode)
    ? code as CalendarInterpretationFailureCode
    : 'provider-error'
}
/**
 * 平台返回值的**正文提取**（唯一一处）：壳不再要求模型套 JSON（用户 2026-12-09），但不同供应商
 * 落回来的形状并不一样——纯文本、`{text}`、`{content}`、`{message:{content}}`、
 * `{choices:[{message:{content}}]}`、`{output_text}`、`{answer}` 都见过。取不到就回空串（交给
 * `interpretationHasOutput` 判 invalid-output），**绝不在这里编一段正文**。
 *
 * `{answer}` 是 2026-12-11 真机：同一轮里两条 CPI 都答对了，正文在 `answer` 里，解析器不认这个键，
 * 于是判成 `invalid-output` 重烧了一次调用。键名是模型的自由，不让清单追着它跑，所以再加一条
 * 兜底：对象里**只有一个非空字符串值**时取它；两个以上就不取——那时「哪一串是正文」没有事实
 * 依据，乱选等于替模型编一段。
 */
export function interpretationOutputTextOf(value: unknown): string {
  const text = outputTextAt(value, 0)
  return text === undefined ? '' : text.trim()
}

function outputTextAt(value: unknown, depth: number): string | undefined {
  if (depth > 4) return undefined
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  for (const key of ['text', 'content', 'output_text', 'answer'] as const) {
    const candidate = record[key]
    if (typeof candidate === 'string') return candidate
    if (candidate !== undefined && typeof candidate === 'object') {
      const nested = outputTextAt(candidate, depth + 1)
      if (nested !== undefined) return nested
    }
  }
  const message = record.message
  if (message !== undefined && typeof message === 'object') {
    const nested = outputTextAt(message, depth + 1)
    if (nested !== undefined) return nested
  }
  const choices = record.choices
  if (Array.isArray(choices)) {
    for (const choice of choices) {
      const nested = outputTextAt(choice, depth + 1)
      if (nested !== undefined) return nested
    }
  }
  // 键名未知但只有一个非空字符串：它只能是正文本身（取不到仍是 undefined，不改判空口径）。
  const strings = Object.values(record).filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
  return strings.length === 1 ? strings[0] : undefined
}

/** 解析失败时的形状探针：类型/键/长度/前 200 字（截断，不含密钥——只写日志用）。 */
export function probeOutputShape(value: unknown): Readonly<{ kind: string; keys?: readonly string[]; length: number; preview: string }> {
  if (value === null) return Object.freeze({ kind: 'null', length: 0, preview: '' })
  if (typeof value === 'string') {
    return Object.freeze({ kind: 'string', length: value.length, preview: value.slice(0, 200) })
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>)
    let serialised = ''
    try { serialised = JSON.stringify(value) } catch { serialised = '' }
    return Object.freeze({ kind: Array.isArray(value) ? 'array' : 'object', keys, length: serialised.length,
      preview: serialised.slice(0, 200) })
  }
  return Object.freeze({ kind: typeof value, length: 0, preview: String(value).slice(0, 200) })
}
