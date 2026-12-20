import { expect, it } from 'vitest'

import { traceabilityPolicy } from '@platform/ai/analysis-run/contracts/provenanceContracts'
import { macroRatesSnapshotPublicPolicy } from '@capabilities/macro-research/browser'
import {FRED_MACRO_ADAPTER_CONFIG } from '../../../../service/intelligence/application/macroSourceCatalogMetadata'
import * as serviceSide from '@platform/ai/analysis-run/provenance/traceabilityCatalog'
import { registerTraceabilityOwners } from '../../../../service/wiring/traceabilityOwners'
import * as rendererSide from '@capabilities/market-watch/ui'
import { buildUstRows, changeSet } from '@capabilities/macro-research/browser'

/**
 * 两张口径目录合起来是否真的覆盖了"读者能看到的数"（设计 144 §4.1 的实现期修正 I1）。
 *
 * 这一条只能在这里断言：渲染侧的测试可以 import 服务侧（既有做法，面板测试也这样取真实查询），
 * 反过来不行——服务侧 import 渲染代码就是跨进程。
 */
registerTraceabilityOwners()

const both = [serviceSide, rendererSide]

it('splits the reader-visible families between the two catalogs without overlap', () => {
  const serviceFamilies = [...serviceSide.traceabilityFamiliesOwnedHere]
  const rendererFamilies = [...rendererSide.traceabilityFamiliesOwnedHere]
  const declared = [...traceabilityPolicy.families]
  // 互不重叠：同一族两边都写，就会出现两种口径。
  expect(serviceFamilies.filter(id => rendererFamilies.includes(id))).toEqual([])
  // 合起来正好等于契约清单：新增一族只登记一处会在这里红。
  expect([...serviceFamilies, ...rendererFamilies].sort()).toEqual([...declared].sort())
  for (const catalog of both) {
    expect(catalog.traceabilityCatalog.map(entry => entry.id)).toEqual([...catalog.traceabilityFamiliesOwnedHere])
  }
})

it('resolves every reference in both catalogs, and only names functions that exist', () => {
  // 两侧的条目类型不同（渲染侧不填服务侧独有的 `label`），所以各跑一遍；逐条断言完全相同。
  const serviceFunctions = serviceSide.currentTraceabilityOwners().functionRefs
  for (const entry of serviceSide.traceabilityCatalog) {
    assertCatalogEntry(entry, serviceSide.resolveTraceabilityPolicyRefs(entry), serviceFunctions)
  }
  for (const entry of rendererSide.traceabilityCatalog) {
    assertCatalogEntry(entry, rendererSide.resolveTraceabilityPolicyRefs(entry), rendererSide.traceabilityFunctionRefs)
  }
})

function assertCatalogEntry(
  entry: Readonly<{ id: string; formula: Readonly<{ policyRefs: readonly string[]; functionRefs: readonly string[] }> }>,
  resolved: Readonly<Record<string, number | string | readonly string[]>>,
  functionRefs: Readonly<Record<string, unknown>>
): void {
  expect(Object.keys(resolved)).toEqual([...entry.formula.policyRefs])
  for (const [ref, value] of Object.entries(resolved)) {
    const usable = typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' ? value.length > 0 : value.length > 0
    expect(usable, `${entry.id} → ${ref}`).toBe(true)
  }
  for (const name of entry.formula.functionRefs) {
    expect(Object.hasOwn(functionRefs, name), `${entry.id} → ${name}`).toBe(true)
  }
}

it('states the daily row\'s numbers from the contract and the source catalog that own them', () => {
  const entry = rendererSide.resolveTraceability('daily-rate-row')!
  const refs = rendererSide.resolveTraceabilityPolicyRefs(entry)
  expect(refs['daily.series-ids']).toEqual(macroRatesSnapshotPublicPolicy.seriesIds)
  expect(refs['daily.release-cadence']).toBe('daily')
  // 五个期限 + 实际利率 + 盈亏平衡：上限跟着契约走，不在这里另写一个数。
  expect(refs['daily.maximum-readings']).toBe(macroRatesSnapshotPublicPolicy.maximumReadings)
  expect(refs['daily.maximum-readings']).toBe(19)
  // 节律的 owner 是服务侧来源目录，契约只是镜像：这条断言就是"镜像不会漂移"的证明。
  expect(FRED_MACRO_ADAPTER_CONFIG.releaseCadence).toBe(macroRatesSnapshotPublicPolicy.releaseCadence)
  // 别侧的族老实说不在这一侧。
  expect(rendererSide.isTraceabilityFamilyOwnedHere('cross-market-reading')).toBe(false)
  expect(rendererSide.resolveTraceability('chart-sampling')).toBeUndefined()
})

it('points the daily family at the card that actually computes it', () => {
  // owner 从「面板日频行」迁到「国债收益率卡」（用户 2026-11-22）。谁把 functionRefs 指回旧实现，
  // 这里就红：名字必须在映射里，而映射里那两个必须是卡片自己的函数，不是同名替身。
  const entry = rendererSide.resolveTraceability('daily-rate-row')!
  expect([...entry.formula.functionRefs]).toEqual(['changeSet', 'buildUstRows'])
  expect(rendererSide.traceabilityFunctionRefs.changeSet).toBe(changeSet)
  expect(rendererSide.traceabilityFunctionRefs.buildUstRows).toBe(buildUstRows)
})
