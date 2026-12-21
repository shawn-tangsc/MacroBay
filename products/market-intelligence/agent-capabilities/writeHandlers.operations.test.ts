import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

import { createAgentChangeLog, type AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import type { MacroCalendarSettingsProviderId } from '@capabilities/event-watch'
import type { MacroCalendarWriteOps as MacroCalendarOps } from '@capabilities/event-watch'

const fixture = vi.hoisted(() => ({
  profiles: [
    {
      profileId: 'profile-1',
      sourceId: 'coingecko-trending',
      enabled: true,
      collectionPreset: 'balanced',
      scopePolicy: 'all',
      rawArchiveEnabled: false,
      retentionMode: 'balanced',
      autoReplayAfterParserUpgrade: false,
      updatedAt: '2026-10-01T00:00:00.000Z'
    }
  ],
  settings: {
    autoTranslateEnabled: false,
    targetLocale: 'follow-app',
    providerId: undefined as string | undefined,
    modelId: undefined as string | undefined,
    translateTitle: false,
    translateSummary: false,
    translateEvidenceExcerpt: false,
    updatedAt: '2026-10-01T00:00:00.000Z'
  },
  saveSettingsCalls: [] as unknown[],
  queueMissingCalls: [] as unknown[],
  retryFailedCalls: [] as unknown[],
  calendar: {
    saveProviderProfile: [] as unknown[],
    runProviderNow: [] as unknown[],
    testProviderConnection: [] as unknown[],
    setReleaseTime: [] as unknown[],
    clearReleaseTime: [] as unknown[],
    refreshBlsEmployment: [] as unknown[],
    refreshFedFomc: [] as unknown[],
    syncBlsSchedule: [] as unknown[],
    previewManualIcs: [] as unknown[],
    importManualIcs: [] as unknown[]
  },
  calendarState: {
    providers: {} as Record<string, boolean>,
    releaseTimes: {} as Record<string, { scheduledAt: string; scheduledDate: string }>,
    failReadAfterExecute: false
  },
  crossAssetConfiguration: { state: 'configured' as const, enabled: true },
  crossAsset: {
    acquire: [] as unknown[],
    renew: [] as unknown[],
    release: [] as unknown[],
    refresh: [] as unknown[],
    testInterface: [] as unknown[],
    cancelInterfaceTest: [] as unknown[]
  }
}))

/** The composition root builds the module once; the handler reads the instance from its deps. */
const injectedModule = {
    sourcesService: {
      listDefinitions: () => [],
      listProfiles: async () => fixture.profiles.map((profile) => ({ ...profile }))
    },
    translationService: {
      getSettings: async () => ({
        ...fixture.settings,
        resolvedTargetLocale: 'zh-CN',
      }),
      saveSettings: async (patch: Record<string, unknown>) => {
        fixture.saveSettingsCalls.push(patch)
        fixture.settings = { ...fixture.settings, ...patch }
        return { ...fixture.settings, resolvedTargetLocale: 'zh-CN' }
      },
      queueMissing: async (input: Record<string, unknown>) => {
        fixture.queueMissingCalls.push(input)
        return { queuedAt: '2026-10-02T00:00:00.000Z', queuedCount: 1, reason: input.reason }
      },
      retryFailed: async (input: Record<string, unknown>) => {
        fixture.retryFailedCalls.push(input)
        return { queuedAt: '2026-10-02T00:00:00.000Z', queuedCount: 1, reason: 'retry-failed' }
      }
    }
  }

vi.mock('../ipc/registerIntelligenceIpc', () => ({
  getIntelligenceService: () => ({
    retryItemAssessment: async () => ({ assessmentCount: 0, failedCount: 0 })
  })
}))

const { registerIntelligenceAgentToolHandlers } = await import('./handlerRegistry')
const { configureEventWatchIpc, handleOperateMacroCalendarTool } = await import('@capabilities/event-watch')
const { handleConfigureCrossAssetInterfaceTool, setConfigureCrossAssetWriteToolDeps } = await import('@capabilities/market-watch')
const { handleConfigureTranslationTool, setDataSourcesToolPorts } = await import('@capabilities/data-sources')
const { ProductToolGuardError } = await import('@platform/ai/product-tools/capabilityTypes')

const jobRuntime = {} as JobRuntime

type LogEntry = { level: string; message: string }

let changeLog: AgentChangeLog | undefined
let dataDir: string
let context: {
  toolCallId: string
  productId: string
  toolName: string
  schemaVersion: number
  agentId: string
  agentSessionId: string
  signal: AbortSignal
  log: (entry: LogEntry) => Promise<void>
}

function resetFixtures(): void {
  for (const calls of Object.values(fixture.calendar)) calls.length = 0
  for (const calls of Object.values(fixture.crossAsset)) calls.length = 0
  fixture.calendarState = { providers: {}, releaseTimes: {}, failReadAfterExecute: false }
  fixture.crossAssetConfiguration = { state: 'configured', enabled: true }
  fixture.saveSettingsCalls.length = 0
  fixture.queueMissingCalls.length = 0
  fixture.retryFailedCalls.length = 0
  fixture.settings = {
    autoTranslateEnabled: false,
    targetLocale: 'follow-app',
    providerId: undefined,
    modelId: undefined,
    translateTitle: false,
    translateSummary: false,
    translateEvidenceExcerpt: false,
    updatedAt: '2026-10-01T00:00:00.000Z'
  }
}

beforeEach(() => {
  resetFixtures()
  dataDir = mkdtempSync(join(tmpdir(), 'mi-agent-operations-'))
  changeLog = createAgentChangeLog(join(dataDir, 'agent-change-log.sqlite'))
  context = {
    toolCallId: 'tool-call-2',
    productId: 'market-intelligence',
    toolName: 'test',
    schemaVersion: 1,
    agentId: 'crypto-market-analyst',
    agentSessionId: 'session-2',
    signal: new AbortController().signal,
    log: async () => undefined
  }
})

afterEach(() => {
  setConfigureCrossAssetWriteToolDeps(undefined)
  try {
    changeLog?.close()
  } catch {
    // Already closed by a test that forced an audit failure.
  }
  rmSync(dataDir, { recursive: true, force: true })
})

// 按真实签名标注：夹具的每个状态字面量都要落进结果联合，不能靠推断放宽成 string。
const macroCalendarOps: MacroCalendarOps = {
  saveProviderProfile: async (input: { providerId: MacroCalendarSettingsProviderId; enabled: boolean }) => {
    fixture.calendar.saveProviderProfile.push(input)
    fixture.calendarState.providers[input.providerId] = input.enabled
    return { state: 'saved', provider: { providerId: input.providerId, enabled: input.enabled, scheduleHealth: 'healthy', consecutiveFailures: 0 } }
  },
  runProviderNow: async (providerId: unknown) => {
    fixture.calendar.runProviderNow.push(providerId)
    return { state: 'completed', providerId: 'macro-calendar-fed', outcome: 'succeeded' }
  },
  testProviderConnection: async (providerId: unknown) => {
    fixture.calendar.testProviderConnection.push(providerId)
    return { state: 'succeeded' }
  },
  setReleaseTime: async (input: { eventKey: string; scheduledAt: string; scheduledDate: string }) => {
    fixture.calendar.setReleaseTime.push(input)
    fixture.calendarState.releaseTimes[input.eventKey] = {
      scheduledAt: input.scheduledAt,
      scheduledDate: input.scheduledDate
    }
    return { state: 'saved', scheduledAt: input.scheduledAt, scheduledDate: input.scheduledDate }
  },
  clearReleaseTime: async (eventKey: string) => {
    fixture.calendar.clearReleaseTime.push(eventKey)
    delete fixture.calendarState.releaseTimes[eventKey]
    return { state: 'cleared' }
  },
  refreshBlsEmployment: async (input: unknown) => {
    fixture.calendar.refreshBlsEmployment.push(input)
    return { state: 'updated' }
  },
  refreshFedFomc: async (input: unknown) => {
    fixture.calendar.refreshFedFomc.push(input)
    return { state: 'unchanged' }
  },
  syncBlsSchedule: async (input: unknown) => {
    fixture.calendar.syncBlsSchedule.push(input)
    return { state: 'completed', schedule: 'updated', values: { cpi: 'updated', employment: 'current' } }
  },
  previewManualIcs: async (input: unknown) => {
    fixture.calendar.previewManualIcs.push(input)
    return {
      state: 'ready',
      totalEvents: 1,
      supportedReleaseGroups: 1,
      generatedEvents: 1,
      unsupportedEvents: 0,
      insertedCount: 1,
      rescheduledCount: 0,
      unchangedCount: 0
    }
  },
  importManualIcs: async (input: unknown) => {
    fixture.calendar.importManualIcs.push(input)
    return {
      state: 'imported',
      totalEvents: 1,
      supportedReleaseGroups: 1,
      generatedEvents: 1,
      unsupportedEvents: 0,
      insertedCount: 1,
      rescheduledCount: 0,
      unchangedCount: 0
    }
  },
  readConfiguration: async () => {
    if (fixture.calendarState.failReadAfterExecute) {
      fixture.calendarState.failReadAfterExecute = false
      throw new Error('post-state read failed')
    }
    return {
      providers: { ...fixture.calendarState.providers },
      releaseTimes: Object.fromEntries(
        Object.entries(fixture.calendarState.releaseTimes).map(([eventKey, value]) => [eventKey, { ...value }])
      )
    }
  },
  readProviderState: async (providerId: string) =>
    Object.hasOwn(fixture.calendarState.providers, providerId)
      ? fixture.calendarState.providers[providerId] === true
      : null,
  readReleaseTime: async (eventKey: string) => fixture.calendarState.releaseTimes[eventKey] ?? null
}

const crossAssetOps = {
  acquire: async () => {
    fixture.crossAsset.acquire.push({})
    return { state: 'active', leaseId: 'lease-1', expiresAt: 1_800_000_000_000 }
  },
  renew: async (leaseId: string) => {
    fixture.crossAsset.renew.push(leaseId)
    return { state: 'active', leaseId, expiresAt: 1_800_000_000_000 }
  },
  release: async (leaseId: string) => {
    fixture.crossAsset.release.push(leaseId)
    return { state: 'released' }
  },
  refresh: async (leaseId: string) => {
    fixture.crossAsset.refresh.push(leaseId)
    return { state: 'active', leaseId, expiresAt: 1_800_000_000_000 }
  },
  testInterface: async () => {
    fixture.crossAsset.testInterface.push({})
    return { state: 'passed', assets: { index: { rest: true, ws: true } }, testedAt: 1 }
  },
  cancelInterfaceTest: async () => {
    fixture.crossAsset.cancelInterfaceTest.push({})
    return { state: 'cancelled' }
  },
  readConfiguration: async () => ({ ...fixture.crossAssetConfiguration }),
  readLeaseState: async () => 'none' as const
}

function registrations(): Map<string, ProductAgentToolHandlerRegistration> {
  setDataSourcesToolPorts({
    translationService: injectedModule.translationService as never,
    audit: { openChangeLog: () => changeLog! }
  })
  const collected = new Map<string, ProductAgentToolHandlerRegistration>()
  configureEventWatchIpc({
    productId: 'market-intelligence',
    dataDir,
    getAppLanguage: async () => 'zh-CN',
    macroCalendarOps,
    changeLog: () => changeLog!
  })
  // 跨资产写工具已由能力运行时按统一端口绑定；测试直接绑同一份夹具端口。
  setConfigureCrossAssetWriteToolDeps({
    crossAssetOps,
    openChangeLog: () => changeLog!
  })
  registerIntelligenceAgentToolHandlers(
    (registration) => collected.set(registration.handlerId, registration),
    { jobRuntime, intelligenceModule: injectedModule as never, changeLog, macroCalendarOps, crossAssetOps }
  )
  return collected
}

function handler(id: string) {
  const registration = registrations().get(`market-intelligence.${id}`)
  // 日历写工具已由能力 manifest 声明（生成 capabilityTools 注册）；装配函数在这里绑好端口，
  // 测试直接调到能力导出的平台签名 handler，沿用同一组断言。
  if (id === 'operate-macro-calendar') return handleOperateMacroCalendarTool
  if (id === 'configure-cross-asset-interface') return handleConfigureCrossAssetInterfaceTool
  if (id === 'configure-translation') return handleConfigureTranslationTool
  if (!registration) throw new Error(`Missing handler: ${id}`)
  return registration.handle
}

describe('macro calendar write handlers', () => {
  it('records the enabled flag transition for a provider profile change', async () => {
    fixture.calendarState.providers['macro-calendar-fed'] = false

    const result = (await handler('operate-macro-calendar')(
      { action: 'save-provider-profile', providerId: 'macro-calendar-fed', enabled: true },
      context
    )) as {
      state: string
      revisionBefore: string
      revisionAfter: string
      changed: Record<string, { before: unknown; after: unknown }>
    }

    expect(fixture.calendar.saveProviderProfile).toEqual([
      { providerId: 'macro-calendar-fed', enabled: true }
    ])
    expect(result.state).toBe('saved')
    expect(result.changed).toEqual({ enabled: { before: false, after: true } })
    expect(result.revisionBefore).not.toBe(result.revisionAfter)
    const rows = changeLog!.listRecent({})
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      domain: 'calendar',
      action: 'save-provider-profile',
      sourceId: 'macro-calendar-fed',
      before: { enabled: false },
      after: { enabled: true },
      outcome: 'applied',
      configurationChanged: true
    })
    expect(rows[0]!.changeSummary).toContain('enabled false -> true')
  })

  it('records release time before and after for set and clear', async () => {
    const setResult = (await handler('operate-macro-calendar')(
      {
        action: 'set-release-time',
        eventKey: 'US.CPI.RELEASE.2026-M09',
        scheduledAt: '2026-09-10T12:30:00.000Z',
        scheduledDate: '2026-09-10'
      },
      context
    )) as {
      revisionBefore: string
      revisionAfter: string
      changed: Record<string, { before: unknown; after: unknown }>
    }

    expect(fixture.calendar.setReleaseTime).toEqual([
      {
        eventKey: 'US.CPI.RELEASE.2026-M09',
        scheduledAt: '2026-09-10T12:30:00.000Z',
        scheduledDate: '2026-09-10'
      }
    ])
    expect(setResult.changed).toEqual({
      releaseTime: { before: null, after: '2026-09-10T12:30:00.000Z' },
      releaseDate: { before: null, after: '2026-09-10' }
    })
    expect(setResult.revisionBefore).not.toBe(setResult.revisionAfter)

    const setRow = changeLog!.listRecent({})[0]!
    expect(setRow.changeSummary).toContain('releaseTime null -> 2026-09-10T12:30:00.000Z')
    expect(setRow.before).toEqual({ releaseTime: null, releaseDate: null })
    expect(setRow.after).toEqual({
      releaseTime: '2026-09-10T12:30:00.000Z',
      releaseDate: '2026-09-10'
    })

    const clearResult = (await handler('operate-macro-calendar')(
      { action: 'clear-release-time', eventKey: 'US.CPI.RELEASE.2026-M09' },
      context
    )) as { revisionBefore: string; revisionAfter: string; changed: Record<string, unknown> }

    expect(fixture.calendar.clearReleaseTime).toEqual(['US.CPI.RELEASE.2026-M09'])
    expect(clearResult.changed).toEqual({
      releaseTime: { before: '2026-09-10T12:30:00.000Z', after: null },
      releaseDate: { before: '2026-09-10', after: null }
    })
    expect(clearResult.revisionAfter).toBe(setResult.revisionBefore)
  })

  it('records the real pre-import counts from the preview instead of an empty diff', async () => {
    const result = (await handler('operate-macro-calendar')(
      { action: 'import-manual-ics', body: 'BEGIN:VCALENDAR', truncated: true },
      context
    )) as { revisionBefore: string; revisionAfter: string; changed: Record<string, { before: unknown; after: unknown }> }

    expect(result.changed).toEqual({
      import: {
        before: {
          state: 'ready',
          totalEvents: 1,
          supportedReleaseGroups: 1,
          generatedEvents: 1,
          unsupportedEvents: 0,
          insertedCount: 1,
          rescheduledCount: 0,
          unchangedCount: 0
        },
        after: {
          state: 'imported',
          totalEvents: 1,
          supportedReleaseGroups: 1,
          generatedEvents: 1,
          unsupportedEvents: 0,
          insertedCount: 1,
          rescheduledCount: 0,
          unchangedCount: 0
        }
      }
    })
    const rows = changeLog!.listRecent({})
    expect(rows[0]!.before).toMatchObject({ import: { state: 'ready', totalEvents: 1 } })
    expect(rows[0]!.after).toMatchObject({ import: { state: 'imported', insertedCount: 1 } })
    expect(rows[0]!.changeSummary).not.toContain('no configuration change')
  })

  it('records before-not-observable when the pre-import read cannot answer', async () => {
    const originalPreview = macroCalendarOps.previewManualIcs
    macroCalendarOps.previewManualIcs = async () => {
      throw new Error('preview unavailable')
    }

    try {
      await handler('operate-macro-calendar')(
        { action: 'import-manual-ics', body: 'BEGIN:VCALENDAR', truncated: true },
        context
      )
    } finally {
      macroCalendarOps.previewManualIcs = originalPreview
    }

    expect(fixture.calendar.importManualIcs).toHaveLength(1)
    const [row] = changeLog!.listRecent({})
    expect(row!.before).toEqual({ import: null, reason: 'before-not-observable' })
    expect(row!.after).toMatchObject({ import: { state: 'imported', insertedCount: 1 } })
    expect(row!.changeSummary).toContain('before-not-observable')
  })

  it('distinguishes an observed empty calendar from an unrecorded before-state', async () => {
    const originalPreview = macroCalendarOps.previewManualIcs
    macroCalendarOps.previewManualIcs = async () => ({
      state: 'ready',
      totalEvents: 0,
      supportedReleaseGroups: 0,
      generatedEvents: 0,
      unsupportedEvents: 0,
      insertedCount: 0,
      rescheduledCount: 0,
      unchangedCount: 0
    })

    try {
      await handler('operate-macro-calendar')(
        { action: 'import-manual-ics', body: 'BEGIN:VCALENDAR', truncated: true },
        context
      )
    } finally {
      macroCalendarOps.previewManualIcs = originalPreview
    }

    const [row] = changeLog!.listRecent({})
    expect(row!.before).toMatchObject({ import: { state: 'ready', totalEvents: 0 } })
    expect(row!.changeSummary).toContain('totalEvents=0')
    expect(row!.changeSummary).not.toContain('before-not-observable')
  })

  it('keeps the successful business result and audits a failed post-state read', async () => {
    fixture.calendarState.providers['macro-calendar-fed'] = false
    const saveProviderProfile = macroCalendarOps.saveProviderProfile
    macroCalendarOps.saveProviderProfile = async (input) => {
      const saved = await saveProviderProfile(input)
      fixture.calendarState.failReadAfterExecute = true
      return saved
    }

    const result = (await handler('operate-macro-calendar')(
      { action: 'save-provider-profile', providerId: 'macro-calendar-fed', enabled: true },
      context
    )) as {
      state: string
      auditFailed?: boolean
      changed: Record<string, unknown>
      revisionBefore: string
      revisionAfter: string
    }

    expect(result.state).toBe('saved')
    expect(result.auditFailed).toBe(true)
    expect(result.changed).toEqual({})
    expect(result.revisionAfter).toBe(result.revisionBefore)
    expect(fixture.calendar.saveProviderProfile).toHaveLength(1)

    const rows = changeLog!.listRecent({})
    expect(rows).toHaveLength(1)
    expect(rows[0]!.after).toBeNull()
    expect(rows[0]!.changeSummary).toContain('post-state could not be read')
  })

  it('runs a provider and tests its connection without configuration change', async () => {
    const run = (await handler('operate-macro-calendar')(
      { action: 'run-provider-now', providerId: 'macro-calendar-fed' },
      context
    )) as { revisionBefore: string; revisionAfter: string }
    await handler('operate-macro-calendar')(
      { action: 'test-provider-connection', providerId: 'macro-calendar-fed' },
      context
    )

    expect(fixture.calendar.runProviderNow).toEqual(['macro-calendar-fed'])
    expect(fixture.calendar.testProviderConnection).toEqual(['macro-calendar-fed'])
    expect(run.revisionBefore).toBe(run.revisionAfter)
    const rows = changeLog!.listRecent({})
    expect(rows).toHaveLength(2)
    expect(rows[0]!.changeSummary).toContain('no configuration change')
    expect(rows.map((row) => [row.action, row.outcome, row.configurationChanged])).toEqual([
      ['test-provider-connection', 'unchanged', false],
      ['run-provider-now', 'unchanged', false]
    ])
  })

  it('records a rejected write as rejected instead of a no-op', async () => {
    const original = macroCalendarOps.setReleaseTime
    macroCalendarOps.setReleaseTime = async () => ({ state: 'rejected' })

    try {
      const result = (await handler('operate-macro-calendar')(
        {
          action: 'set-release-time',
          eventKey: 'US.CPI.RELEASE.2026-M09',
          scheduledAt: '2026-09-10T12:30:00.000Z',
          scheduledDate: '2026-09-10'
        },
        context
      )) as { state: string; changed: Record<string, unknown> }

      expect(result.state).toBe('rejected')
      expect(result.changed).toEqual({})
      const [row] = changeLog!.listRecent({})
      expect(row).toMatchObject({
        action: 'set-release-time',
        outcome: 'rejected',
        configurationChanged: false,
        before: { releaseTime: null, releaseDate: null }
      })
      expect(row!.changeSummary).toContain('rejected')
    } finally {
      macroCalendarOps.setReleaseTime = original
    }
  })

  it('records a failed provider action as failed', async () => {
    const original = macroCalendarOps.testProviderConnection
    macroCalendarOps.testProviderConnection = async () => ({
      state: 'failed',
      failureCode: 'transport-unavailable'
    })

    try {
      const result = (await handler('operate-macro-calendar')(
        { action: 'test-provider-connection', providerId: 'macro-calendar-fed' },
        context
      )) as { state: string }

      expect(result.state).toBe('failed')
      const [row] = changeLog!.listRecent({})
      expect(row).toMatchObject({
        action: 'test-provider-connection',
        outcome: 'failed',
        configurationChanged: false
      })
      expect(row!.changeSummary).toContain('failed')
    } finally {
      macroCalendarOps.testProviderConnection = original
    }
  })

  it('injects confirmed for the refresh actions after the overwrite acknowledgement', async () => {
    await handler('operate-macro-calendar')(
      {
        action: 'refresh-bls-employment',
        eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09',
        acknowledgeOverwrite: true
      },
      context
    )
    await handler('operate-macro-calendar')(
      {
        action: 'refresh-fed-fomc',
        eventKey: 'US.FOMC.2026-09-16',
        acknowledgeOverwrite: true
      },
      context
    )

    expect(fixture.calendar.refreshBlsEmployment).toEqual([
      { eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09', confirmed: true }
    ])
    expect(fixture.calendar.refreshFedFomc).toEqual([
      { eventKey: 'US.FOMC.2026-09-16', confirmed: true }
    ])
  })

  it('does not reach the facade when the overwrite acknowledgement is missing', async () => {
    const error = await handler('operate-macro-calendar')(
      { action: 'refresh-bls-employment', eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09' },
      context
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as InstanceType<typeof ProductToolGuardError>).code).toBe('missing-property')
    expect(fixture.calendar.refreshBlsEmployment).toHaveLength(0)
  })

  it('rejects a model-supplied confirmed flag before the facade sees it', async () => {
    const error = await handler('operate-macro-calendar')(
      {
        action: 'refresh-bls-employment',
        eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09',
        acknowledgeOverwrite: true,
        confirmed: true
      },
      context
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as InstanceType<typeof ProductToolGuardError>).code).toBe('unexpected-property')
    expect(fixture.calendar.refreshBlsEmployment).toHaveLength(0)
  })

  it('syncs the BLS schedule and previews/imports manual ICS bodies', async () => {
    await handler('operate-macro-calendar')({ action: 'sync-bls-schedule', year: '2026' }, context)
    await handler('operate-macro-calendar')(
      { action: 'preview-manual-ics', body: 'BEGIN:VCALENDAR', truncated: false },
      context
    )
    await handler('operate-macro-calendar')(
      { action: 'import-manual-ics', body: 'BEGIN:VCALENDAR', truncated: true },
      context
    )

    expect(fixture.calendar.syncBlsSchedule).toEqual([{ year: '2026' }])
    expect(fixture.calendar.previewManualIcs).toEqual([
      { body: 'BEGIN:VCALENDAR', truncated: false },
      // The import reads its own before-state through the same preview.
      { body: 'BEGIN:VCALENDAR', truncated: true }
    ])
    expect(fixture.calendar.importManualIcs).toEqual([{ body: 'BEGIN:VCALENDAR', truncated: true }])
  })
})

