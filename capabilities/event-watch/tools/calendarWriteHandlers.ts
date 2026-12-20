import type { CapabilityDomain, ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import type {
  DashboardSourceConnectionResult,
  MacroCalendarProviderActionResult,
  MacroCalendarSettingsProviderId,
  MacroEconomicCalendarReleaseTimeResult,
  ManualBlsIcsImportResult,
  ManualBlsIcsPreview,
  RefreshBlsEmploymentReleaseResult,
  RefreshFedFomcDecisionResult,
  SyncBlsScheduleAndValuesResult
} from '../contracts/economicCalendarQueryContracts'

export type MacroCalendarReleaseTimeValue = Readonly<{
  scheduledAt: string
  scheduledDate: string
}>

/** Everything the calendar revision is computed from. */
export type MacroCalendarConfigurationState = {
  providers: Readonly<Record<string, boolean>>
  releaseTimes: Readonly<Record<string, MacroCalendarReleaseTimeValue>>
}

/**
 * 产品装配处把日历运行时接到能力工具上的端口形状（原产品的 `MacroCalendarOps`）。
 * 写入走同一组动作，结果语义（含 `rejected` / `failed`）原样回给 agent；
 * `confirmed` 只由装配处注入，不出现于工具 schema。
 */
export type MacroCalendarWriteOps = {
  saveProviderProfile(input: {
    providerId: MacroCalendarSettingsProviderId
    enabled: boolean
  }): Promise<MacroCalendarProviderActionResult>
  runProviderNow(providerId: MacroCalendarSettingsProviderId): Promise<MacroCalendarProviderActionResult>
  testProviderConnection(
    providerId: MacroCalendarSettingsProviderId
  ): Promise<DashboardSourceConnectionResult>
  setReleaseTime(input: {
    eventKey: string
    scheduledAt: string
    scheduledDate: string
  }): Promise<MacroEconomicCalendarReleaseTimeResult>
  clearReleaseTime(eventKey: string): Promise<MacroEconomicCalendarReleaseTimeResult>
  refreshBlsEmployment(input: {
    eventKey: string
    confirmed: true
  }): Promise<RefreshBlsEmploymentReleaseResult>
  refreshFedFomc(input: {
    eventKey: string
    confirmed: true
  }): Promise<RefreshFedFomcDecisionResult>
  syncBlsSchedule(input: { year: string }): Promise<SyncBlsScheduleAndValuesResult>
  previewManualIcs(input: { body: string; truncated?: boolean }): Promise<ManualBlsIcsPreview>
  importManualIcs(input: { body: string; truncated?: boolean }): Promise<ManualBlsIcsImportResult>
  /** The provider enable map and every edited release time, for the domain revision. */
  readConfiguration(): Promise<MacroCalendarConfigurationState>
  /** One provider's enabled flag, or null when the provider stores no profile. */
  readProviderState(providerId: MacroCalendarSettingsProviderId): Promise<boolean | null>
  /** The reader's current override for one event, or null when they never edited it. */
  readReleaseTime(eventKey: string): Promise<MacroCalendarReleaseTimeValue | null>
}

/** A configuration view plus the revision it was read at. */
export type WriteSnapshot = {
  revision: string
  value: Record<string, unknown>
}

/** 审计写入的调用形状：产品装配处把 `runAuditedWrite` 与产品侧 deps 绑定后注入。 */
export type AuditedCalendarWriteInput = Readonly<{
  context: ToolCallContext
  capability: Readonly<{ id: string; domain: CapabilityDomain }>
  action: string
  target?: string
  sourceId?: string
  changesConfiguration?: boolean
  read: () => Promise<WriteSnapshot>
  execute: () => Promise<Record<string, unknown>>
}>

/** 日历写 handler 的依赖：动作端口 + 审计写入 + 产品侧为审计读的三种快照。 */
export type MacroCalendarWriteDeps = Readonly<{
  macroCalendarOps: MacroCalendarWriteOps
  runAuditedWrite: (input: AuditedCalendarWriteInput) => Promise<Record<string, unknown>>
  readProviderSnapshot: (providerId: MacroCalendarSettingsProviderId) => Promise<WriteSnapshot>
  readReleaseTimeSnapshot: (eventKey: string) => Promise<WriteSnapshot>
  readRevisionSnapshot: () => Promise<WriteSnapshot>
}>

const CALENDAR_CAPABILITY = { id: 'operate_macro_calendar', domain: 'calendar' } as const

/** Actions that run the calendar or show a preview, but never write its configuration. */
const PURE_CALENDAR_ACTIONS = new Set<CalendarAction>([
  'run-provider-now',
  'test-provider-connection',
  'preview-manual-ics'
])

type CalendarAction =
  | 'save-provider-profile'
  | 'run-provider-now'
  | 'test-provider-connection'
  | 'set-release-time'
  | 'clear-release-time'
  | 'refresh-bls-employment'
  | 'refresh-fed-fomc'
  | 'sync-bls-schedule'
  | 'preview-manual-ics'
  | 'import-manual-ics'

type CalendarInput = {
  action: CalendarAction
  providerId?: string
  enabled?: boolean
  eventKey?: string
  scheduledAt?: string
  scheduledDate?: string
  acknowledgeOverwrite?: boolean
  year?: string
  body?: string
  truncated?: boolean
}

/** The counts an import returns; they are the audit's after-state for that action. */
const IMPORT_COUNT_FIELDS = [
  'totalEvents',
  'supportedReleaseGroups',
  'generatedEvents',
  'unsupportedEvents',
  'insertedCount',
  'rescheduledCount',
  'unchangedCount'
] as const

export async function handleOperateMacroCalendar(
  input: unknown,
  deps: MacroCalendarWriteDeps,
  context: ToolCallContext
): Promise<unknown> {
  const value = input as CalendarInput
  const ops = deps.macroCalendarOps
  const action = value.action
  const target = targetOf(value)
  // Set by `execute` and read by the post-state read: the import result only exists after
  // the import ran, and the audit's after-state must carry its counts.
  let imported: Record<string, unknown> | null = null

  return deps.runAuditedWrite({
    context,
    capability: CALENDAR_CAPABILITY,
    action,
    ...(target ? { target } : {}),
    ...(value.providerId ? { sourceId: value.providerId } : {}),
    changesConfiguration: !PURE_CALENDAR_ACTIONS.has(action),
    read: () => readCalendarActionSnapshot(deps, value, imported),
    execute: async () => {
      const result = await executeCalendarAction(ops, value)
      if (value.action === 'import-manual-ics') imported = importSnapshot(result)
      return result
    }
  })
}

function readCalendarActionSnapshot(
  deps: MacroCalendarWriteDeps,
  value: CalendarInput,
  imported: Record<string, unknown> | null
): Promise<WriteSnapshot> {
  switch (value.action) {
    case 'save-provider-profile':
      return deps.readProviderSnapshot(requireProviderId(value.providerId))
    case 'set-release-time':
    case 'clear-release-time':
      return deps.readReleaseTimeSnapshot(requireString(value.eventKey, 'eventKey'))
    case 'import-manual-ics':
      return readCalendarImportSnapshot(deps, value, imported)
    default:
      return deps.readRevisionSnapshot()
  }
}

async function readCalendarImportSnapshot(
  deps: MacroCalendarWriteDeps,
  value: CalendarInput,
  imported: Record<string, unknown> | null
): Promise<WriteSnapshot> {
  const snapshot = await deps.readRevisionSnapshot()
  if (imported) return { revision: snapshot.revision, value: { import: imported } }

  // Before the import runs, the same read-only preview answers what the calendar holds now.
  // It is a real observation, not a placeholder; when it cannot answer, say so rather than
  // pretending the calendar was empty.
  const preview = await readImportPreview(deps, value)
  return {
    revision: snapshot.revision,
    value: preview ? { import: preview } : { import: null, reason: 'before-not-observable' }
  }
}

async function readImportPreview(
  deps: MacroCalendarWriteDeps,
  value: CalendarInput
): Promise<Record<string, unknown> | null> {
  if (typeof value.body !== 'string' || value.body.trim().length === 0) return null
  try {
    const preview = await deps.macroCalendarOps.previewManualIcs({
      body: value.body,
      truncated: value.truncated === true
    })
    return preview.state === 'ready' ? importSnapshot({ ...preview }) : null
  } catch {
    return null
  }
}

function importSnapshot(result: Record<string, unknown>): Record<string, unknown> {
  const snapshot: Record<string, unknown> = { state: result.state }
  for (const field of IMPORT_COUNT_FIELDS) {
    if (typeof result[field] === 'number') snapshot[field] = result[field]
  }
  return snapshot
}

async function executeCalendarAction(
  ops: MacroCalendarWriteOps,
  value: CalendarInput
): Promise<Record<string, unknown>> {
  switch (value.action) {
    case 'save-provider-profile': {
      const providerId = requireProviderId(value.providerId)
      if (typeof value.enabled !== 'boolean') {
        throw new ProductToolGuardError('missing-property', 'Missing required parameter: enabled.')
      }
      const result = await ops.saveProviderProfile({ providerId, enabled: value.enabled })
      return { ...(result as Record<string, unknown>), providerId }
    }
    case 'run-provider-now': {
      const providerId = requireProviderId(value.providerId)
      const result = await ops.runProviderNow(providerId)
      return { ...(result as Record<string, unknown>), providerId }
    }
    case 'test-provider-connection': {
      const providerId = requireProviderId(value.providerId)
      const result = await ops.testProviderConnection(providerId)
      return { ...(result as Record<string, unknown>), providerId }
    }
    case 'set-release-time': {
      const eventKey = requireString(value.eventKey, 'eventKey')
      const result = await ops.setReleaseTime({
        eventKey,
        scheduledAt: requireString(value.scheduledAt, 'scheduledAt'),
        scheduledDate: requireString(value.scheduledDate, 'scheduledDate')
      })
      return { ...(result as Record<string, unknown>), eventKey }
    }
    case 'clear-release-time': {
      const eventKey = requireString(value.eventKey, 'eventKey')
      const result = await ops.clearReleaseTime(eventKey)
      return { ...(result as Record<string, unknown>), eventKey }
    }
    case 'refresh-bls-employment': {
      const eventKey = requireString(value.eventKey, 'eventKey')
      requireOverwriteAcknowledgement(value)
      const result = await ops.refreshBlsEmployment({ eventKey, confirmed: true })
      return { ...(result as Record<string, unknown>), eventKey }
    }
    case 'refresh-fed-fomc': {
      const eventKey = requireString(value.eventKey, 'eventKey')
      requireOverwriteAcknowledgement(value)
      const result = await ops.refreshFedFomc({ eventKey, confirmed: true })
      return { ...(result as Record<string, unknown>), eventKey }
    }
    case 'sync-bls-schedule': {
      const year = requireString(value.year, 'year')
      const result = await ops.syncBlsSchedule({ year })
      return { ...(result as Record<string, unknown>), year }
    }
    case 'preview-manual-ics': {
      const result = await ops.previewManualIcs({
        body: requireString(value.body, 'body'),
        truncated: value.truncated === true
      })
      return { ...(result as Record<string, unknown>) }
    }
    case 'import-manual-ics': {
      const result = await ops.importManualIcs({
        body: requireString(value.body, 'body'),
        truncated: value.truncated === true
      })
      return { ...(result as Record<string, unknown>) }
    }
  }
}

/**
 * The reader acknowledged that the refresh overwrites published values. The
 * service's own `confirmed: true` is not a tool parameter and is added above.
 */
function requireOverwriteAcknowledgement(value: CalendarInput): void {
  if (value.acknowledgeOverwrite !== true) {
    throw new ProductToolGuardError(
      'invalid-input',
      'acknowledgeOverwrite must be true for an overwrite refresh.'
    )
  }
}

function targetOf(value: CalendarInput): string | undefined {
  return value.providerId ?? value.eventKey ?? (value.action === 'sync-bls-schedule' ? value.year : undefined)
}

/**
 * The catalog keeps providerId as a string because the provider registry is data, not a schema
 * constant; the service still owns the only acceptance check.
 */
function requireProviderId(value: unknown): MacroCalendarSettingsProviderId {
  return requireString(value, 'providerId') as MacroCalendarSettingsProviderId
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ProductToolGuardError('missing-property', `Missing required parameter: ${name}.`)
  }
  return value
}
