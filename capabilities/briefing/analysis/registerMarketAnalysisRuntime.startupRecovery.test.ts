import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
import { resetEventGroupPolicyForTests } from '@platform/ai/analysis-run/run/eventGroupService'
import {
  registerMarketAnalysisRepositoryExtension,
  resetMarketAnalysisRepositoryExtensionForTests
} from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

import { registerMarketAnalysisRuntime, type MarketAnalysisRuntime } from './registerMarketAnalysisRuntime'

/**
 * 启动对账回归（2026-12-25 04:11 真机）：重启后在跑的分析运行没有在启动时被收，
 * 要等 15 分钟后再被周期 sweep 标成 run-stalled。
 *
 * 判据按「启动后作业运行时收到的调用」：分析启用时启动必须入队一次 recover 启动对账与首轮
 * sweep；关闭时不入队任何启动作业；重复保存设置不重复入队。
 */
const IDENTITY_NAMESPACE = 'test-analysis-startup'
const JOB_IDS = analysisRunJobIds(IDENTITY_NAMESPACE)
const NOW = '2026-12-24T20:14:43.000Z'
const tempDirs: string[] = []

function configureRepositoryExtension(): void {
  registerMarketAnalysisRepositoryExtension({
    signalEvidence: { adapter: {}, parse: () => null, json: () => '{}', mostSevereSkipped: () => undefined } as never,
    rewriteRefusedError: () => new Error('signal-ledger-rewrite-refused'),
    triggerPolicy: {
      moduleIdOfTriggerKey: () => undefined,
      mismatchError: 'analysis-module-id-mismatch',
      analysisRunLineOf: () => 'market'
    }
  })
}

function fakeJobRuntime() {
  const enqueueStartup = vi.fn(async (_definitionId: string) => ({ id: 'job-startup' }))
  const enqueueDefinition = vi.fn(async () => ({ id: 'job-definition' }))
  const enqueueManual = vi.fn(async () => ({ id: 'job-manual' }))
  const jobRuntime = {
    registerHandler: vi.fn(),
    setSchedule: vi.fn(),
    removeSchedule: vi.fn(),
    enqueueStartup,
    enqueueDefinition,
    enqueueManual,
    listRuns: vi.fn(() => [])
  } as unknown as JobRuntime
  return { jobRuntime, enqueueStartup, enqueueDefinition, enqueueManual }
}

function settingsOf(initialEnabled: boolean) {
  let settings = { enabled: initialEnabled, updatedAt: NOW }
  return {
    getSettings: async () => settings,
    updateSettings: async (patch: Readonly<{ enabled?: boolean }>) => {
      settings = { enabled: patch.enabled ?? settings.enabled, updatedAt: NOW }
      return settings
    }
  }
}

function runtimeOf(initialEnabled: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'mb-analysis-startup-'))
  tempDirs.push(dir)
  const job = fakeJobRuntime()
  configureRepositoryExtension()
  const runtime = registerMarketAnalysisRuntime({
    vocabulary: {} as never,
    identity: {
      productId: IDENTITY_NAMESPACE,
      definitionIdPrefix: 'market-analysis:manual-freeze:',
      familyGroupType: 'macro',
      eventGroupIdPrefix: 'mi-eg-',
      refusalIdPrefix: 'mi-rr-',
      freezeJobTitleOf: () => 'Freeze market analysis snapshot'
    },
    signalWiring: {
      productId: IDENTITY_NAMESPACE,
      freezeDefinitionIdPrefix: 'market-analysis:signal-freeze:',
      freezeTitle: 'Freeze signal analysis snapshot',
      eventGroupPolicy: { version: 'testPolicy.v1', mergeWindowMs: 1_200_000, reviewWindowMs: 7_200_000 },
      policy: {
        version: 'marketAnalysisSignalEntry.v1',
        mergeKeyPrefix: 'signal',
        freezeUnavailableReasonCode: 'signal-freeze-unavailable',
        batchOversizedReasonCode: 'signal-batch-oversized',
        queuedReasonCodes: { medium: 'signal-medium-triggered', high: 'signal-high-triggered' },
        queuedRuleReasonCodes: []
      },
      mergeKeyRules: {
        mergeKeyPrefix: 'signal',
        storyAnchor: { moduleId: 'news-sentiment', prefixes: ['story:', 'item:'] },
        releaseAnchorModuleId: 'macro-calendar'
      },
      stateMachineWakeTriggerKeyPrefix: 'signal.market-state.range-break-',
      interpretation: { newsModuleId: 'news-sentiment', newsGroupTypes: ['sentiment'] }
    } as never,
    jobRuntime: job.jobRuntime,
    pipeline: { listItems: () => [], listRevisions: () => [] } as never,
    publicQueryService: {} as never,
    settingsService: settingsOf(initialEnabled) as never,
    dataDir: dir,
    now: () => NOW,
    timeZone: () => 'UTC'
  })
  return { runtime, ...job }
}

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await new Promise<void>(resolve => setImmediate(resolve))
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  resetEventGroupPolicyForTests()
  resetMarketAnalysisRepositoryExtensionForTests()
})

describe('分析运行启动对账', () => {
  it('已启用 + 应用启动：入队 recoverMarketAnalysisRuns 与首轮 sweep 各一次', async () => {
    const { runtime, enqueueStartup } = runtimeOf(true)
    try {
      await flush()
      const ids = enqueueStartup.mock.calls.map(call => call[0])
      expect(ids.filter(id => id === JOB_IDS.recoverRuns)).toHaveLength(1)
      expect(ids.filter(id => id === JOB_IDS.sweepStalledRuns)).toHaveLength(1)
    } finally {
      runtime.dispose()
    }
  })

  it('分析关闭时启动不入队任何恢复/清点作业', async () => {
    const { runtime, enqueueStartup, enqueueDefinition, enqueueManual } = runtimeOf(false)
    try {
      await flush()
      expect(enqueueStartup).not.toHaveBeenCalled()
      expect(enqueueDefinition).not.toHaveBeenCalled()
      expect(enqueueManual).not.toHaveBeenCalled()
    } finally {
      runtime.dispose()
    }
  })

  it('启用状态下重复保存设置不重复入队；从关闭切到开启各入队一次', async () => {
    const { runtime, enqueueStartup } = runtimeOf(true)
    try {
      await flush()
      const afterStartup = enqueueStartup.mock.calls.length
      await runtime.updateSettings({ enabled: true })
      expect(enqueueStartup.mock.calls.length).toBe(afterStartup)
    } finally {
      runtime.dispose()
    }

    const toggled = runtimeOf(false)
    try {
      await flush()
      expect(toggled.enqueueStartup).not.toHaveBeenCalled()
      await toggled.runtime.updateSettings({ enabled: true })
      await flush()
      const ids = toggled.enqueueStartup.mock.calls.map(call => call[0])
      expect(ids.filter(id => id === JOB_IDS.recoverRuns)).toHaveLength(1)
      expect(ids.filter(id => id === JOB_IDS.sweepStalledRuns)).toHaveLength(1)
    } finally {
      toggled.runtime.dispose()
    }
  })
})