describe('translation write handlers', () => {
  it('saves only the settings the caller supplied and moves the translation revision', async () => {
    const result = (await handler('configure-translation')(
      {
        action: 'save-settings',
        autoTranslateEnabled: true,
        targetLocale: 'zh-CN',
        translateTitle: true
      },
      context
    )) as { revisionBefore: string; revisionAfter: string }

    expect(fixture.saveSettingsCalls).toEqual([
      { autoTranslateEnabled: true, targetLocale: 'zh-CN', translateTitle: true }
    ])
    expect(result.revisionBefore).not.toBe(result.revisionAfter)
    const rows = changeLog!.listRecent({})
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ domain: 'translation', action: 'save-settings' })
    expect(rows[0]!.before).toMatchObject({ autoTranslateEnabled: false })
    expect(rows[0]!.after).toMatchObject({ autoTranslateEnabled: true })
  })

  it('queues missing items with the manual-selection reason without moving the translation revision', async () => {
    const result = (await handler('configure-translation')(
      {
        action: 'queue-missing',
        itemIds: ['item-1'],
        clusterIds: ['cluster-1'],
        filters: { timeRange: '7d' },
        targetLocale: 'en-US'
      },
      context
    )) as { revisionBefore: string; revisionAfter: string }

    expect(fixture.queueMissingCalls).toEqual([
      {
        itemIds: ['item-1'],
        clusterIds: ['cluster-1'],
        filters: { timeRange: '7d' },
        targetLocale: 'en-US',
        reason: 'manual-selection'
      }
    ])
    expect(result.revisionBefore).toBe(result.revisionAfter)
    expect(changeLog!.listRecent({})[0]!.changeSummary).toContain('no configuration change')
  })

  it('retries failed items without overriding the service-owned reason', async () => {
    await handler('configure-translation')({ action: 'retry-failed', itemIds: ['item-2'] }, context)

    expect(fixture.retryFailedCalls).toEqual([{ itemIds: ['item-2'] }])
  })
})

