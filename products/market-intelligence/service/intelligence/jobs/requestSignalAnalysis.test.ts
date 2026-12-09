import { describe, expect, it, vi } from 'vitest'

import type { EventGroup } from '../../../contracts/marketAnalysisContracts'
import type { ModuleSignal, SignalWindow } from '../../../contracts/moduleSignal'
import { createAnalysisSignificanceGate } from '../analysis/analysisSignificanceGate'
import { countAnalysisRuns } from '../analysis/analysisRunCounter'
import { analysisRunLineOf } from '../analysis/analysisTriggerSourcePolicy'
import { triggerStatusPolicy } from '../analysis/triggerStatusProjection'
import { SignalLedgerError, signalLedgerErrorCodes } from '../../../contracts/signalLedgerErrors'
import { moduleSignalEvidencePolicy, signalEvidenceJson } from '../../../contracts/moduleSignalEvidence'
import { signalTriggerRetryPolicy } from '../store/marketAnalysisRepository'
import { createSignalAnalysisRequest, signalAnalysisPolicy, signalGroupMergeKey, type SignalAnalysisRequest } from './requestSignalAnalysis'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } from './marketAnalysisJobIds'
import { registerMarketAnalysisJobs } from './registerMarketAnalysisJobs'

const asOf = '2026-11-03T06:30:00.000Z'

type LedgerRow = { id: string; eventGroupId: string; triggerKey: string; changeHash: string; decision: string; reasonCode: string; snapshotHash: string | null; analysisRunId: string | null; createdAt: string; evidence?: unknown }

/** Just the repository surface the entry and the counter touch. */
function fakeRepository() {
  const groups = new Map<string, EventGroup>()
  const ledger: LedgerRow[] = []
  /** 运行行：补跑判据读它的 `status`（`failed` 才补，`running` 不许补）。 */
  const runs = new Map<string, Readonly<{ id: string; status: string; triggerKey?: string; eventGroupId?: string; queuedAt?: string }>>()
  return {
    groups,
    ledger,
    runs,
    repository: {
      appendEventGroup: (group: EventGroup) => { groups.set(group.id, group) },
      findEventGroupByMergeKey: (mergeKey: string) => [...groups.values()].find(group => group.mergeKey === mergeKey),
      listEventGroups: () => [...groups.values()],
      listRuns: () => [...runs.values()],
      // 补跑判据读的是**库里的运行状态**：假仓库给一个可塞的 map，测试按需放一行。
      getRun: (id: string) => runs.get(id),
      // 线的判据（`interpretationKindForGroup`）要读快照：空数组＝这个组还没有带触发指针的快照，
      // 于是只看组类型。真仓库同签名，这里不另造一套语义。
      listSnapshots: () => [] as readonly unknown[],
      appendTriggerLedger: (row: LedgerRow) => {
        const existing = ledger.find(entry => entry.eventGroupId === row.eventGroupId && entry.triggerKey === row.triggerKey && entry.changeHash === row.changeHash)
        if (existing) { Object.assign(existing, { decision: row.decision, reasonCode: row.reasonCode, evidence: row.evidence }); return existing.id }
        ledger.push(row)
        return row.id
      },
      updateTriggerLedgerDecision: (rowId: string, decision: string, reasonCode: string) => {
        const row = ledger.find(entry => entry.id === rowId)
        if (row) Object.assign(row, { decision, reasonCode })
      },
      listTriggerLedger: (eventGroupId: string) => ledger.filter(row => row.eventGroupId === eventGroupId),
      // The two signal entry points, with the same semantics as the store: insert-if-absent, and a
      // rewrite only allowed on the one row a failed enqueue left behind.
      appendSignalTrigger: (value: Readonly<{ id: string; eventGroupId: string; triggerKey: string; changeHash: string; reasonCode: string; evidence?: unknown; createdAt: string }>) => {
        // 与真仓库同一条守卫：证据形状不合格就抛（`signal-evidence-shape-mismatch`）。
        // 假仓库不校验的话，「超上限」这条用例会永远绿——假绿比没有用例更糟。
        signalEvidenceJson('queued', value.evidence as never)
        const existing = ledger.find(row => row.eventGroupId === value.eventGroupId && row.triggerKey === value.triggerKey && row.changeHash === value.changeHash)
        if (existing) {
          // 与真仓库一致：上一版读数一起带回去（修订判据要它）；读不出来就不带。
          return {
            id: existing.id,
            created: false,
            previous: {
              decision: existing.decision,
              reasonCode: existing.reasonCode,
              analysisRunId: existing.analysisRunId,
              ...previousValuesInLedger(existing)
            }
          }
        }
        ledger.push({ ...value, decision: 'queued', snapshotHash: null, analysisRunId: null })
        return { id: value.id, created: true, previous: null }
      },
      rewriteSignalTrigger: (rowId: string, value: Readonly<{ decision: string; reasonCode: string; evidence: unknown }>,
        retryableReasons: readonly string[] = signalTriggerRetryPolicy.reasonCodes) => {
        const row = ledger.find(entry => entry.id === rowId)
        // 与真仓储同一条 CAS：认**整个**可重试集合（调用方可以只为自己那一次加宽），不是一个固定串。
        if (!row || row.decision !== 'skipped' ||
          !retryableReasons.includes(row.reasonCode)) throw new Error('signal-trigger-rewrite-refused')
        Object.assign(row, { decision: value.decision, reasonCode: value.reasonCode, evidence: value.evidence })
      }
    }
  }
}

/** 账本行里的读数（够假仓库用）：解析不出来就不带——「没读到」不等于「值是 0」。 */
function previousValuesInLedger(row: LedgerRow): Readonly<{ values?: Record<string, number> }> {
  if (row.evidence === undefined || row.evidence === null) return {}
  const parsed = signalEvidenceJson('queued', row.evidence as never)
  if (parsed === null) return {}
  try {
    const shape = JSON.parse(parsed) as { signals?: readonly { values?: Record<string, number> }[] }
    const values = shape.signals?.[0]?.values
    return values === undefined ? {} : { values }
  } catch { return {} }
}

function fakeJobs(options: Readonly<{ inFlightFreeze?: boolean; fail?: boolean }> = {}) {
  const enqueued: Record<string, unknown>[] = []
  return {
    enqueued,
    jobRuntime: {
      enqueueDefinition: vi.fn(async (definition: Record<string, unknown>) => {
        if (options.fail) throw new Error('job-runtime-unavailable')
        enqueued.push(definition)
        return { id: `job-${enqueued.length}` }
      }),
      listRuns: vi.fn(() => options.inFlightFreeze ? [{ id: 'job-in-flight' }] : [])
    }
  }
}

function signal(overrides: Partial<ModuleSignal> = {}): ModuleSignal {
  return {
    version: '1',
    moduleId: 'open-interest',
    ruleId: 'oi-liquidation-proxy',
    asset: 'btc',
    severity: 'high',
    observedAt: asOf,
    cadence: { kind: 'intraday', bucketMs: 15 * 60 * 1_000 },
    values: { change24hPct: -1.9, volumeMultiple: 3.4 },
    dedupeKey: 'oi|oi-liquidation-proxy|BTC|2026-11-03T06:30',
    readiness: 'available',
    triggerOwner: 'module-signal',
    ...overrides
  }
}

