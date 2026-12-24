import { useMemo } from 'react'
import { HomeHeaderStatusPortal } from '@platform/home/headerStatusSlot'

import { ANALYSIS_RUN_TARGET_KEYS, type AnalysisRunTargetKey } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { OX_CALENDAR_TASK_KEYS, type OxCalendarTaskKey } from '@capabilities/event-watch/browser'
import { createOxCalendarTaskClient } from '@capabilities/event-watch/ui'
import { AnalysisRequestStatusNote, type AnalysisRequestStatusNoteText } from '@platform/ai/analysis-run/ui/AnalysisRequestStatusNote'
import { AnalysisRunTargetButton, type AnalysisRunTargetText } from '@platform/ai/analysis-run/ui/AnalysisRunTargetButton'
import { useAnalysisRunInFlight } from '@platform/ai/analysis-run/ui/analysisRunInFlight'
import { HallPostGenerationButton } from '@platform/agent-hall/desktop/HallPostGenerationButton'
import { useProductTextKey } from '../shared/i18n/productTextKey'
import { useHomeAnalysisRun } from './useHomeAnalysisRun'

/**
 * 首页页头的两颗动作（§9.12，用户 2026-12-18 真机）：**立即分析** 与 **生成帖子**。
 *
 * 壳只给位置、不给业务 props，这里自己接自己的线：
 * - 「立即分析」就是看板那颗同一个组件（`AnalysisRunTargetButton`）：六项分析档 + 丑牛四项的下拉、
 *   徽记、回执都来自同一份实现，首页不另画一套；
 * - 「生成帖子」是巳蛇那颗（`HallPostGenerationButton`），本文件只负责挂上；
 * - 运行态读**同一个派生**（`useAnalysisRunInFlight`）：首页起的运行看板那颗也禁，反之亦然。
 *
 * 失败 / 拒绝 / 没有桥接由按钮下方那行 `role="status"` 说（首页没有时间轴的列表与横幅，
 * 不在这儿说就只剩「点了没反应」）；按钮本身照常可点，下一次点就是一次新的请求。
 */
const TEXT_PREFIX = 'pages.intelligence.portal.analysisTimeline'

export function HomeHeaderActions(): React.ReactElement {
  const resolve = useProductTextKey()
  const run = useHomeAnalysisRun()
  const inFlight = useAnalysisRunInFlight({ requestState: run.requestState, entries: [], watchRuntime: true })

  const runTargetText = useMemo<AnalysisRunTargetText>(() => ({
    aria: resolve(`${TEXT_PREFIX}.runTarget.aria`),
    // 名单只认契约那张表：首页多写一份，就等于给分析档留了第二个出处。
    options: Object.fromEntries(
      ANALYSIS_RUN_TARGET_KEYS.map((key) => [key, resolve(`${TEXT_PREFIX}.runTarget.options.${key}`)])
    ) as Record<AnalysisRunTargetKey, string>,
    ox: Object.fromEntries(
      OX_CALENDAR_TASK_KEYS.map((key) => [key, resolve(`${TEXT_PREFIX}.runTarget.ox.${key}`)])
    ) as Record<OxCalendarTaskKey, string>,
    oxReceipt: {
      running: resolve(`${TEXT_PREFIX}.runTarget.oxReceipt.running`),
      completed: resolve(`${TEXT_PREFIX}.runTarget.oxReceipt.completed`),
      skipped: resolve(`${TEXT_PREFIX}.runTarget.oxReceipt.skipped`),
      failed: resolve(`${TEXT_PREFIX}.runTarget.oxReceipt.failed`)
    }
  }), [resolve])

  const statusText = useMemo<AnalysisRequestStatusNoteText>(() => ({
    analysisRefreshAlreadyAvailable: resolve(`${TEXT_PREFIX}.analysisRefreshAlreadyAvailable`),
    analysisWeeklyAlreadyRan: resolve(`${TEXT_PREFIX}.analysisWeeklyAlreadyRan`),
    analysisServiceNotReady: resolve(`${TEXT_PREFIX}.analysisServiceNotReady`),
    analysisProviderNotReady: resolve(`${TEXT_PREFIX}.analysisProviderNotReady`),
    analysisInsufficientEvidence: resolve(`${TEXT_PREFIX}.analysisInsufficientEvidence`),
    initialAnalysisUnavailable: resolve(`${TEXT_PREFIX}.initialAnalysisUnavailable`),
    analysisRefreshFailed: resolve(`${TEXT_PREFIX}.analysisRefreshFailed`),
    analysisPublished: resolve(`${TEXT_PREFIX}.analysisPublished`),
    analysisStillRunning: resolve(`${TEXT_PREFIX}.analysisStillRunning`),
    analysisPreparing: resolve(`${TEXT_PREFIX}.analysisPreparing`),
    analysisInternalFailure: resolve(`${TEXT_PREFIX}.analysisInternalFailure`),
    analysisRefreshStale: resolve(`${TEXT_PREFIX}.analysisRefreshStale`),
    attemptFailed: resolve(`${TEXT_PREFIX}.attemptFailed`)
  }), [resolve])

  return <>
    <AnalysisRunTargetButton
      inFlight={inFlight}
      label={resolve(`${TEXT_PREFIX}.refreshAnalysis`)}
      onRun={(target) => void run.start(target)}
      oxRunner={(task) => createOxCalendarTaskClient().run(task as OxCalendarTaskKey)}
      size="small"
      text={runTargetText}
      variant="text"
    />
    <HallPostGenerationButton
      failedText={resolve(`${TEXT_PREFIX}.postGenerationFailed`)}
      startedText={resolve(`${TEXT_PREFIX}.postGenerationStarted`)}
      scoringText={resolve(`${TEXT_PREFIX}.postGenerationScoring`)}
      label={resolve(`${TEXT_PREFIX}.postGeneration`)}
      notWiredText={resolve(`${TEXT_PREFIX}.postGenerationNotWired`)}
      poolEmptyText={resolve(`${TEXT_PREFIX}.postGenerationPoolEmpty`)}
      runningText={resolve(`${TEXT_PREFIX}.postGenerationRunning`)}
      unreadableText={resolve(`${TEXT_PREFIX}.postGenerationUnreadable`)}
      busyText={resolve(`${TEXT_PREFIX}.postGenerationBusy`)}
    />
    {/* 首页没有空态块与错误横幅：这一行是唯一能说清「跑没跑、为什么没跑」的地方，
        交给壳放在页头下沿之外的内容区第一行（产品独立挂载时仍就地渲染）。 */}
    <HomeHeaderStatusPortal>
      <AnalysisRequestStatusNote
        hasEntries={false}
        listStale={false}
        requestState={run.requestState}
        standalone
        text={statusText}
      />
    </HomeHeaderStatusPortal>
  </>
}
