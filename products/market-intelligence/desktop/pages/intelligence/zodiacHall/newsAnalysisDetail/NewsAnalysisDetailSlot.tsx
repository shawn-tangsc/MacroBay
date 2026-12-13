import { useState } from 'react'
import type { ReactElement } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogReader'
import type { NewsAnalysisDetail } from '../../../../../service/intelligence/store/newsAnalysisDetail'
import { NewsAnalysisDetailContent, type NewsAnalysisDetailData, type NewsAnalysisDetailText } from './NewsAnalysisDetailContent'

/**
 * 殿详情里的「申猴 · 新闻分析」插槽（用户 2026-12-12 拍定）。
 *
 * 三条边界：
 * 1. **只做取数与拼装**：`detail.newsAnalysisDetail` 是服务层投影好的对象，这里不判、不猜、不补话；
 * 2. **没有投影就回落默认块**：`newsAnalysisDetail` 缺席、连对象和结论都没有时返回 `null`，
 *    由注册表的默认内容接着画——宁可少画，也不画半页空标题；
 * 3. 折叠态是**这个抽屉自己的本地状态**，不进库、不跨条记忆。
 */

const KEY = 'pages.intelligence.portal.dashboard.workLog.hall'

const textKeys = {
  why: `${KEY}.naWhy`,
  whyReason: `${KEY}.naWhyReason`,
  whyStrength: `${KEY}.naStrengthBasis`,
  whyAudience: `${KEY}.naAudience`,
  what: `${KEY}.naWhat`,
  transmission: `${KEY}.naTransmission`,
  supports: `${KEY}.naSupports`,
  contradicts: `${KEY}.naContradicts`,
  invalidation: `${KEY}.naInvalidation`,
  gaps: `${KEY}.naGaps`,
  metaTitle: `${KEY}.naMetaTitle`,
  metaAsOf: `${KEY}.naAsOf`,
  metaFacts: `${KEY}.naFacts`,
  metaEvidence: `${KEY}.naEvidence`,
  metaMissing: `${KEY}.naMissing`,
  metaModel: `${KEY}.naModel`,
  metaCalls: `${KEY}.naCalls`,
  metaTokens: `${KEY}.naUsage`,
  metaTrigger: `${KEY}.triggerTitle`,
  factsUnit: `${KEY}.naCountUnit`,
  evidenceUnit: `${KEY}.naCountUnit`,
  callsUnit: `${KEY}.naTimesUnit`
} as const

type Resolve = (key: string, params?: Record<string, string | number>) => string

export function newsAnalysisDetailTextOf(resolve: Resolve): NewsAnalysisDetailText {
  return {
    why: resolve(textKeys.why),
    whyReason: resolve(textKeys.whyReason),
    whyStrength: resolve(textKeys.whyStrength),
    whyAudience: resolve(textKeys.whyAudience),
    what: resolve(textKeys.what),
    transmission: resolve(textKeys.transmission),
    supports: resolve(textKeys.supports),
    contradicts: resolve(textKeys.contradicts),
    invalidation: resolve(textKeys.invalidation),
    gaps: resolve(textKeys.gaps),
    metaTitle: resolve(textKeys.metaTitle),
    metaAsOf: resolve(textKeys.metaAsOf),
    metaFacts: resolve(textKeys.metaFacts),
    metaEvidence: resolve(textKeys.metaEvidence),
    metaMissing: resolve(textKeys.metaMissing),
    metaModel: resolve(textKeys.metaModel),
    metaCalls: resolve(textKeys.metaCalls),
    metaTokens: resolve(textKeys.metaTokens),
    metaTrigger: resolve(textKeys.metaTrigger),
    factsUnit: resolve(textKeys.factsUnit),
    evidenceUnit: resolve(textKeys.evidenceUnit),
    callsUnit: resolve(textKeys.callsUnit)
  }
}

/** 标题按设计带「」；投影给的是裸标题，这里只加引号，不改字。 */
function quoted(title: string): string {
  const trimmed = title.trim()
  if (trimmed === '' || trimmed.startsWith('「')) return trimmed
  return `「${trimmed}」`
}

export function newsAnalysisDetailDataOf(detail: WorkLogDetail): NewsAnalysisDetailData | undefined {
  const projected: NewsAnalysisDetail | undefined = detail.newsAnalysisDetail
  // 只吃服务层投影：没有投影、或连结论和对象都没有 → 回落注册表的默认块，不在这里造半页。
  if (projected === undefined) return undefined
  if (projected.verdict === undefined && projected.object === undefined) return undefined
  return {
    ...(projected.verdict === undefined ? {} : { verdict: projected.verdict }),
    ...(projected.object === undefined
      ? {}
      : { object: { ...projected.object, title: quoted(projected.object.title) } }),
    ...(projected.why === undefined ? {} : { why: projected.why }),
    ...(projected.whatText === undefined ? {} : { whatText: projected.whatText }),
    ...(projected.transmission === undefined ? {} : { transmission: projected.transmission }),
    ...(projected.checks === undefined ? {} : { checks: projected.checks }),
    ...(projected.meta === undefined ? {} : { meta: projected.meta })
  }
}

export function NewsAnalysisDetailSlot(props: Readonly<{
  detail: WorkLogDetail
  resolveText: Resolve
}>): ReactElement | null {
  const language = useShellLanguage() === 'en-US' ? 'en' : 'zh'
  const [metaOpen, setMetaOpen] = useState(false)
  const data = newsAnalysisDetailDataOf(props.detail)
  if (data === undefined) return null
  return (
    <NewsAnalysisDetailContent
      data={data}
      language={language}
      metaOpen={metaOpen}
      onToggleMeta={() => setMetaOpen((open) => !open)}
      text={newsAnalysisDetailTextOf(props.resolveText)}
    />
  )
}