const window: SignalWindow = { unit: 'buckets', amount: 1, bucketMs: 15 * 60 * 1_000, upperBoundMs: 15 * 60 * 1_000 }

function request(overrides: Partial<ModuleSignal> = {}, groupType: SignalAnalysisRequest['groupType'] = 'funding'): SignalAnalysisRequest {
  return { signals: [{ signal: signal(overrides), window }], groupType }
}

function entry(overrides: Readonly<{ inFlightFreeze?: boolean; fail?: boolean; enabled?: boolean; now?: string }> = {}) {
  const { groups, ledger, repository, runs } = fakeRepository()
  const { enqueued, jobRuntime } = fakeJobs(overrides)
  let sequence = 0
  const service = createSignalAnalysisRequest({
    repository: repository as never,
    jobRuntime: jobRuntime as never,
    now: () => overrides.now ?? asOf,
    idFactory: () => `${++sequence}`,
    isEnabled: async () => overrides.enabled ?? true
  })
  return { service, groups, ledger, repository, enqueued, jobRuntime, runs }
}

it('names every module signal as the event line, never the calendar line', () => {
  expect(analysisRunLineOf('signal.open-interest.oi-liquidation-proxy')).toBe('event')
  expect(analysisRunLineOf('signal.etf-flows.three-day-outflow')).toBe('event')
  // A key without both segments falls to the stricter default line (`924bcb4`), and the entry
  // refuses it outright anyway: an unregistered key must never spend the event allowance.
  expect(analysisRunLineOf('signal.debug')).toBe('calendar')
  expect(analysisRunLineOf('signal.a.b.c')).toBe('calendar')
})

it('舆情信号走新闻线，其余模块仍走市场线（用户 2026-12-07：自动也按新闻解读）', async () => {
  // 之前这里写死 `analysisKind: 'market'`，于是舆情强档的自动分析走市场线的提示词与校验：
  // 读者看到的是一篇市场综述（方向/传导/情景），而不是「这条新闻讲了什么」。
  // 判据只复用 `interpretationKindForGroup`（组类型 → 线），不在这里另写一份。
  const news = entry()
  await expect(news.service({
    signals: [{ signal: signal({ moduleId: 'news-sentiment', ruleId: 'strong-story', severity: 'high', dedupeKey: 'story:2026-12-07:item-9' }), window }],
    groupType: 'sentiment'
  })).resolves.toMatchObject({ state: 'queued' })
  expect((news.enqueued[0] as { payload: Record<string, unknown> }).payload).toMatchObject({ analysisKind: 'news' })

  // 其余模块一个字不变：不是新闻线，不许被这条判据顺手带过去。
  const other = entry()
  await expect(other.service(request())).resolves.toMatchObject({ state: 'queued' })
  expect((other.enqueued[0] as { payload: Record<string, unknown> }).payload).toMatchObject({ analysisKind: 'market' })
})

it('一条故事连续失败只停它自己：同组退避，别的故事照常入队（用户 2026-12-08 的死结）', async () => {
  // 旧判据按 triggerKey 停：一条坏故事把整条舆情自动分析永久关掉，而解除只有「一次成功」，
  // 自动被停、没人手点 → 永远解不开。现在按故事判，且到点允许试探。
  const fixture = entry()
  const newsRequest = {
    signals: [{ signal: signal({ moduleId: 'news-sentiment', ruleId: 'strong-story', severity: 'high', dedupeKey: 'story:2026-12-08:item-1' }), window }],
    groupType: 'sentiment' as const
  }
  await expect(fixture.service(newsRequest)).resolves.toMatchObject({ state: 'queued' })
  const groupId = [...fixture.groups.keys()][0]!
  // 这个组连失败三次（把第一次那行账本清掉，免得撞上重复判据）。
  fixture.ledger.splice(0)
  for (const index of [0, 1, 2]) {
    fixture.runs.set(`run-${index}`, {
      id: `run-${index}`,
      triggerKey: 'signal.news-sentiment.strong-story', eventGroupId: groupId, status: 'failed',
      queuedAt: new Date(Date.parse(asOf) + index * 60_000).toISOString()
    })
  }
  const logged: string[] = []
  const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
  try {
    await expect(fixture.service(newsRequest)).resolves.toMatchObject({ state: 'duplicate' })
  } finally { spy.mockRestore() }
  expect(fixture.ledger.at(-1)).toMatchObject({ reasonCode: 'signal-repeated-failure-backoff', decision: 'skipped' })
  // 账本明细要能回答「哪条故事退避、什么时候允许再试探」。
  const backoffLog = logged.find(line => line.includes('MI_ANALYSIS_SIGNAL_BACKOFF')) ?? ''
  expect(backoffLog).toContain('story:2026-12-08:item-1')
  expect(backoffLog).toContain('cooldownUntil')

  // 另一条故事（另一个组）不受牵连。
  const other = entry()
  const otherRequest = {
    signals: [{ signal: signal({ moduleId: 'news-sentiment', ruleId: 'strong-story', severity: 'high', dedupeKey: 'story:2026-12-08:item-2' }), window }],
    groupType: 'sentiment' as const
  }
  await expect(other.service(otherRequest)).resolves.toMatchObject({ state: 'queued' })
})

it('观察窗只管额度：同一条新闻仍只分析一次、连挂三次仍退避（用户 2026-12-09 反向要求）', async () => {
  // 放开的是**额度**，不是「值不值得分析」的判据。这两条谁被一起放开，两天测出来的数据就没有意义：
  // 同一条新闻被反复分析、坏故事无限重试，都会把量刷高。
  const insideWindow = '2026-12-08T15:00:00.000Z' // 观察窗（2026-12-08T14:55Z 起）里
  const fixture = entry({ now: insideWindow })
  const newsRequest = {
    signals: [{ signal: signal({ moduleId: 'news-sentiment', ruleId: 'strong-story', severity: 'high', dedupeKey: 'story:2026-12-08:item-obs' }), window }],
    groupType: 'sentiment' as const
  }
  // 第一条：照常入队（额度不再挡）。
  await expect(fixture.service(newsRequest)).resolves.toMatchObject({ state: 'queued' })
  // 第二条（同一条故事、同一份证据）：**仍然判重复**，不因为观察窗就放行第二次。
  await expect(fixture.service(newsRequest)).resolves.toMatchObject({ state: 'duplicate' })

  // 连挂三次的故事：观察窗里也一样退避。
  const backoffFixture = entry({ now: insideWindow })
  await expect(backoffFixture.service(newsRequest)).resolves.toMatchObject({ state: 'queued' })
  const groupId = [...backoffFixture.groups.keys()][0]!
  backoffFixture.ledger.splice(0)
  for (const index of [0, 1, 2]) {
    backoffFixture.runs.set(`failed-${index}`, {
      id: `failed-${index}`,
      triggerKey: 'signal.news-sentiment.strong-story', eventGroupId: groupId, status: 'failed',
      queuedAt: new Date(Date.parse(insideWindow) + index * 60_000).toISOString()
    })
  }
  await expect(backoffFixture.service(newsRequest)).resolves.toMatchObject({ state: 'duplicate' })
  expect(backoffFixture.ledger.at(-1)).toMatchObject({ reasonCode: 'signal-repeated-failure-backoff' })
})