describe('cross-asset interface write handlers', () => {
  it('routes every lease action to the runtime facade', async () => {
    const tool = handler('configure-cross-asset-interface')
    await tool({ action: 'acquire' }, context)
    await tool({ action: 'renew', leaseId: 'lease-1' }, context)
    await tool({ action: 'refresh', leaseId: 'lease-1' }, context)
    await tool({ action: 'release', leaseId: 'lease-1' }, context)
    await tool({ action: 'test-interface' }, context)
    await tool({ action: 'cancel-test' }, context)

    expect(fixture.crossAsset.acquire).toHaveLength(1)
    expect(fixture.crossAsset.renew).toEqual(['lease-1'])
    expect(fixture.crossAsset.refresh).toEqual(['lease-1'])
    expect(fixture.crossAsset.release).toEqual(['lease-1'])
    expect(fixture.crossAsset.testInterface).toHaveLength(1)
    expect(fixture.crossAsset.cancelInterfaceTest).toHaveLength(1)
    expect(changeLog!.listRecent({})).toHaveLength(6)
  })

  it('returns the lease result together with the audit metadata', async () => {
    const result = (await handler('configure-cross-asset-interface')(
      { action: 'acquire' },
      context
    )) as { state: string; leaseId: string; revisionBefore: string; revisionAfter: string; changed: unknown }

    expect(result).toMatchObject({ state: 'active', leaseId: 'lease-1', changed: {} })
    expect(result.revisionBefore).toBe(result.revisionAfter)
  })

  it('uses the cross-asset interface revision rather than the source configuration revision', async () => {
    const first = (await handler('configure-cross-asset-interface')(
      { action: 'acquire' },
      context
    )) as { revisionBefore: string }

    fixture.crossAssetConfiguration = { state: 'configured', enabled: false }

    const second = (await handler('configure-cross-asset-interface')(
      { action: 'acquire' },
      context
    )) as { revisionBefore: string }

    expect(second.revisionBefore).not.toBe(first.revisionBefore)
  })
})
