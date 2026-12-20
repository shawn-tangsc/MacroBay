/**
 * 产品装配期的殿端口注册（B1）：名册只注册一次（平台从同一份派生写权限与显示名单）；
 * 读口只在平台还没人注册时登记一次（平台 IPC handler 只转发）。
 */
import { currentAgentHallReadPorts, registerAgentHallReadPorts } from '@platform/agent-hall/contracts/readPorts'
import { currentAgentRoster, registerAgentRoster } from '@platform/agent-hall/contracts/rosterRegistry'
import { currentHallRecordVerdictPort, registerHallRecordVerdictPort } from '@platform/agent-hall/contracts/verdict'
import { currentAgentHallCopyPort, registerAgentHallCopyPort } from '@platform/agent-hall/contracts/copy'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { registerCapabilitySurfacesPort } from '@platform/agent-hall/contracts/capabilitySurfaces'
import { currentHallSurfacesPort } from '@platform/agent-hall/contracts/surfaces'
import { ensureProductActorDirectory } from './actorDirectory'

import { currentPostRunSourceReader } from '@capabilities/we-media'
import { currentWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { registerWorkLogRunContentProviders, type WorkLogRunContentInput } from '@platform/agent-hall/contracts/workLogRunContent'
import { analysisFailureSentenceOf } from '@platform/ai/analysis-run/run/runFailureDisplay'
import { dragonWorkLogContentOfRun } from '@capabilities/macro-research'
import { capitalWorkLogContentOfRun } from '@capabilities/funds-ledger'
import { analysisWorkLogContentOfRun } from '@capabilities/derivatives'
import { fearGreedWorkLogContentOfRun } from '@capabilities/sentiment'
import { newsWorkLogContentOfRun, type NewsWorkLogJudgement } from '@capabilities/intelligence'
import { marketStateWorkLogContentOfRun } from '@capabilities/market-watch'
import { isSessionOpenTrigger, sessionOpenRowContent } from '@capabilities/market-open'
import type { WorkLogStore } from '../store/workLogStore'
import { resolveProductOrSentimentTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { createHallRecordVerdictPort } from './hallVerdict'

type NewsJudgementLookup = (itemId: string) => NewsWorkLogJudgement | undefined

function registerProductWorkLogRunContent(): void {
  registerWorkLogRunContentProviders([
    (input) => dragonWorkLogContentOfRun(input.database, input.runId),
    (input) => capitalWorkLogContentOfRun(input.database, input.runId),
    (input) => analysisWorkLogContentOfRun(input.database, input.runId),
    (input) => {
      const content = marketStateWorkLogContentOfRun(input.database, input.runId)
      if (content.kind !== 'content') return undefined
      return {
        ...(Object.keys(content.titleParams).length === 0 ? {} : { titleParams: content.titleParams }),
        ...(Object.keys(content.payload).length === 0 ? {} : { payload: content.payload })
      }
    },
    (input) => input.status === 'succeeded' && isSessionOpenTrigger(input.triggerKey)
      ? sessionOpenRowContent(input.database, { runId: input.runId, triggerKey: input.triggerKey, queuedAt: input.queuedAt })
      : undefined,
    (input) => fearGreedWorkLogContentOfRun(input.database, input.runId),
    (input) => newsWorkLogContentOfRun(
      input.database,
      input.runId,
      input.newsJudgementOf as NewsJudgementLookup | undefined
    ),
    (input) => {
      if (input.status !== 'failed' && input.status !== 'abandoned' && input.status !== 'skipped') return undefined
      const row = input.database
        .prepare('select failure_code, failure_detail_code from mi_analysis_runs where id=?')
        .get(input.runId) as { failure_code?: unknown; failure_detail_code?: unknown } | undefined
      const sentence = analysisFailureSentenceOf(
        typeof row?.failure_code === 'string' ? row.failure_code : undefined,
        typeof row?.failure_detail_code === 'string' ? row.failure_detail_code : undefined
      )
      return sentence === undefined ? undefined : { payload: { detail: sentence } }
    }
  ])
}

export function ensureProductAgentHallPorts(
  store: Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary' | 'completeness'>
): void {
  ensureProductActorDirectory()
  registerProductWorkLogRunContent()
  // C7-1：能力注册表的 surfaces 声明装配成殿的入口端口（缺 component/title 的由适配器跳过）。
  if (currentHallSurfacesPort() === undefined) registerCapabilitySurfacesPort()
  // 显示与写校验共用能力注册表构建的同一份名册；产品旧表已由 C8 删除。
  if (currentAgentRoster() === undefined) registerAgentRoster(capabilityRegistryAgentRoster)
  if (currentAgentHallCopyPort() === undefined) {
    registerAgentHallCopyPort({
      resolve: (language, key, params) => {
        const text = resolveProductOrSentimentTextKey(language, key, params)
        return text === '' || text === key ? null : text
      }
    })
  }
  if (currentHallRecordVerdictPort() === undefined) {
    registerHallRecordVerdictPort(
      createHallRecordVerdictPort({
        readPostSource: () => currentPostRunSourceReader(),
        latestItemOf: (workKey) => {
          try {
            const latest = store.detail(workKey).items.at(-1)
            return latest === undefined ? undefined : { status: latest.status, ...(latest.payload === undefined ? {} : { payload: latest.payload }) }
          } catch {
            return undefined
          }
        }
      })
    )
  }
  if (currentAgentHallReadPorts() !== undefined) return
  registerAgentHallReadPorts({
    // 产品的存储口还带着旧窄类型（ZodiacActorKey）；平台读口收的是名册开放的 string[]，形状相同。
    list: (input) => store.list(input as never),
    detail: (workKey) => store.detail(workKey),
    statusSummary: (input) => store.statusSummary(input),
    completeness: (input) => store.completeness(input),
    activity: () => currentWorkLogActivity()?.snapshot()
  })
}
