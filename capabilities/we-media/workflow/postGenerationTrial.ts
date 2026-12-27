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
import type { PostgenTrial } from './postgenFlow'

export type PostGenerationTrialRequest = PostGenerationRequest & Readonly<{
  trial?: PostgenTrial
  trialSourcePack?: PostSourcePack
}>

export type TrialControlDetail = Readonly<{
  items: readonly Readonly<{ payload?: Readonly<Record<string, unknown>> }>[]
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
  const latest = detail.items.at(-1)
  const payload = recordOf(latest?.payload)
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
      trial: Object.freeze({ controlWorkKey: key }),
      ...(sourcePack === undefined ? {} : { trialSourcePack: sourcePack })
    })
  }
}