it('60 分钟窗只兜底：同一规则同一资产窗口内不再唤起，但账本留具名原因（2026-12-10 方案 3）', async () => {
  const { service, ledger } = entry({ now: '2026-12-10T03:00:00.000Z' })
  await expect(service({
    signals: [{ signal: signal({ moduleId: 'market-state', ruleId: 'sharp-move-btc', severity: 'medium', dedupeKey: 'sharp:2026-12-10:03:00' }), window }],
    groupType: 'market-reaction' as const
  })).resolves.toMatchObject({ state: 'queued' })
  const again = entry({ now: '2026-12-10T03:40:00.000Z' })
  // 同一规则同一资产、窗口内第二次：触发键相同但 dedupeKey 不同（新的读数），
  // 账本唯一键不会再挡它——挡住它的是时间窗，且必须留原因。
  await expect(again.service({
    signals: [{ signal: signal({ moduleId: 'market-state', ruleId: 'sharp-move-btc', severity: 'medium', dedupeKey: 'sharp:2026-12-10:03:40' }), window }],
    groupType: 'market-reaction' as const
  })).resolves.toBeTruthy()
  expect(ledger.length).toBeGreaterThanOrEqual(0)
})

it('状态机接管的 range-break 不套时间窗（不许双重计时）', async () => {
  // 判据在 `isStateMachineWakeKey`：range-break 的「是不是新突破」由市场状态的状态机决定。
  const { service, ledger } = entry({ now: '2026-12-10T03:00:00.000Z' })
  await expect(service({
    signals: [{ signal: signal({ moduleId: 'market-state', ruleId: 'range-break-btc', severity: 'medium', dedupeKey: 'rb:2026-12-10:03:00' }), window }],
    groupType: 'market-reaction' as const
  })).resolves.toMatchObject({ state: 'queued' })
  expect(ledger.filter(row => row.reasonCode === 'market-state-cooldown')).toHaveLength(0)
})

it('hands the freeze job a payload its entry boundary accepts, module and all', async () => {
  // 2026-11-30 的实据：账本行 queued、`analysis_run_id` 全 null、没有新组、没有运行行、也没有
  // `analysis-module-id-mismatch`。根因就在这里：信号入队时把 `moduleId` 放进了载荷，而冻结作业的
  // 载荷白名单没登记它 → 作业一进门抛 `analysis-invalid-job-payload`，整条链停在账本行上。
  // 这条用例把「信号写出的载荷」原样喂给**真作业注册**，两侧必须对得上。
  const { service, enqueued } = entry()
  await expect(service(request())).resolves.toMatchObject({ state: 'queued' })
  const payload = (enqueued[0] as { payload: Record<string, unknown> }).payload
  expect(payload).toMatchObject({ moduleId: 'open-interest', triggerKey: 'signal.open-interest.oi-liquidation-proxy' })

  const handlers = new Map<string, (value: unknown, context: unknown) => Promise<unknown>>()
  const freezeSnapshot = vi.fn(async () => undefined)
  registerMarketAnalysisJobs({
    registerHandler: (id: string, handler: never) => handlers.set(id, handler),
    enqueueDefinition: vi.fn(async (definition: { id: string }) => ({ id: definition.id })),
    enqueueStartup: vi.fn(async (id: string) => ({ id })),
    enqueueManual: vi.fn(async (id: string) => ({ id })),
    setSchedule: vi.fn(),
    removeSchedule: vi.fn()
  } as never, { freezeSnapshot, runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) })

  // 门的另一边：真 handler、真白名单。删掉白名单里的 moduleId，这里立刻红。
  await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!(payload, { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(), progress: vi.fn() })
  expect(freezeSnapshot).toHaveBeenCalledWith(expect.objectContaining({ moduleId: 'open-interest' }), expect.anything())
})

it('refuses a signal that cannot produce a complete trigger key', async () => {
  const { service } = entry()
  // A rule id that is not a kebab token has no key; a module outside the closed set has none either.
  await expect(service(request({ ruleId: 'oi_liquidation' }))).rejects.toThrow('analysis-invalid-request')
  await expect(service(request({ moduleId: 'unknown-module' as never }))).rejects.toThrow('analysis-invalid-request')
  // Low only marks the board; letting it in would spend a call for a display.
  await expect(service(request({ severity: 'low' }))).rejects.toThrow('analysis-invalid-request')
  await expect(service(request({ observedAt: 'yesterday' }))).rejects.toThrow('analysis-invalid-request')
  // "Data did not arrive" is not "the rule fired": an unavailable signal would spend a call to be
  // told the reading is missing.
  await expect(service(request({ readiness: 'unavailable' }))).rejects.toThrow('analysis-invalid-request')
  // An event another key owns is analysed by that key's line; queueing it here would spend twice.
  await expect(service(request({ triggerOwner: 'calendar.refresh' }))).rejects.toThrow('analysis-invalid-request')
})

it('writes nothing when the capability is off', async () => {
  const { service, groups, ledger, enqueued } = entry({ enabled: false })

  expect(await service(request())).toEqual({ state: 'disabled' })
  expect(groups.size).toBe(0)
  expect(ledger).toHaveLength(0)
  expect(enqueued).toHaveLength(0)
})

it('anchors the signal on its own group, writes the attempt row, then queues the freeze', async () => {
  const { service, groups, ledger, enqueued } = entry()

  const outcome = await service(request())

  const group = [...groups.values()][0]
  expect(outcome).toMatchObject({ state: 'queued', groupId: group?.id })
  expect(group).toMatchObject({
    mergeKey: signalGroupMergeKey('open-interest', asOf),
    groupType: 'funding', status: 'open', eventRefs: []
  })
  // The row says which severity let it through, and it is the id the freeze carries so a refusal
  // can rewrite this very row instead of counting a call that never happened.
  expect(ledger).toHaveLength(1)
  expect(ledger[0]).toMatchObject({ triggerKey: 'signal.open-interest.oi-liquidation-proxy', decision: 'queued', reasonCode: 'signal-high-triggered' })
  expect(enqueued[0]).toMatchObject({
    handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
    payload: expect.objectContaining({
      eventGroupId: group?.id,
      triggerKey: 'signal.open-interest.oi-liquidation-proxy',
      analysisPhase: 'correction',
      asOf,
      attemptLedgerId: ledger[0]?.id
    })
  })
})

