/**
 * §9.60.4 A/B 试跑入口（临时、非 UI、不写技能/用户说明）：
 *
 * - `generate_post` 传 `trialControlWorkKey` 时，we-media 的 channel order **只读**控制记录，
 *   重建同 `material` / `seedCandidates` / `reader` / `originPool` / `sourcePack` 的请求；
 * - 设置 `flowVersion='three-step'`、`trial={controlWorkKey}`，并带 `trialSourcePack`（初判冻结包）；
 * - 绕过候选池 CAS / 不改候选 / 不写发帖库，直接启动三棒单。
 */
import type { PostGenerationRequest, PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'

import { sourcePackOfPayload, type PostSourcePack } from '../contracts/postSourcePack'
import { frozenInitialConclusionOf, type PostgenFrozenInitialConclusion, type PostgenTrial } from './postgenFlow'

export type PostGenerationTrialRequest = PostGenerationRequest & Readonly<{
  trial?: PostgenTrial
  trialSourcePack?: PostSourcePack
}>

export type TrialControlDetail = Readonly<{
  items: readonly Readonly<{
    status?: string
    revision?: number
    seq?: number
    payload?: Readonly<Record<string, unknown>>
  }>[]
}>

export type PostgenTrialControlReader = (workKey: string) => TrialControlDetail

let controlReader: PostgenTrialControlReader | undefined

/** 装配根注册（生产读工作记录 detail；未接线时试跑入口如实回读不到）。 */
export function setPostgenTrialControlReader(next: PostgenTrialControlReader | undefined): void {
  controlReader = next
}

export function currentPostgenTrialControlReader(): PostgenTrialControlReader | undefined {
  return controlReader
}

export type TrialControlRequestResult =
  | Readonly<{ ok: true; request: PostGenerationTrialRequest }>
  | Readonly<{ ok: false; detail: string }>

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

function seedsOf(raw: unknown): readonly PostGenerationSeedCandidate[] {
  if (!Array.isArray(raw)) return []
  const out: PostGenerationSeedCandidate[] = []
  for (const entry of raw) {
    const record = recordOf(entry)
    if (record === undefined) continue
    if (typeof record.candidateId !== 'string' || typeof record.text !== 'string') continue
    if (record.pool !== 'material' && record.pool !== 'view') continue
    if (record.role !== 'primary' && record.role !== 'supplementary' && record.role !== 'view') continue
    out.push(Object.freeze({ ...record }) as unknown as PostGenerationSeedCandidate)
  }
  return out
}

function sourceOf(raw: unknown): PostGenerationRequest['source'] | undefined {
  return raw === 'news' || raw === 'quoted' || raw === 'external' ? raw : undefined
}

function controlItemOf(items: TrialControlDetail['items']) {
  const succeeded = items.filter((item) => item.status === 'succeeded')
  if (succeeded.length > 0) return succeeded.at(-1)
  return items.filter((item) => item.status === undefined).at(-1)
}

function verdictKindOf(raw: string): 'ok' | 'refused' | 'unknown' {
  const value = raw.trim()
  if (value === '') return 'unknown'
  if (/^(不能|不出|不写|不继续|不值得|拒)/u.test(value)) return 'refused'
  if (/^(能|可以|能出|能写|值得写|值得)/u.test(value)) return 'ok'
  return 'unknown'
}

function frozenInitialOfControl(
  item: Readonly<{ status?: string; revision?: number; seq?: number; payload?: Readonly<Record<string, unknown>> }>
): Readonly<{ ok: true; value: PostgenFrozenInitialConclusion }> | Readonly<{ ok: false; detail: string }> {
  const payload = recordOf(item.payload)
  const steps = Array.isArray(payload?.steps) ? payload.steps : []
  const initial = steps.map((entry) => recordOf(entry)).find((step) => step?.name === '初判')
  if (initial === undefined) return { ok: false, detail: '试跑对照记录最新 succeeded 版没有初判步，不能代造冻结初判' }
  const rawText = typeof initial.data === 'string' ? initial.data.trim() : ''
  if (rawText === '') return { ok: false, detail: '试跑对照记录的旧初判原文为空，不能代造冻结初判' }
  const fields = recordOf(initial.fields)
  const fieldsVerdict = typeof fields?.verdict === 'string' ? fields.verdict.trim() : ''
  const verdictKind = fieldsVerdict !== ''
    ? verdictKindOf(fieldsVerdict)
    : verdictKindOf(rawText.replace(/^【初判】\s*/u, ''))
  if (verdictKind !== 'ok') {
    return { ok: false, detail: '试跑对照记录的旧初判不是正向结论（能写/可写），不能代造冻结初判' }
  }
  const planRaw = recordOf(payload?.plan)
  const form = typeof planRaw?.form === 'string' ? planRaw.form.trim() : ''
  if (planRaw === undefined || form === '') {
    return { ok: false, detail: '试跑对照记录的旧初判 plan 不可读，不能代造冻结初判' }
  }
  const frozen = frozenInitialConclusionOf({
    text: rawText,
    at: typeof initial.at === 'string' ? initial.at : null,
    revision: item.revision,
    seq: item.seq,
    verdict: fieldsVerdict !== '' ? fieldsVerdict : null,
    reason: typeof fields?.reason === 'string' ? fields.reason : null,
    plan: {
      form,
      writer: typeof planRaw.writer === 'string' ? planRaw.writer : null,
      defaulted: typeof planRaw.defaulted === 'boolean' ? planRaw.defaulted : null
    }
  })
  if (frozen === undefined) return { ok: false, detail: '试跑对照记录的旧初判/plan 形状不可读，不能代造冻结初判' }
  return { ok: true, value: frozen }
}

/**
 * 读对照记录 → 重建试跑请求（同 material/seedCandidates/reader/originPool/sourcePack）。
 * 任何字段读不到都不编：material 缺了直接回失败原因；其余缺省字段不写。
 */
export function trialControlRequestOf(
  controlWorkKey: string,
  reader: PostgenTrialControlReader | undefined = controlReader
): TrialControlRequestResult {
  const key = controlWorkKey.trim()
  if (key === '') return { ok: false, detail: '试跑对照单号为空' }
  if (reader === undefined) return { ok: false, detail: '试跑对照记录读取未接线' }
  let detail: TrialControlDetail
  try {
    detail = reader(key)
  } catch (error) {
    return { ok: false, detail: `读不到试跑对照记录：${error instanceof Error ? error.message : String(error)}` }
  }
  const latest = controlItemOf(detail.items)
  if (latest === undefined) return { ok: false, detail: '试跑对照记录没有 succeeded 版本' }
  const payload = recordOf(latest.payload)
  if (payload === undefined) return { ok: false, detail: '试跑对照记录不存在或没有 payload' }
  const news = recordOf(payload.news)
  if (news === undefined) return { ok: false, detail: '试跑对照记录里没有 material（payload.news）' }
  const title = textOf(news.title)
  const body = textOf(news.body)
  if (title === '' && body.trim() === '') return { ok: false, detail: '试跑对照记录里的素材为空（无标题无正文）' }
  const url = textOf(news.url)
  const itemId = textOf(news.itemId)
  const publishedAt = textOf(news.publishedAt)
  const materialNote = textOf(news.note)
  const source = sourceOf(news.source)
  const seedCandidates = seedsOf(payload.seedCandidates)
  const primary = seedCandidates.find((seed) => seed.role === 'primary')
  const hasGateConclusion = primary?.gateConclusion !== undefined
  const frozenResult = hasGateConclusion ? undefined : frozenInitialOfControl(latest)
  if (frozenResult !== undefined && !frozenResult.ok) return { ok: false, detail: frozenResult.detail }
  const frozen = frozenResult?.ok === true ? frozenResult.value : undefined
  const originPool: 'material' | 'view' = primary?.pool === 'view' ? 'view' : 'material'
  const readerMessage = textOf(recordOf(payload.reader)?.message)
  const sourcePack = sourcePackOfPayload(payload)
  return {
    ok: true,
    request: Object.freeze({
      title,
      body,
      ...(url === '' ? {} : { url }),
      ...(itemId === '' ? {} : { itemId }),
      ...(publishedAt === '' ? {} : { publishedAt }),
      ...(materialNote === '' ? {} : { materialNote }),
      ...(source === undefined ? {} : { source }),
      ...(seedCandidates.length === 0 ? {} : { seedCandidates }),
      ...(readerMessage === '' ? {} : { readerMessage }),
      originPool,
      flowVersion: 'three-step' as const,
      trial: Object.freeze({
        controlWorkKey: key,
        ...(frozen === undefined ? {} : { frozenInitialConclusion: frozen })
      }),
      ...(sourcePack === undefined ? {} : { trialSourcePack: sourcePack })
    })
  }
}
