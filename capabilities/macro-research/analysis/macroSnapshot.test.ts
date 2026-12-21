import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'

import {
  MACRO_SNAPSHOT_GOLDEN_AS_OF,
  macroSnapshotGoldenRuntime
} from './__fixtures__/macroSnapshotRuntimeFixture'
import {
  buildMacroResearchSnapshot,
  configureMacroResearchRuntime,
  macroResearchRuntimeConfigured,
  type MacroResearchRuntimePorts
} from './macroSnapshot'
import { macroResearchPlatformPortsOf } from './__fixtures__/macroResearchPlatformPorts'

/**
 * macro-research `buildSnapshot`（§4.1.14 裁定 C）。
 *
 * golden 快照由产品同一输入下的 `prepareMarketAnalysisSnapshot` + `createEvidenceSnapshotService.freeze`
 * 生成（2026-12-20 对拍一致；`change` 归平台冻结算，不在本方法返回形状里）；本用例把那份快照
 * 逐字段钉住：五域事实、缺口、证据引用排序、来源健康与哈希。
 */
const AS_OF = MACRO_SNAPSHOT_GOLDEN_AS_OF

function runtime(): MacroResearchRuntimePorts {
  return macroSnapshotGoldenRuntime()
}

const runContext = (): Parameters<typeof buildMacroResearchSnapshot>[0] => ({
  run: {
    id: 'mi-ar-1', analysisKind: 'market', moduleId: 'ust-rates', triggerKey: 'schedule.macro.daily',
    eventGroupId: 'mi-eg-1', queuedAt: AS_OF
  } as never,
  now: AS_OF,
  timeZone: 'Asia/Shanghai'
})

const golden = JSON.parse(readFileSync(new URL('./__fixtures__/macroSnapshot.golden.json', import.meta.url), 'utf8')) as Record<string, unknown>

afterEach(() => configureMacroResearchRuntime(undefined))

describe('buildMacroResearchSnapshot（§4.1.14 C）', () => {
  it('未配置运行时抛具名错误 analysis-read-runtime-unconfigured', async () => {
    configureMacroResearchRuntime(undefined)
    expect(macroResearchRuntimeConfigured()).toBe(false)
    await expect(buildMacroResearchSnapshot(runContext())).rejects.toThrow('analysis-read-runtime-unconfigured')
    configureMacroResearchRuntime(macroResearchPlatformPortsOf(runtime()))
    expect(macroResearchRuntimeConfigured()).toBe(true)
  })

  it('golden 对拍：与产品同输入下冻结出的宏观快照逐字段相等', async () => {
    configureMacroResearchRuntime(macroResearchPlatformPortsOf(runtime()))
    const snapshot = await buildMacroResearchSnapshot(runContext())

    expect(snapshot).toEqual(golden)
    const macro = snapshot.facts.filter(entry => entry.domain === 'macro')
    expect(macro.find(entry => entry.metric === 'us-10y-yield')?.value).toBe(4.15)
    expect(macro.find(entry => entry.metric === 'policy-implied-probability')?.value).toBe(71)
    expect(macro.find(entry => entry.metric === 'policy-expectation-change-24h')?.value).toBe(8.4)
    expect(macro.find(entry => entry.metric === 'dollar-index-level')?.value).toBe(102.24)
    expect(snapshot.missingDomains).toEqual(['cross-asset'])
    expect(snapshot.sourceHealth).toEqual([{ sourceId: 'fred-rates-liquidity', status: 'healthy', asOf: AS_OF }])
    expect([...snapshot.facts]).toEqual([...snapshot.facts].sort((left, right) =>
      left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)))
    expect(snapshot.evidenceRefs.map(ref => ref.evidenceRefId)).toEqual(
      [...snapshot.evidenceRefs.map(ref => ref.evidenceRefId)].sort())
    expect(snapshot.snapshotHash).toBe(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    }))
  })

  it('事件组不存在按 analysis-event-group-not-found 失败，不产出空快照', async () => {
    const ports = runtime()
    configureMacroResearchRuntime(macroResearchPlatformPortsOf({
      ...ports,
      reads: { ...ports.reads, repository: { ...ports.reads.repository, getEventGroup: () => undefined } }
    }))
    await expect(buildMacroResearchSnapshot(runContext())).rejects.toThrow('analysis-event-group-not-found')
  })

  it('统一端口窄口可登记运行时，清空后未配置', () => {
    configureMacroResearchRuntime({ now: () => AS_OF, newId: () => 'mi-es-macro-1' })
    expect(macroResearchRuntimeConfigured()).toBe(true)
    configureMacroResearchRuntime(undefined)
    expect(macroResearchRuntimeConfigured()).toBe(false)
  })
})
