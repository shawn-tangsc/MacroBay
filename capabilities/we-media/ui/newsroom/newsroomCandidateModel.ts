import {
  newsroomKey,
  type NewsroomPoolKind,
  type NewsroomResolveText
} from './newsroomModel'
import type { CandidateBoardRow } from '../../contracts/candidate'

/** 真实候选展示模型（S2 读口接上后共用派生；只服务真实读口）。 */
export type NewsroomLife = 'ok' | 'soon' | 'gone' | 'no'
export type NewsroomChannel = 'hot' | 'x' | 'news'

export function poolNumberText(pool: NewsroomPoolKind, index: number, resolveText: NewsroomResolveText): string {
  const n = String(index + 1).padStart(2, '0')
  return resolveText(newsroomKey(pool === 'material' ? 'pool.noMaterial' : 'pool.noView'), { n })
}

export function poolStateText(pool: NewsroomPoolKind, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(pool === 'material' ? 'pool.stateMaterial' : 'pool.stateView'))
}

export function poolReadNoText(resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey('pool.stateReadNo'))
}

/** 申猴供给的渠道小标签（只看字段，不读 providerLabel 文本）：前缀优先于 sourceKind，认不出不挂。 */
export function candidateChannelOf(
  row: Pick<CandidateBoardRow, 'providerId' | 'sourceRef' | 'sourceKind'>
): NewsroomChannel | undefined {
  if (row.providerId !== 'zodiac-monkey') return undefined
  const ref = row.sourceRef ?? ''
  if (ref.startsWith('square-hot-topic:')) return 'hot'
  if (ref.startsWith('x-post:')) return 'x'
  if (row.sourceKind === 'news') return 'news'
  return undefined
}

export function lifeText(life: NewsroomLife, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`pool.life.${life}`))
}

export function lifeClassOf(life: NewsroomLife): string {
  if (life === 'ok') return 'l-ok'
  if (life === 'soon') return 'l-soon'
  if (life === 'gone') return 'l-gone'
  return 'l-no'
}

/** 来源文案只此一处：来源未记录 ≠ 来源读不到；卡片与详情共用。 */
export function sourceTextOf(
  row: Readonly<{ sourceState: 'ok' | 'absent' | 'unavailable'; sourceLabel?: string }>,
  resolveText: NewsroomResolveText
): string {
  if (row.sourceState === 'absent') return resolveText(newsroomKey('pool.sourceNone'))
  if (row.sourceState === 'unavailable') return resolveText(newsroomKey('pool.sourceUnavailable'))
  return row.sourceLabel ?? resolveText(newsroomKey('pool.sourceNone'))
}
