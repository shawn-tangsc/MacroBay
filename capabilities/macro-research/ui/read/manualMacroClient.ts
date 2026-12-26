import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { MANUAL_MACRO_IPC_METHODS } from '../../contracts/manualMacroIpc'

/**
 * 宏观抽屉右上角两个动作的只读/触发入口（Chief 2026-12-07）。
 *
 * 三个命令各回一个**可判定的形状**：
 * - 解读：入队了没有；失败给具名原因码（不合并成「请稍后重试」）；
 * - 状态：忙碌与否、有没有可推送的那一条；
 * - 推送：发的是哪条 runId，以及回执（通道数与结果）。
 *
 * 形状不认就按失败处理，不当成功——服务端改了契约必须红在界面上，而不是点了没反应。
 */
export type ManualMacroConclusion = Readonly<{
  runId: string
  paragraphs: readonly string[]
  dataGaps?: readonly string[]
  generatedAt?: string
}>

export type ManualMacroState = Readonly<{
  busy: boolean
  pushableRunId: string | null
  conclusion?: ManualMacroConclusion | null
  /** 最新一份已发布的宏观解读（不限来源）；服务端没给这个字段时不带。 */
  latest?: ManualMacroConclusion | null
}>

export type ManualMacroStartResult =
  | Readonly<{ state: 'queued'; eventGroupId: string }>
  | Readonly<{ state: 'failed'; reason: string }>

export type ManualMacroPushResult =
  | Readonly<{ state: 'accepted'; runId: string; channelCount: number }>
  | Readonly<{ state: 'failed'; reason: string }>

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 已知的拒绝码：每一个都必须有自己的一句人话（`macroDrawerActionsCopy` 那张表与它对账）。 */
export const MANUAL_MACRO_REFUSAL_CODES = Object.freeze([
  'macro-input-unavailable',
  'analysis-not-enabled',
  'analysis-provider-not-ready',
  'analysis-already-available',
  'analysis-invalid-request',
  'analysis-event-group-not-found',
  'analysis-event-group-invalid'
] as const)

/**
 * 服务端拒绝的原因码：已知的原样带出来。
 *
 * 认不出的**不许悄悄折成通用句**：先打一条带原始 name/message 的日志（这是唯一能查的地方），
 * 再回通用码。2026-12-07 真机那一跳就是被折成「请求没有完成」，把真正的
 * `analysis-event-group-invalid` 藏了几个小时。
 */
function refusalCodeOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const known = MANUAL_MACRO_REFUSAL_CODES.find(code => text.includes(code))
  if (known !== undefined) return known
  console.warn('[mi-manual-macro-refused]', error instanceof Error ? error.name : typeof error, text)
  return 'analysis-request-failed'
}

function conclusionOf(value: unknown): ManualMacroConclusion | null | undefined {
  if (value === null) return null
  if (isRecord(value) && typeof value.runId === 'string'
    && Array.isArray(value.paragraphs)
    && value.paragraphs.every(paragraph => typeof paragraph === 'string')) {
    if (value.generatedAt !== undefined && typeof value.generatedAt !== 'string') return undefined
    if (value.dataGaps !== undefined && (!Array.isArray(value.dataGaps) || !value.dataGaps.every(gap => typeof gap === 'string'))) return undefined
    return {
      runId: value.runId,
      paragraphs: value.paragraphs as string[],
      ...(value.dataGaps === undefined ? {} : { dataGaps: value.dataGaps as string[] }),
      ...(typeof value.generatedAt === 'string' ? { generatedAt: value.generatedAt } : {})
    }
  }
  return undefined
}

export async function readManualMacroState(): Promise<ManualMacroState | undefined> {
  try {
    const value = await invokeRegisteredMethod(MANUAL_MACRO_IPC_METHODS.getManualMacroState, {})
    if (!isRecord(value) || typeof value.busy !== 'boolean' ||
      !(value.pushableRunId === null || typeof value.pushableRunId === 'string')) return undefined
    let conclusion: ManualMacroConclusion | null | undefined
    if (Object.hasOwn(value, 'conclusion')) {
      conclusion = conclusionOf(value.conclusion)
      if (conclusion === undefined) return undefined
    }
    let latest: ManualMacroConclusion | null | undefined
    if (Object.hasOwn(value, 'latest')) {
      latest = conclusionOf(value.latest)
      if (latest === undefined) return undefined
    }
    return {
      busy: value.busy,
      pushableRunId: value.pushableRunId as string | null,
      ...(conclusion === undefined ? {} : { conclusion }),
      ...(latest === undefined ? {} : { latest })
    }
  } catch {
    return undefined
  }
}

export async function startManualMacroRead(): Promise<ManualMacroStartResult> {
  try {
    const value = await invokeRegisteredMethod(MANUAL_MACRO_IPC_METHODS.startManualMacroRead, {})
    if (isRecord(value) && typeof value.eventGroupId === 'string' && value.queued === true) {
      return { state: 'queued', eventGroupId: value.eventGroupId }
    }
    return { state: 'failed', reason: 'analysis-request-failed' }
  } catch (error) {
    return { state: 'failed', reason: refusalCodeOf(error) }
  }
}

export async function pushManualMacroConclusion(): Promise<ManualMacroPushResult> {
  try {
    const value = await invokeRegisteredMethod(MANUAL_MACRO_IPC_METHODS.pushManualMacroConclusion, {})
    if (!isRecord(value) || typeof value.runId !== 'string' || !isRecord(value.receipt)) {
      return { state: 'failed', reason: 'analysis-request-failed' }
    }
    const receipt = value.receipt
    if (receipt.kind !== 'accepted') return { state: 'failed', reason: typeof receipt.reason === 'string' ? receipt.reason : 'push-rejected' }
    const channels = Array.isArray(receipt.levels) ? receipt.levels.length : 0
    return { state: 'accepted', runId: value.runId, channelCount: channels }
  } catch (error) {
    return { state: 'failed', reason: refusalCodeOf(error) }
  }
}
