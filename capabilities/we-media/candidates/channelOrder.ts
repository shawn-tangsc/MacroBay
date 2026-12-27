import { randomUUID } from 'node:crypto'

import { postGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { currentPostCandidatePickRequest } from '@platform/ai/agent/capabilities/postGeneration'

import { startCandidateOrder } from './candidateOrderStart'
import { currentCandidateToolPort } from './candidateToolPorts'
import { releaseOrderStartLock, tryAcquireOrderStartLock } from './orderStartLock'
import type { PickedCandidateSource } from '../store/candidatePick'
import { writeTriggerOf } from './writeTrigger'
import { trialControlRequestOf } from '../workflow/postGenerationTrial'

export type ChannelOrderInput = Readonly<{
  materialTitle?: unknown
  materialBody?: unknown
  materialUrl?: unknown
  materialItemId?: unknown
  materialSourceLabel?: unknown
  materialSourceKind?: unknown
  /** 推送引用素材的发布时间（毫秒）。 */
  materialPublishedAt?: unknown
  viewpointTitle?: unknown
  viewpointBody?: unknown
  viewpointUrl?: unknown
  readerMessage?: unknown
  submittedBy?: unknown
  submittedByLabel?: unknown
  /** §9.60.4 A/B 试跑专用（临时、非 UI）：对照记录单号；正常起单不传。 */
  trialControlWorkKey?: unknown
}>

export type ChannelOrderCode =
  | 'started'
  | 'needs-material'
  | 'refused'
  | 'scoring'
  | 'empty'
  | 'unreadable'
  | 'busy'
  | 'failed'
  | 'not-wired'

export type ChannelOrderResult = Readonly<{
  ok: boolean
  code: ChannelOrderCode
  detail?: string
}>

function trimText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function rawText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function result(code: ChannelOrderCode, detail?: string): ChannelOrderResult {
  return Object.freeze({ ok: code === 'started', code, ...(detail === undefined ? {} : { detail }) })
}

/**
 * §9.14 频道（祖师爷）两类入口：
 * A 带素材/观点（或引用素材）→ 池命中走候选 CAS + 共享起单；未命中原始素材直起单（不建候选/不入池/不过 gate）；
 * B 无任何素材/观点 → 调按钮同一个 pick 请求函数（共享单飞锁/按分选材）。
 * §2.39.2/PRD v62：off-board 只用于自动选材——B 走按钮同款（判 off-board）；A 命中池内候选按用户点名（右键同款）不判 off-board。
 */
export async function runChannelOrder(raw: ChannelOrderInput = {}): Promise<ChannelOrderResult> {
  const trialControlWorkKey = trimText(raw.trialControlWorkKey)
  if (trialControlWorkKey !== '') return await runTrialChannelOrder(trialControlWorkKey)
  const materialTitle = trimText(raw.materialTitle)
  const materialBody = rawText(raw.materialBody)
  const materialUrl = trimText(raw.materialUrl)
  const itemId = trimText(raw.materialItemId)
  const sourceLabel = trimText(raw.materialSourceLabel)
  const sourceKindRaw = trimText(raw.materialSourceKind)
  const publishedAt = typeof raw.materialPublishedAt === 'number' && Number.isFinite(raw.materialPublishedAt)
    ? raw.materialPublishedAt
    : undefined
  const viewpointTitle = trimText(raw.viewpointTitle)
  const viewpointBody = rawText(raw.viewpointBody)
  const viewpointUrl = trimText(raw.viewpointUrl)
  const readerMessage = rawText(raw.readerMessage)
  const hasMaterialFields = materialTitle !== '' || materialBody.trim() !== '' || materialUrl !== ''
  const hasViewpointFields = viewpointTitle !== '' || viewpointBody.trim() !== '' || viewpointUrl !== ''
  const materialHasContent = materialBody.trim() !== '' || materialUrl !== ''
  const viewpointHasContent = viewpointBody.trim() !== '' || viewpointUrl !== ''

  if (!hasMaterialFields && !hasViewpointFields) {
    // B 无素材无观点：与按钮共享同一 pick 请求，热点掉榜/不在榜由该请求判 off-board 跳过。
    const pick = currentPostCandidatePickRequest()
    if (pick === undefined) return result('not-wired', 'pick-request-not-wired')
    let picked: Awaited<ReturnType<typeof pick>>
    try {
      picked = await pick(readerMessage === '' ? undefined : { readerMessage })
    } catch (error) {
      return result('failed', error instanceof Error ? error.message : String(error))
    }
    if (picked.code === 'handed') return result('started')
    if (picked.code === 'scoring' || picked.code === 'empty' || picked.code === 'unreadable'
      || picked.code === 'busy' || picked.code === 'failed' || picked.code === 'not-wired') {
      return result(picked.code, picked.detail)
    }
    return result('failed', picked.detail)
  }
  if (hasMaterialFields && !materialHasContent) return result('needs-material')
  if (hasViewpointFields && !viewpointHasContent) return result('needs-material')

  const port = currentCandidateToolPort()
  if (port === undefined) return result('not-wired', 'candidates-not-wired')
  const runner = postGenerationRunner()
  if (runner === undefined) return result('not-wired', 'runner-not-wired')
  if (!tryAcquireOrderStartLock()) return result('busy')
  try {
    const candidates: PickedCandidateSource[] = []
    let rollback: () => void = () => undefined
    let originRef: string | undefined
    let matchedId: string | undefined

    if (materialHasContent) {
      const matched = port.findChannelPoolCandidate({
        ...(itemId === '' ? {} : { itemId }),
        ...(materialUrl === '' ? {} : { url: materialUrl })
      })
      if (matched !== undefined) {
        let detail
        try {
          detail = port.candidateDetail(matched)
        } catch {
          return result('busy')
        }
        if (detail === null) return result('busy')
        // §2.39.2/PRD v62：A 命中池内候选属用户点名（右键同款），不传 onBoard、不判 off-board。
        const trigger = writeTriggerOf(detail, { nowMs: Date.now() })
        if (trigger.action !== 'start') {
          if (trigger.reason === 'expired') return result('refused')
          if (trigger.action === 'defer') return result('failed', `write-trigger:${trigger.reason}`)
          return result('empty')
        }
        const picked = port.pickCandidateDirect({ candidateId: matched, reason: 'channel-direct' })
        if (!picked.ok) return result('busy')
        candidates.push(picked.candidate)
        matchedId = matched
      } else {
        const fallbackTitle = materialBody.trim().split('\n')[0]?.trim() || '读者提供的素材'
        const kind: NonNullable<PickedCandidateSource['sourceKind']> =
          itemId !== '' || sourceKindRaw === 'news'
            ? 'news'
            : materialBody.trim() === '' && materialUrl !== '' ? 'external' : 'unknown'
        candidates.push(Object.freeze({
          id: `channel:${randomUUID()}`,
          role: 'primary',
          pool: 'material',
          title: materialTitle === '' ? fallbackTitle : materialTitle,
          text: materialBody,
          ...(materialUrl === '' ? {} : { url: materialUrl }),
          sourceKind: kind,
          ...(itemId === '' ? {} : { sourceRef: itemId }),
          ...(publishedAt === undefined ? {} : { sourcePublishedAt: publishedAt })
        }))
        originRef = itemId !== '' ? itemId : materialUrl !== '' ? materialUrl : undefined
      }
    }

    if (viewpointHasContent) {
      const hasPrimary = candidates.some((candidate) => candidate.role === 'primary')
      const viewTitle = viewpointTitle === '' ? '读者提供的观点' : viewpointTitle
      candidates.push(Object.freeze({
        id: `channel:${randomUUID()}`,
        role: hasPrimary ? 'view' : 'primary',
        pool: 'view',
        title: viewTitle,
        text: viewpointBody,
        ...(viewpointUrl === '' ? {} : { url: viewpointUrl }),
        sourceKind: 'external'
      }))
      if (!hasPrimary && viewpointUrl !== '') originRef = viewpointUrl
    }
    const primary = candidates.find((candidate) => candidate.role === 'primary')
    if (primary === undefined) return result('needs-material')
    if (matchedId !== undefined) {
      const rollbackId = matchedId
      rollback = () => { port.rollbackPick({ candidateIds: [rollbackId] }) }
    }
    const started = await startCandidateOrder({
      trigger: 'channel',
      port,
      candidates,
      rollback,
      runner,
      ...(readerMessage === '' ? {} : { readerMessage }),
      ...(originRef === undefined ? {} : { originRef }),
      ...(primary.id.startsWith('channel:') ? { origin: 'channel' as const } : {})
    })
    if (started.ok) return result('started')
    if (started.reason === 'refused') return result('refused', started.detail)
    if (started.detail === 'runner-not-wired') return result('not-wired', started.detail)
    return result('failed', started.detail)
  } finally {
    releaseOrderStartLock()
  }
}

/**
 * §9.60.4 A/B 试跑：只读对照记录重建三棒请求；绕过候选池 CAS、不改候选、不写发帖库，
 * 直接启动三棒单（不建候选/不标 picked/不落 in-progress post）。
 */
async function runTrialChannelOrder(trialControlWorkKey: string): Promise<ChannelOrderResult> {
  const runner = postGenerationRunner()
  if (runner === undefined) return result('not-wired', 'runner-not-wired')
  const rebuilt = trialControlRequestOf(trialControlWorkKey)
  if (!rebuilt.ok) return result('failed', rebuilt.detail)
  if (!tryAcquireOrderStartLock()) return result('busy')
  let resolveStart: ((workKey: string) => void) | undefined
  let rejectStart: ((error: unknown) => void) | undefined
  const startSignal = new Promise<string>((resolve, reject) => {
    resolveStart = resolve
    rejectStart = reject
  })
  let workKey: string | undefined
  let running: Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>
  try {
    running = runner({
      ...rebuilt.request,
      onStart: (key: string) => {
        workKey = key
        resolveStart?.(key)
      }
    })
  } catch (error) {
    releaseOrderStartLock()
    return result('failed', error instanceof Error ? error.message : String(error))
  }
  running.then((outcome) => {
    if (workKey !== undefined) return
    if (outcome.ok && outcome.seconds === 0 && outcome.detail.trim() !== '') {
      rejectStart?.(new Error(`refused:${outcome.detail.trim()}`))
      return
    }
    rejectStart?.(new Error(outcome.detail.trim() !== '' ? outcome.detail : 'runner-finished-before-start'))
  }, (error: unknown) => {
    if (workKey !== undefined) return
    rejectStart?.(error)
  })
  try {
    await startSignal
    return result('started')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.startsWith('refused:')) return result('refused', message.slice('refused:'.length))
    return result('failed', message)
  } finally {
    releaseOrderStartLock()
  }
}

export async function handleChannelOrder(raw: unknown): Promise<unknown> {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as ChannelOrderInput : {}
  return runChannelOrder(input)
}