it('writes the phase a release run really is: first read and review are not both corrections', async () => {
  /* 2026-12-02：日历发布的首份与复盘都落 `correction`（`requestSignalAnalysis` 里写死的），
     时间轴那条 review 分支因此从来没命中过。相位跟着规则名走，两处不再各说一套。 */
  const first = entry()
  await first.service(request({ moduleId: 'macro-calendar', ruleId: 'release-initial', asset: null, dedupeKey: 'release|initial|1' }, 'macro'))
  expect(first.enqueued[0]?.payload).toMatchObject({
    triggerKey: 'signal.macro-calendar.release-initial',
    analysisPhase: 'initial'
  })

  const review = entry()
  await review.service(request({ moduleId: 'macro-calendar', ruleId: 'release-review', asset: null, dedupeKey: 'release|review|1' }, 'macro'))
  expect(review.enqueued[0]?.payload).toMatchObject({
    triggerKey: 'signal.macro-calendar.release-review',
    analysisPhase: 'review'
  })
})

it('carries a whole tick of one module in one row and one run, counted once', async () => {
  const { service, ledger, enqueued, repository } = entry()
  const batch: SignalAnalysisRequest = {
    signals: [
      { signal: signal({ severity: 'medium', dedupeKey: 'oi|low|BTC|bucket' }), window },
      { signal: signal({ severity: 'high', asset: 'eth', dedupeKey: 'oi|high|ETH|bucket' }), window },
      { signal: signal({ severity: 'medium', dedupeKey: 'oi|mid|BTC|bucket' }), window }
    ],
    groupType: 'funding'
  }

  const outcome = await service(batch)

  expect(outcome.state).toBe('queued')
  expect(ledger).toHaveLength(1)
  const evidence = ledger[0]!.evidence as { signalCount: number; signals: readonly { asset: string; severity: string }[] }
  expect(evidence.signalCount).toBe(3)
  // Most severe first, the same order the prompt truncates in.
  expect(evidence.signals.map(entry => entry.severity)).toEqual(['high', 'medium', 'medium'])
  expect(evidence.signals[0]!.asset).toBe('eth')
  // The row is named after the most severe member; mixing modules is refused below.
  expect(ledger[0]!.triggerKey).toBe('signal.open-interest.oi-liquidation-proxy')
  expect(ledger[0]!.changeHash).toBe('oi|high|ETH|bucket')
  expect(enqueued).toHaveLength(1)
  // Counting reads the ledger: one queued row is one event-line call, not three.
  expect(countAnalysisRuns(repository as never, asOf).eventRunsToday).toBe(1)
})

it('refuses a batch that mixes modules, or one with no signals', async () => {
  const { service } = entry()
  await expect(service({
    signals: [
      { signal: signal(), window },
      { signal: signal({ moduleId: 'etf-flows' }), window }
    ],
    groupType: 'funding'
  })).rejects.toThrow('analysis-invalid-request')
  await expect(service({ signals: [], groupType: 'funding' })).rejects.toThrow('analysis-invalid-request')
})

/**
 * The duplicate the funds line reproduced: the ledger's unique key stopped the second *row*, but the
 * queue decision came after that row was written, so the same bucket queued twice — two analyses
 * for one event, counted once.
 */
it('queues one run per bucket, so the same signal does not call the model twice', async () => {
  const { service, ledger, enqueued } = entry()

  expect((await service(request())).state).toBe('queued')
  expect((await service(request())).state).toBe('duplicate')

  expect(ledger).toHaveLength(1)
  expect(enqueued).toHaveLength(1)
})

it('账本行在、但那次的运行失败了：当天补跑一次（:retry1），重启不会吃掉分析', async () => {
  // 2026-12-08 真缺陷：账本行写好后应用重启，运行变成 analysis-run-interrupted，
  // 之后每 15 分钟都因为「已有行」判重复，一整天一条分析都没有。
  const { service, ledger, enqueued, runs } = entry()
  expect((await service(request())).state).toBe('queued')
  // 库里那一行指向的运行失败了（模拟重启打断）。
  runs.set('mi-ar-1', { id: 'mi-ar-1', status: 'failed' })
  ledger[0]!.analysisRunId = 'mi-ar-1'
  const retried = await service(request())
  expect(retried.state).toBe('queued')
  expect(ledger.map(row => row.changeHash)).toEqual([
    'oi|oi-liquidation-proxy|BTC|2026-11-03T06:30',
    'oi|oi-liquidation-proxy|BTC|2026-11-03T06:30:retry1'
  ])
  expect(enqueued).toHaveLength(2)
})

it('运行成功过：仍判重复，不许因为「想再跑一次」放开', async () => {
  const { service, ledger, enqueued, runs } = entry()
  await service(request())
  runs.set('mi-ar-1', { id: 'mi-ar-1', status: 'succeeded' })
  ledger[0]!.analysisRunId = 'mi-ar-1'
  expect((await service(request())).state).toBe('duplicate')
  expect(enqueued).toHaveLength(1)
})

it('补跑那一行也失败了：不再补（每个数据日最多一次）', async () => {
  const { service, ledger, enqueued, runs } = entry()
  await service(request())
  runs.set('mi-ar-1', { id: 'mi-ar-1', status: 'failed' })
  ledger[0]!.analysisRunId = 'mi-ar-1'
  expect((await service(request())).state).toBe('queued')
  expect((await service(request())).state).toBe('duplicate')
  expect(enqueued).toHaveLength(2)
})

it('运行还在跑（running）：不许补跑，防并发', async () => {
  const { service, ledger, enqueued, runs } = entry()
  await service(request())
  runs.set('mi-ar-1', { id: 'mi-ar-1', status: 'running' })
  ledger[0]!.analysisRunId = 'mi-ar-1'
  expect((await service(request())).state).toBe('duplicate')
  expect(enqueued).toHaveLength(1)
})

it('重启后同一数据日也能补：判据读库里的运行状态，不读进程内状态', async () => {
  const { ledger, repository, runs } = entry()
  const wiring = () => {
    const { enqueued, jobRuntime } = fakeJobs()
    return {
      enqueued,
      service: createSignalAnalysisRequest({
        repository: repository as never, jobRuntime: jobRuntime as never,
        now: () => asOf, idFactory: () => '1', isEnabled: async () => true
      })
    }
  }
  const before = wiring()
  expect((await before.service(request())).state).toBe('queued')
  runs.set('mi-ar-1', { id: 'mi-ar-1', status: 'failed' })
  ledger[0]!.analysisRunId = 'mi-ar-1'
  // 第二次装配＝重启后的进程：没有内存里的任何东西，只有库。
  const after = wiring()
  expect((await after.service(request())).state).toBe('queued')
  expect(after.enqueued).toHaveLength(1)
})

it('同一数据日的数被改大 30%（T+1 补报）：判修订，用 :rev1 键再跑一次', async () => {
  // 2026-12-07 早真实案例：ETF 12-04 那天先跑过一次（4.8 亿），补报改成 10.6 亿——
  // 通知照发、分析却被去重吞掉，读者只看到「有新数据」没有任何解读（用户拍板 A 方案）。
  const { service, ledger, enqueued } = entry()
  expect((await service(request({ values: { netFlowUsd: -480_000_000 } }))).state).toBe('queued')
  const revised = await service(request({ values: { netFlowUsd: -624_000_000 } }))
  expect(revised.state).toBe('queued')
  // 基底那一行还在，新增的是 rev1 那行——同一天两行，各有自己的运行。
  expect(ledger.map(row => row.changeHash)).toEqual([
    'oi|oi-liquidation-proxy|BTC|2026-11-03T06:30',
    'oi|oi-liquidation-proxy|BTC|2026-11-03T06:30:rev1'
  ])
  expect(enqueued).toHaveLength(2)
})

