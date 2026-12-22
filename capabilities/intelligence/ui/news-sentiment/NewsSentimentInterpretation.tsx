import { useEffect, useState } from 'react'

import type { NewsInterpretationReadView } from '../../contracts/newsSentimentUiContracts'
import { useNewsSentimentUi } from './runtime'

/**
 * 右栏那一节「AI 解读」（R37）：状态由只读接口驱动，不靠内存。
 *
 * 正文按 `summaryId` 去 `marketAnalysis.getSummary` 取——`summaryId` 由只读接口在 `available` 时提供
 * （必填、按 state 收窄）；不要在界面侧另找 summary 或反查时间线。
 *
 * 小节的实现与文案归产品（`aiInterpretationSlot`），这里只按状态把数据喂给它；
 * 槽位缺省整节不画。
 */
export function NewsSentimentInterpretation(props: Readonly<{
  view?: NewsInterpretationReadView
  submitting: boolean
  failure?: Readonly<{ itemId: string; sentenceKey: string; retry: boolean }>
  /** 读失败/正文读失败的重试：只重读，不排新分析。 */
  onRetryRead: () => void
  /** 写失败（`failed` 且动作是 retry）的重试：真的重发一次。 */
  onRetrySubmit: () => void
  /** 「读取结果」：催一次读，不排新分析。 */
  onReadResult: () => void
}>): React.ReactElement | null {
  const runtime = useNewsSentimentUi()
  const { text, interpretationCopy, interpretationClient } = runtime
  const Slot = runtime.aiInterpretationSlot
  const { view } = props
  const summaryId = view?.state === 'available' ? view.summaryId : undefined
  const [paragraphs, setParagraphs] = useState<readonly string[]>()
  const [summaryFailed, setSummaryFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (summaryId === undefined || Slot === undefined) { setParagraphs(undefined); setSummaryFailed(false); return }
    let active = true
    setSummaryFailed(false)
    void interpretationClient.readSummary(summaryId).then((next) => {
      if (!active) return
      if (next === undefined) setSummaryFailed(true)
      else setParagraphs(next)
    })
    return () => { active = false }
  }, [summaryId, attempt, Slot, interpretationClient])

  if (Slot === undefined) return null
  const readFailed = text('mi.aiInterpretation.readFailed')
  const runFailed = text('mi.aiInterpretation.runFailed')
  if (props.failure !== undefined) {
    return <Slot
      failure={{ sentence: text(props.failure.sentenceKey) || readFailed, canRetry: props.failure.retry }}
      {...(props.failure.retry ? { onRetry: props.onRetrySubmit } : {})}
      state="failed" />
  }
  if (props.submitting) return <Slot onReadResult={props.onReadResult} state="pending" />
  if (view === undefined) return null
  if (view.state === 'none') {
    // 跑过但没结果（`lastRun`）：必须给结论，不能退回「从没点过」。
    if (view.lastRun === undefined) return null
    const status = view.lastRun.status
    const mapped = interpretationCopy({
      ...(view.lastRun.failureCode === null ? {} : { failureCode: view.lastRun.failureCode }),
      status
    })
    const reason = text(mapped.sentenceKey)
    // 合法低分（skipped）与过时效（stale）不是失败：显示状态词 + 原因句，不给无效重试。
    if (status === 'skipped' || status === 'stale') {
      // stale 有两种：事件过了时效（analysis-event-stale）与平台重启后过期（restart-expired 等）。
      const statusKey = status === 'skipped'
        ? 'pages.intelligence.portal.dashboard.newsInterpretationResult.status.skipped'
        : view.lastRun.failureCode === 'analysis-event-stale'
          ? 'pages.intelligence.portal.dashboard.newsInterpretationResult.status.stale'
          : 'pages.intelligence.portal.dashboard.newsInterpretationResult.status.expired'
      const statusWord = text(statusKey)
      return <Slot status={statusWord} sentence={reason} state="notice" />
    }
    // 真失败（failed / invalid-output / 被中断等）才保留重试。
    const sentence = mapped.sentenceKey === interpretationCopy({}).sentenceKey
      ? runFailed
      : reason
    return <Slot
      failure={{ sentence: sentence || runFailed, canRetry: true }}
      onRetry={props.onRetrySubmit}
      state="failed" />
  }
  if (view.state === 'in-flight') return <Slot onReadResult={props.onReadResult} state="pending" />
  if (view.state === 'unreadable') {
    return <Slot failure={{ sentence: readFailed, canRetry: true }} onRetry={props.onRetryRead} state="failed" />
  }
  if (view.generatedAt === undefined || view.evidenceScope === undefined || summaryId === undefined) {
    return <Slot failure={{ sentence: readFailed, canRetry: true }} onRetry={props.onRetryRead} state="failed" />
  }
  if (summaryFailed) {
    return <Slot
      failure={{ sentence: readFailed, canRetry: true }}
      onRetry={() => { setSummaryFailed(false); setAttempt((value) => value + 1) }}
      state="failed" />
  }
  if (paragraphs === undefined) return <Slot onReadResult={props.onReadResult} state="pending" />
  return <Slot
    audit={{
      asOf: view.evidenceScope.asOf,
      dataCutoff: view.evidenceScope.dataCutoff,
      domains: view.evidenceScope.domains,
      factCount: view.evidenceScope.factCount,
      ...(view.runId === undefined ? {} : { runId: view.runId }),
      ...(view.snapshotHash === undefined ? {} : { snapshotHash: view.snapshotHash })
    }}
    meta={{ evidenceRefCount: view.evidenceScope.evidenceRefCount, generatedAt: view.generatedAt }}
    paragraphs={paragraphs}
    state="ready" />
}
