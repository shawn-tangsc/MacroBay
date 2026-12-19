import type { ReactElement } from 'react'

import { formatShellCompactInstant } from '@platform/ui/time/shellTimeFormat'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import { registerHallDetailContent, resolveHallDetailDefault, type HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'
import { resolveSentimentText, type SentimentTextLanguage } from '../../../i18n'
import { FearGreedDetailBody } from './FearGreedDetailBody'
import { fearGreedDetailOf, type FearGreedDetailAnalysis, type FearGreedDetailFact, type FearGreedDetailView } from './fearGreedDetailModel'

/**
 * 把寅虎的内容区注册到殿的详情抽屉（用户 2026-12-12：注册到骨架抽屉，样式一模一样）。
 *
 * 壳（头像+色环、标题、状态药丸、✕）由 `TaskDetailDrawer` 画；这里**只交内容区**，
 * 一个标题、一个药丸、一个关闭键都不自己画。
 *
 * 数据从 `WorkLogDetail.analysis` 取（殿开发落的那一块）：没有它时不解出视图，内容区留空。
 * 这一层只做「detail → 模型」的适配与运行时形状检查，样式与文案在组件和文案表里。
 */
type DetailWithAnalysis = HallDetailView & Readonly<{ analysis?: unknown }>

function isFact(value: unknown): value is FearGreedDetailFact {
  if (value === null || typeof value !== 'object') return false
  const fact = value as Record<string, unknown>
  const valueOk = typeof fact.value === 'number' || typeof fact.value === 'string' || fact.value === null
  return typeof fact.metric === 'string' && valueOk && (fact.observedAt === undefined || typeof fact.observedAt === 'string')
}

/** 运行时收窄：字段类型不对的部分整块丢掉，不猜、不补默认值。 */
export function analysisOfDetail(detail: HallDetailView): FearGreedDetailAnalysis | undefined {
  const raw = (detail as DetailWithAnalysis).analysis
  if (raw === null || typeof raw !== 'object') return undefined
  const candidate = raw as Record<string, unknown>
  const facts = Array.isArray(candidate.facts) ? candidate.facts.filter(isFact) : []
  if (facts.length === 0) return undefined
  const narrative = typeof candidate.narrative === 'object' && candidate.narrative !== null
    ? (candidate.narrative as Record<string, unknown>)
    : undefined
  const scenarios = Array.isArray(candidate.scenarios)
    ? candidate.scenarios.flatMap((scenario) => {
        if (scenario === null || typeof scenario !== 'object') return []
        const invalidation = (scenario as Record<string, unknown>).invalidation
        return typeof invalidation === 'string' ? [{ invalidation }] : []
      })
    : undefined
  return {
    facts,
    ...(narrative === undefined ? {} : {
      narrative: {
        ...(typeof narrative.expectation === 'string' ? { expectation: narrative.expectation } : {}),
        ...(typeof narrative.direction === 'string' ? { direction: narrative.direction } : {}),
        ...(typeof narrative.confidence === 'string' ? { confidence: narrative.confidence } : {})
      }
    }),
    ...(scenarios === undefined ? {} : { scenarios })
  }
}

function FearGreedDetailContent(props: Readonly<{ view: FearGreedDetailView }>): ReactElement {
  const language = useShellLanguage() as SentimentTextLanguage
  const timeZone = useShellTimeZone()
  const resolveText = (key: string, params?: Record<string, string | number>) => resolveSentimentText(language, key, params)
  return (
    <FearGreedDetailBody
      view={props.view}
      resolveText={resolveText}
      formatInstant={(iso) => formatShellCompactInstant(iso, { timeZone })}
    />
  )
}

/** 注册一次即可（殿的默认实现先登记 12 类，这是覆盖 tiger 的那一次）。 */
export function registerFearGreedDetail(): void {
  registerHallDetailContent('zodiac-tiger', (detail, resolveText) => {
    // 没有这一块（老记录 / 数据接缝读不到）就返回 null：内容区留空，不画假数据。
    const view = fearGreedDetailOf(analysisOfDetail(detail))
    // 没有 `analysis` 时退回壳的通用默认块（数据缺席不能把原来的默认字段块顶成空槽）。
    if (view === undefined) return resolveHallDetailDefault('zodiac-tiger')?.(detail, resolveText) ?? null
    return <FearGreedDetailContent view={view} />
  })
}