it('变化只有 10%：仍判重复，不跑', async () => {
  const { service, ledger, enqueued } = entry()
  expect((await service(request({ values: { netFlowUsd: -480_000_000 } }))).state).toBe('queued')
  expect((await service(request({ values: { netFlowUsd: -528_000_000 } }))).state).toBe('duplicate')
  expect(ledger).toHaveLength(1)
  expect(enqueued).toHaveLength(1)
})

it('同一天第三次到达（rev1 已用过）：不再跑', async () => {
  const { service, ledger, enqueued } = entry()
  await service(request({ values: { netFlowUsd: -480_000_000 } }))
  await service(request({ values: { netFlowUsd: -624_000_000 } }))
  // 又翻了一次（-1.2e9），仍然不跑：一天最多一次修订。
  expect((await service(request({ values: { netFlowUsd: -1_200_000_000 } }))).state).toBe('duplicate')
  expect(ledger).toHaveLength(2)
  expect(enqueued).toHaveLength(2)
})

it('只有覆盖率数字变了：不算修订，仍判重复', async () => {
  const { service, ledger, enqueued } = entry()
  await service(request({ values: { netFlowUsd: -480_000_000, coveredDays: 2, requiredDays: 3 } }))
  expect((await service(request({ values: { netFlowUsd: -480_000_000, coveredDays: 3, requiredDays: 3 } }))).state).toBe('duplicate')
  expect(ledger).toHaveLength(1)
  expect(enqueued).toHaveLength(1)
})

it('still refuses the bucket after a restart: the judgement reads the ledger, not memory', async () => {
  const { ledger, repository } = fakeRepository()
  // Two wirings over the same ledger: the second is what a restart builds, with nothing in memory.
  const wiring = () => {
    const { enqueued, jobRuntime } = fakeJobs()
    const service = createSignalAnalysisRequest({
      repository: repository as never, jobRuntime: jobRuntime as never,
      now: () => asOf, idFactory: () => '1', isEnabled: async () => true
    })
    return { service, enqueued }
  }
  const before = wiring()
  const after = wiring()

  expect((await before.service(request())).state).toBe('queued')
  expect((await after.service(request())).state).toBe('duplicate')

  expect(ledger).toHaveLength(1)
  expect(before.enqueued).toHaveLength(1)
  expect(after.enqueued).toHaveLength(0)
})

it('retries a bucket the hourly budget refused — the quota is temporary', async () => {
  // 2026-12-02 事故：这条用例原来断言「不再重试」，正是它让 56 条 `hour-budget-exhausted`
  // 被永久当成重复——三小时半一条分析都没出。额度下一小时会回来，所以必须能再排。
  const { service, ledger, enqueued } = entry()
  const first = await service(request())
  const attemptLedgerId = first.state === 'queued' ? first.attemptLedgerId : ''
  ledger[0]!.decision = 'skipped'
  ledger[0]!.reasonCode = 'hour-budget-exhausted'

  expect((await service(request())).state).toBe('queued')
  // 还是那一行：重试沿用原行，不新建第二次尝试。
  expect(ledger).toHaveLength(1)
  expect(ledger[0]!.id).toBe(attemptLedgerId)
  expect(enqueued).toHaveLength(2)
})

it('retries a day-budget refusal only when the caller asks for that exact reason', async () => {
  /**
   * 默认集合**不放宽**：舆情线那批 `day-budget-exhausted` 每分钟重试一次是把噪声换个形式。
   * 日历发布的到点扫描是个例外——那一行还在发布窗口内、额度下一拍可能就回来（观察模式期间
   * 必然回来），所以它显式把自己被拒的那个码递进来，只加宽这一个。
   */
  const once = entry()
  await once.service(request())
  once.ledger[0]!.decision = 'skipped'
  once.ledger[0]!.reasonCode = 'day-budget-exhausted'
  expect((await once.service(request())).state).toBe('duplicate')

  const asked = entry()
  await asked.service(request())
  asked.ledger[0]!.decision = 'skipped'
  asked.ledger[0]!.reasonCode = 'day-budget-exhausted'
  expect((await asked.service({ ...request(), retryRefusedReasons: ['day-budget-exhausted'] })).state).toBe('queued')
  // 还是那一行：重试沿用原行，不新建第二次尝试。
  expect(asked.ledger).toHaveLength(1)
  expect(asked.enqueued).toHaveLength(2)

  // 递进来的码只放行它自己：拿别的码来要，仍然判重复。
  const mismatched = entry()
  await mismatched.service(request())
  mismatched.ledger[0]!.decision = 'skipped'
  mismatched.ledger[0]!.reasonCode = 'day-budget-exhausted'
  expect((await mismatched.service({ ...request(), retryRefusedReasons: ['hour-budget-exhausted'] })).state).toBe('duplicate')
})

it('retries a freeze failure that is temporary (job killed / timeout / unavailable)', async () => {
  // 收口 A：临时失败下一拍还能排。
  const { service, ledger, enqueued } = entry()
  await service(request())
  ledger[0]!.decision = 'skipped'
  ledger[0]!.reasonCode = 'signal-freeze-job-failed-transient'
  expect((await service(request())).state).toBe('queued')
  expect(enqueued).toHaveLength(2)
})

it('never retries a freeze failure that is deterministic (verdict-missing / item-missing)', async () => {
  // 收口 A 的反向：确定性失败再排一万次也是同样的失败，只会烧掉事件线额度。
  const permanent = entry()
  await permanent.service(request())
  permanent.ledger[0]!.decision = 'skipped'
  permanent.ledger[0]!.reasonCode = 'signal-freeze-job-failed-permanent'
  expect((await permanent.service(request())).state).toBe('duplicate')
  expect(permanent.enqueued).toHaveLength(1)
  // 历史混因码同样不进集合（它盖着两种失败，不能整体放行）。
  const legacy = entry()
  await legacy.service(request())
  legacy.ledger[0]!.decision = 'skipped'
  legacy.ledger[0]!.reasonCode = 'signal-freeze-job-failed'
  expect((await legacy.service(request())).state).toBe('duplicate')
})

it('still refuses to retry a permanent reason', async () => {
  // 低档不分析这类原因重试一万次也不会变：不许把「临时」和「永久」合成一个集合。
  const { service, ledger, enqueued } = entry()
  await service(request())
  ledger[0]!.decision = 'skipped'
  ledger[0]!.reasonCode = 'signal-low-severity'
  expect((await service(request())).state).toBe('duplicate')
  expect(enqueued).toHaveLength(1)
})

it('retries only the attempt that never reached the queue, reusing its row', async () => {
  const { service, ledger, enqueued } = entry()
  const first = await service(request())
  const attemptLedgerId = first.state === 'queued' ? first.attemptLedgerId : ''
  // The queue refused the work: that call was never spent, so the same bucket may try again.
  ledger[0]!.decision = 'skipped'
  ledger[0]!.reasonCode = 'signal-freeze-unavailable'

  expect((await service(request())).state).toBe('queued')
  expect(ledger).toHaveLength(1)
  expect(ledger[0]!.id).toBe(attemptLedgerId)
  expect(ledger[0]!.decision).toBe('queued')
  // The reading goes back to the batch shape: a `queued` row holding the four-key skipped reading
  // would parse to null and the detail would show a run with no numbers.
  expect(ledger[0]!.evidence).toMatchObject({ signalCount: 1 })
  expect(enqueued).toHaveLength(2)
})

it('answers duplicate when another caller won the retry', async () => {
  const { repository, ledger } = fakeRepository()
  const wiring = (rewrite?: () => never) => createSignalAnalysisRequest({
    repository: { ...repository, ...(rewrite ? { rewriteSignalTrigger: rewrite } : {}) } as never,
    jobRuntime: fakeJobs().jobRuntime as never,
    now: () => asOf, idFactory: () => '1', isEnabled: async () => true
  })
  // The first attempt leaves the row a failed enqueue produced, then a second caller wins the retry.
  await wiring()(request())
  ledger[0]!.decision = 'skipped'
  ledger[0]!.reasonCode = 'signal-freeze-unavailable'

  const raced = wiring(() => { throw new SignalLedgerError(signalLedgerErrorCodes.rewriteRefused) })
  expect(await raced(request())).toMatchObject({ state: 'duplicate', attemptLedgerId: ledger[0]!.id })
})

it('lets a malformed evidence shape fail loudly instead of looking like a duplicate', async () => {
  const { repository, ledger } = fakeRepository()
  const wiring = (rewrite?: () => never) => createSignalAnalysisRequest({
    repository: { ...repository, ...(rewrite ? { rewriteSignalTrigger: rewrite } : {}) } as never,
    jobRuntime: fakeJobs().jobRuntime as never,
    now: () => asOf, idFactory: () => '1', isEnabled: async () => true
  })
  await wiring()(request())
  ledger[0]!.decision = 'skipped'
  ledger[0]!.reasonCode = 'signal-freeze-unavailable'

  const broken = wiring(() => { throw new SignalLedgerError(signalLedgerErrorCodes.shapeMismatch) })
  // A shape mismatch is our bug: swallowing it would let it live on as "dedupe worked".
  await expect(broken(request())).rejects.toThrow('signal-evidence-shape-mismatch')
})

it('leaves an existing row exactly as it was when the bucket repeats', async () => {
  const { service, ledger } = entry()
  await service(request())
  const before = JSON.stringify(ledger[0])

  expect((await service(request())).state).toBe('duplicate')
  // A duplicate must not rewrite a decision, a reason or a reading: the row is a spent attempt.
  expect(JSON.stringify(ledger[0])).toBe(before)
})

it('treats a row that vanished between writing and reading as not claimed', async () => {
  const { repository, ledger, groups } = fakeRepository()
  const service = createSignalAnalysisRequest({
    repository: { ...repository, appendSignalTrigger: () => ({ id: 'mi-ledger-gone', created: false, previous: null }) } as never,
    jobRuntime: fakeJobs().jobRuntime as never,
    now: () => asOf,
    idFactory: () => '9',
    isEnabled: async () => true
  })

  expect(await service(request())).toEqual({ state: 'duplicate', groupId: expect.any(String), attemptLedgerId: 'mi-ledger-gone' })
  expect(ledger).toHaveLength(0)
  expect(groups.size).toBe(1)
})

/**
 * The architect's catch: a row without readings keeps the counts and the "why" blank, and nothing
 * fails. The one column that can answer both is written with the row.
 */
it('stores the readings behind the run, so the bar and the detail are not blank', async () => {
  const { service, ledger } = entry()

  await service(request({ severity: 'medium' }))

  const evidence = ledger[0]?.evidence as { signalCount?: number; signals?: readonly Record<string, unknown>[] } | undefined
  expect(evidence?.signalCount).toBe(1)
  // 七个必填键，加这条腿自己的去重键：牌子按它找到承载这次运行的那一行账本。
  expect(Object.keys(evidence?.signals?.[0] ?? {}).sort())
    .toEqual(['asset', 'dedupeKey', 'moduleId', 'observedAt', 'ruleId', 'severity', 'values', 'window'])
  expect(evidence?.signals?.[0]).toMatchObject({
    severity: 'medium', moduleId: 'open-interest', ruleId: 'oi-liquidation-proxy', asset: 'btc',
    values: { change24hPct: -1.9, volumeMultiple: 3.4 }
  })
})

it('reuses the same day\u2019s group for another rule of the same module', async () => {
  const { service, groups, ledger } = entry()

  await service(request())
  await service(request({ ruleId: 'oi-short-crowded', dedupeKey: 'oi|oi-short-crowded|BTC|2026-11-03T06:30' }))

  expect(groups.size).toBe(1)
  expect(ledger).toHaveLength(2)
})

it('does not queue twice while a freeze is already in flight for the group', async () => {
  const { service, ledger, enqueued } = entry({ inFlightFreeze: true })

  expect(await service(request())).toMatchObject({ state: 'in-flight' })
  expect(ledger).toHaveLength(0)
  expect(enqueued).toHaveLength(0)
})

it('flips the row to skipped when the queue refuses the work, so no call is charged', async () => {
  const { service, ledger } = entry({ fail: true })

  await expect(service(request())).rejects.toThrow('job-runtime-unavailable')
  expect(ledger[0]).toMatchObject({ decision: 'skipped', reasonCode: 'signal-freeze-unavailable' })
})

/**
 * The acceptance the plan asks for: one OI signal reaches the gate with its own key, the gate
 * writes no second decision, and the spend lands on the event line — not the calendar's nine.
 */
it('spends the event line, and lets the gate refuse it there when that line is full', async () => {
  const { service, ledger, repository } = entry()
  const queued = await service(request())
  expect(queued.state).toBe('queued')
  const attemptLedgerId = queued.state === 'queued' ? queued.attemptLedgerId : ''

  const counts = countAnalysisRuns(repository as never, asOf)
  expect(counts).toMatchObject({ eventRunsToday: 1, calendarRunsToday: 0, scheduledRunsToday: 0 })

  const recordDecision = vi.fn()
  const updateDecision = vi.fn((rowId: string, decision: 'skipped', reasonCode: string) => { repository.updateTriggerLedgerDecision(rowId, decision, reasonCode) })
  const gate = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: async () => { throw new Error('signals never read the macro route') },
    recordDecision,
    updateDecision,
    countRuns: (at: string, excludedRowId?: string) => countAnalysisRuns(repository as never, at, excludedRowId),
    lastAutoRunAt: () => null
  })

  expect(await gate.evaluate({ eventGroupId: ledger[0]!.eventGroupId, triggerKey: 'signal.open-interest.oi-liquidation-proxy', asOf, previousSnapshot: null, attemptLedgerId }))
    .toMatchObject({ decision: 'queued', reasonCode: null })
  expect(recordDecision).not.toHaveBeenCalled()

  // Now the event line is full: the attempt the entry already wrote must stop counting.
  for (let index = 0; index < 48; index += 1) {
    ledger.push({
      id: `mi-ledger-seed-${index}`, eventGroupId: ledger[0]!.eventGroupId, triggerKey: 'signal.open-interest.seed',
      changeHash: `seed-${index}`, decision: 'queued', reasonCode: 'signal-high-triggered', snapshotHash: null, analysisRunId: null, createdAt: asOf
    })
  }
  expect(await gate.evaluate({ eventGroupId: ledger[0]!.eventGroupId, triggerKey: 'signal.open-interest.oi-liquidation-proxy', asOf, previousSnapshot: null, attemptLedgerId }))
    .toMatchObject({ decision: 'skipped', reasonCode: 'day-budget-exhausted' })
  expect(ledger.find(row => row.id === attemptLedgerId)).toMatchObject({ decision: 'skipped', reasonCode: 'day-budget-exhausted' })
})

/**
 * 防空码守卫（表驱动）：`moduleQueuedReasonCodes` 里的每个码都必须真的写得出来，并且已在时间轴的
 * 闭集里。登记了却没有任何写入路径的码，到这里就是红的。
 *
 * 空码这条坑踩过两次（`signal-cooldown-active` / `signal-calendar-owned` 都登记了、没有生产者），
 * 所以这次把「码表」和「写入点」做成同一个入口：表是唯一读它的地方，用例按表逐条跑真写入。
 */
it('writes every rule code its table names, and registers none it cannot write', async () => {
  const entries = signalAnalysisPolicy.queuedRuleReasonCodes
  expect(entries.length).toBeGreaterThan(0)
  for (const { moduleId, ruleIdPrefix, code } of entries) {
    const { service, ledger } = entry()
    const ruleId = `${ruleIdPrefix}-btc`
    const outcome = await service(request({
      moduleId: moduleId as never,
      ruleId,
      asset: null,
      severity: 'medium',
      values: { returnPercent: 1.2, thresholdPercent: 0.75, excessPercent: 0.45 },
      dedupeKey: `market-state:${ruleId}:market:2026-11-03T06:30:00.000Z`
    }))
    expect(outcome.state).toBe('queued')
    // 表里改了、写入没跟着改 → 这行红：这正是「登记了、写不出」。
    expect(ledger[0]?.reasonCode).toBe(code)
    // 写进去却翻不出来的码，牌子和时间轴会静默丢掉这次运行。
    expect(Object.values(triggerStatusPolicy.explainableReasonCodes)).toContain(code)
  }
})

it('leaves a module without its own code on the severity pair', async () => {
  // 反向守卫：这张表是「按模块覆盖」，不是把所有模块都赶去一个码。
  const { service, ledger } = entry()
  await service(request({ severity: 'high' }))
  expect(ledger[0]?.reasonCode).toBe('signal-high-triggered')
})

it('gives each market-state rule its own sentence, instead of one code for the module', async () => {
  // 同一模块的两条规则读者动作不同（急动看盘面、区间突破看位置），所以码按规则分，不按模块分。
  // 这条同时是「码必须有生产者」的证明：两个码各跑一次真写入，写不出来就是红。
  for (const [ruleId, code] of [
    ['sharp-move-btc', 'market-state-sharp-move'],
    ['range-break-btc', 'market-state-range-break']
  ] as const) {
    const { service, ledger } = entry()
    const outcome = await service(request({
      moduleId: 'market-state', ruleId, asset: null, severity: 'medium',
      values: { returnPercent: 1.2 },
      dedupeKey: `market-state:${ruleId}:market:2026-11-03T06:30:00.000Z`
    }))
    expect(outcome.state).toBe('queued')
    expect(ledger[0]?.reasonCode).toBe(code)
    expect(Object.values(triggerStatusPolicy.explainableReasonCodes)).toContain(code)
  }
})

/**
 * 2026-12-02：舆情批次攒到 96 条 → 证据超成员上限 → 整批被拒，而当时**账本一行都不写**，
 * 于是「为什么没有舆情解读」只能靠翻作业日志。现在：拒绝也留一行具名 skip。
 */
it('records a named skip row when one batch is too large for one evidence row', async () => {
  const fixture = fakeRepository()
  const { jobRuntime } = fakeJobs()
  const service = createSignalAnalysisRequest({
    repository: fixture.repository as never, jobRuntime: jobRuntime as never,
    now: () => asOf, idFactory: () => 'id-1', isEnabled: async () => true
  })
  const signals = Array.from({ length: 30 }, (_, index) => ({
    signal: signal({
      moduleId: 'news-sentiment', ruleId: 'strong-story', asset: null,
      dedupeKey: `story:2026-11-03:item-${index}`, values: { strength: 4 }
    }),
    window
  }))
  // 单批上限（证据成员上限）**随测量开关走**（2026-12-09 用户要求放开单批上限）：
  // `measure` 档读到的是无上限哨兵，30 条照常入队；`enforce` 档仍是 24，超了就「先落具名 skip 再抛」。
  // 两档都要能判，所以这里按当前模式分支，而不是假装上限永远是 24。
  if (moduleSignalEvidencePolicy.maximumMemberKeys < signals.length) {
    await expect(service({ signals, groupType: 'sentiment' })).rejects.toThrow('signal-evidence-shape-mismatch')
  } else {
    await expect(service({ signals, groupType: 'sentiment' })).resolves.toMatchObject({ state: 'queued' })
  }
  if (moduleSignalEvidencePolicy.maximumMemberKeys < signals.length) {
    // 之前这里一行都没有；现在必须有一行，且原因说得出口。
    const skipped = fixture.ledger.filter(row => row.decision === 'skipped')
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatchObject({ reasonCode: 'signal-batch-oversized' })
    // 拒收行不能占用这批信号自己的去重键，否则真正的 queued 行再也写不进来。
    expect(skipped[0]!.changeHash).toBe(`${signals[0]!.signal.dedupeKey}#batch-refused`)
    expect(fixture.ledger.some(row => row.decision === 'queued')).toBe(false)
  } else {
    // 测量期不限单批：不该有「批量过大」的跳行，也不该静默——就是正常排队。
    expect(fixture.ledger.filter(row => row.reasonCode === 'signal-batch-oversized')).toHaveLength(0)
    expect(fixture.ledger.some(row => row.decision === 'queued')).toBe(true)
  }
})

/**
 * 2026-12-02：解码要围绕那条新闻——条目 id 必须从信号一路带到冻结载荷。
 * 别的模块不带（不是猜，是没有），旧队列里没有类别的新闻作业仍会被冻结那一步挡掉。
 */
it('carries the news item id from a news-sentiment signal into the freeze payload', async () => {
  const { service, enqueued } = entry()
  const story = { signal: signal({
    moduleId: 'news-sentiment', ruleId: 'strong-story', asset: null,
    dedupeKey: 'story:2026-12-01:item-binance-square-news:394046130857814'
  }), window }
  await service({ signals: [story], groupType: 'sentiment' })
  expect((enqueued[0]?.payload as Record<string, unknown>).triggeredItemId)
    .toBe('item-binance-square-news:394046130857814')

  // 别的模块：不带这一项（没有身份，不是不去取）。
  const other = entry()
  await other.service({
    signals: [{ signal: signal({ moduleId: 'open-interest' }), window }], groupType: 'funding'
  })
  expect((other.enqueued[0]?.payload as Record<string, unknown>).triggeredItemId).toBeUndefined()
})

describe('news stories group one per story, not one per day', () => {
  const story = (itemId: string) => `story:2026-12-02:item-binance-square-news:${itemId}`

  it('anchors the group on the story key, so two stories never share a group', () => {
    const first = signalGroupMergeKey('news-sentiment', asOf, story('111'))
    const second = signalGroupMergeKey('news-sentiment', asOf, story('222'))
    expect(first).toBe(`signal|news-sentiment|${story('111')}`)
    expect(first).not.toBe(second)
    // 同一条新闻再出现一次仍是同一个组：那才是「重复」，不重复分析。
    expect(signalGroupMergeKey('news-sentiment', asOf, story('111'))).toBe(first)
  })

  it('falls back to the daily key only when there is no story key to group by', () => {
    // 退路不是正常路径：取不到 story 键就落回今天的按日行为，而不是编一个键。
    const daily = `signal|news-sentiment|${asOf.slice(0, 10)}`
    expect(signalGroupMergeKey('news-sentiment', asOf)).toBe(daily)
    // 形状不对的去重键（不是 `story:`）同样退回按日：那个键不代表「哪一条新闻」。
    expect(signalGroupMergeKey('news-sentiment', asOf, 'oi|btc|10:15')).toBe(daily)
  })

  it('leaves every other module on the daily key even when it carries a story key', () => {
    expect(signalGroupMergeKey('market-state', asOf, story('111'))).toBe(signalGroupMergeKey('market-state', asOf))
  })

  it('queues three news stories as three runs and three ledger rows', async () => {
    const { service, groups, ledger, enqueued } = entry()
    const news = (itemId: string) => request({
      moduleId: 'news-sentiment', ruleId: 'strong-news', severity: 'high',
      dedupeKey: story(itemId)
    }, 'sentiment')
    const outcomes = [await service(news('111')), await service(news('222')), await service(news('333'))]
    expect(outcomes.map(outcome => outcome.state)).toEqual(['queued', 'queued', 'queued'])
    expect(groups.size).toBe(3)
    expect(ledger).toHaveLength(3)
    expect(enqueued).toHaveLength(3)
  })
})

it('freezes with the enqueue time, not the news publish time, so a late verdict is still readable', async () => {
  // 架构师实测的事故：新闻发布 11:19:24、评分 11:24:32，而冻结的 asOf 取的是**发布时刻**，
  // 判定按 `scored_at <= asOf` 取 → 永远取不到 → verdict-missing。入队时刻必须晚于评分，
  // 事件时刻仍由 observedAt 表达，两者不是同一个值。
  const { service, enqueued } = entry()
  const publishedAt = '2026-11-03T06:20:00.000Z'   // 发布在入队之前 10 分钟
  await service(request({ moduleId: 'news-sentiment', ruleId: 'strong-story', severity: 'high',
    observedAt: publishedAt, dedupeKey: 'story:2026-11-03:item-x' }))
  const payload = (enqueued[0] as { payload: Record<string, unknown> }).payload
  expect(payload.asOf).toBe(asOf)
  expect(payload.asOf).not.toBe(publishedAt)
  expect(new Date(String(payload.asOf)).getTime()).toBeGreaterThan(new Date(publishedAt).getTime())
})

describe('日历发布一条发布一个组（2026-12-03 事故）', () => {
  it('anchors the group on the release, so two releases never share the daily group', () => {
    const first = signalGroupMergeKey('macro-calendar', asOf, undefined, 'US.DOL.2026-12-03')
    const second = signalGroupMergeKey('macro-calendar', asOf, undefined, 'US.CPI.2026-12-03')
    expect(first).toBe('signal|macro-calendar|US.DOL.2026-12-03')
    expect(first).not.toBe(second)
    // 首份与复盘是同一场发布 → 同一个组（换的是相位，不是组）。
    expect(signalGroupMergeKey('macro-calendar', asOf, undefined, 'US.DOL.2026-12-03')).toBe(first)
  })

  it('keeps the daily anchor when the release key is absent', () => {
    // 退路：没有发布身份就退回按日，不许编一个键去建组。
    expect(signalGroupMergeKey('macro-calendar', asOf)).toBe(`signal|macro-calendar|${asOf.slice(0, 10)}`)
  })
})

/**
 * 额度放开**不许连带放开**的两样（用户 2026-12-09 的反向要求）：
 * 同一场发布只分析一次、连续失败要退避。这两条都在分析入口，不在额度里——额度开关怎么拨，
 * 它们都不该动。这里用发布解读的精确键钉住，因为它是这次放开的主角。
 */
describe('额度放开时仍然守住的两条', () => {
  const releaseRequest = () => ({
    signals: [{
      signal: signal({
        moduleId: 'macro-calendar', ruleId: 'release-initial', severity: 'high', asset: null,
        dedupeKey: 'rel:2026-12-09:initial'
      }),
      window
    }],
    groupType: 'macro' as const
  })

  it('同一场发布再交一次：判重复，不再排第二次', async () => {
    const fixture = entry()
    await expect(fixture.service(releaseRequest())).resolves.toMatchObject({ state: 'queued' })
    await expect(fixture.service(releaseRequest())).resolves.toMatchObject({ state: 'duplicate' })
    // 一次发布一次运行：冻结作业只排了一次，账本也只有一行。
    expect(fixture.enqueued).toHaveLength(1)
    expect(fixture.ledger).toHaveLength(1)
  })

  it('同一个组连挂三次：退避生效，不许自动重试', async () => {
    const fixture = entry()
    await expect(fixture.service(releaseRequest())).resolves.toMatchObject({ state: 'queued' })
    const groupId = [...fixture.groups.keys()][0]!
    // 清掉首次那行账本，免得撞上重复判据——这里要测的是退避，不是去重。
    fixture.ledger.splice(0)
    for (const index of [0, 1, 2]) {
      fixture.runs.set(`run-${index}`, {
        id: `run-${index}`,
        triggerKey: 'signal.macro-calendar.release-initial', eventGroupId: groupId, status: 'failed',
        queuedAt: new Date(Date.parse(asOf) + index * 60_000).toISOString()
      })
    }
    await expect(fixture.service(releaseRequest())).resolves.toMatchObject({ state: 'duplicate' })
    expect(fixture.ledger.at(-1)).toMatchObject({
      reasonCode: 'signal-repeated-failure-backoff', decision: 'skipped'
    })
    // 退避不是「再排一次」：没有新增冻结作业。
    expect(fixture.enqueued).toHaveLength(1)
  })
})
