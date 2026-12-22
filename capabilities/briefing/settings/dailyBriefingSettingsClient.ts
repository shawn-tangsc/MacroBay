import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { isDailyBriefingLocale, type DailyBriefingLocale } from '../contracts/dailyBriefingLocale'
import {
  briefingPeriodDraftIssue,
  type BriefingPeriod,
  type BriefingPeriodDraft
} from '../contracts/dailyBriefingPeriod'

/**
 * 日报设置与期次配置的渲染层读写口（能力包自有，不写产品 id）。
 *
 * 方法 id 沿用已登记的路由名（`intelligence.dailyBriefing.*`，见各产品 `productServiceRoutes`）；
 * 实际分派由平台 `invokeRegisteredMethod` 查生成的 `method → productId` 表，能力包不猜、不写产品 id。
 * 这里只解析设置与期次两件：页面用的其余读口仍随整包 W5 迁移。
 */
const METHODS = Object.freeze({
  getSettings: 'intelligence.dailyBriefing.getSettings',
  saveSettings: 'intelligence.dailyBriefing.saveSettings',
  listPeriods: 'intelligence.dailyBriefing.listPeriods',
  createPeriod: 'intelligence.dailyBriefing.createPeriod',
  updatePeriod: 'intelligence.dailyBriefing.updatePeriod',
  removePeriod: 'intelligence.dailyBriefing.removePeriod'
})

export type DailyBriefingLanguageView = Readonly<{
  settings: Readonly<{ primary: 'follow-ui'; additional: readonly DailyBriefingLocale[] }>
  plan: Readonly<{
    locales: readonly DailyBriefingLocale[]
    primary: Readonly<{ requested: string; used: DailyBriefingLocale; fallbackReason?: 'ui-language-unsupported' }>
    writeCount: number
  }>
}>

export type DailyBriefingSettingsView = Readonly<{
  /** The AI editorial preference. */
  settings: Readonly<{ editorialEnabled: boolean; webSearchEnabled: boolean; webSearchAuthorizedAt?: string }>
  /** The one global language preference and the plan derived from it (primary, extras, write count). */
  language: DailyBriefingLanguageView
  /** Whether the editor agent's model can take Anthropic server-side WebSearch/WebFetch. */
  webSearchSupported: boolean
}>

export type DailyBriefingSettingsPatch = Readonly<{
  editorialEnabled?: boolean
  webSearchEnabled?: boolean
  webSearchAuthorizedAt?: string
  language?: Readonly<{ additional?: readonly DailyBriefingLocale[] }>
}>

export type DailyBriefingSettingsResult =
  | Readonly<{ state: 'available'; view: DailyBriefingSettingsView }>
  | Readonly<{ state: 'unavailable'; failureCode: string }>

/**
 * What a period write answers. The store's four outcomes are mirrored here so the dialog can name the
 * conflicting row or the field it must fix; anything else is refused as an unreadable result rather
 * than shown half-parsed.
 */
export type DailyBriefingPeriodWriteResult =
  | Readonly<{ state: 'saved'; period: BriefingPeriod; periods: readonly BriefingPeriod[] }>
  | Readonly<{ state: 'rejected'; code: 'daily-briefing-period-duplicate'; conflict: BriefingPeriod }>
  | Readonly<{ state: 'rejected'; code: 'daily-briefing-period-invalid'; issue: 'generation-time' | 'window-hours' | 'language' }>
  | Readonly<{ state: 'rejected'; code: 'daily-briefing-period-missing'; id: string }>

export type DailyBriefingPeriodRemoveResult =
  | Readonly<{ state: 'removed'; id: string; periods: readonly BriefingPeriod[] }>
  | Readonly<{ state: 'missing'; id: string }>

export type DailyBriefingSettingsClient = Readonly<{
  getSettings: () => Promise<DailyBriefingSettingsResult>
  saveSettings: (patch: DailyBriefingSettingsPatch) => Promise<DailyBriefingSettingsResult>
  /** The saved period configuration; never the old generation settings. */
  list: (locale: DailyBriefingLocale) => Promise<readonly BriefingPeriod[]>
  create: (draft: BriefingPeriodDraft, locale: DailyBriefingLocale) => Promise<DailyBriefingPeriodWriteResult>
  update: (id: string, draft: BriefingPeriodDraft, locale: DailyBriefingLocale) => Promise<DailyBriefingPeriodWriteResult>
  remove: (id: string, locale: DailyBriefingLocale) => Promise<DailyBriefingPeriodRemoveResult>
}>

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** One stored period, refused unless every value is one this build can run. */
export function parseBriefingPeriod(value: unknown): BriefingPeriod | undefined {
  if (!isRecord(value) || !isText(value.id) || !isDailyBriefingLocale(value.language)) return undefined
  if (briefingPeriodDraftIssue({ generationTime: value.generationTime, windowHours: value.windowHours, language: value.language })) return undefined
  return Object.freeze({
    id: value.id,
    generationTime: value.generationTime as string,
    windowHours: value.windowHours as BriefingPeriod['windowHours'],
    language: value.language,
    ...(value.origin === 'legacy-settings' ? { origin: 'legacy-settings' as const } : {})
  })
}

function parseBriefingPeriods(value: unknown): readonly BriefingPeriod[] | undefined {
  if (!Array.isArray(value)) return undefined
  const parsed: BriefingPeriod[] = []
  for (const entry of value) {
    const period = parseBriefingPeriod(entry)
    if (!period) return undefined
    parsed.push(period)
  }
  return Object.freeze(parsed)
}

function parsePeriodWriteResult(value: unknown): DailyBriefingPeriodWriteResult {
  if (!isRecord(value)) throw new Error('daily-briefing-period-invalid-result')
  if (value.state === 'saved') {
    const period = parseBriefingPeriod(value.period)
    const periods = parseBriefingPeriods(value.periods)
    if (!period || !periods) throw new Error('daily-briefing-period-invalid-result')
    return Object.freeze({ state: 'saved', period, periods })
  }
  if (value.code === 'daily-briefing-period-duplicate') {
    const conflict = parseBriefingPeriod(value.conflict)
    if (!conflict) throw new Error('daily-briefing-period-invalid-result')
    return Object.freeze({ state: 'rejected', code: 'daily-briefing-period-duplicate', conflict })
  }
  if (value.code === 'daily-briefing-period-invalid') {
    const issue = value.issue
    if (issue !== 'generation-time' && issue !== 'window-hours' && issue !== 'language') throw new Error('daily-briefing-period-invalid-result')
    return Object.freeze({ state: 'rejected', code: 'daily-briefing-period-invalid', issue })
  }
  if (value.code === 'daily-briefing-period-missing' && isText(value.id)) {
    return Object.freeze({ state: 'rejected', code: 'daily-briefing-period-missing', id: value.id })
  }
  throw new Error('daily-briefing-period-invalid-result')
}

function parsePeriodRemoveResult(value: unknown): DailyBriefingPeriodRemoveResult {
  if (!isRecord(value) || !isText(value.id)) throw new Error('daily-briefing-period-invalid-result')
  if (value.state === 'missing') return Object.freeze({ state: 'missing', id: value.id })
  const periods = parseBriefingPeriods(value.periods)
  if (value.state !== 'removed' || !periods) throw new Error('daily-briefing-period-invalid-result')
  return Object.freeze({ state: 'removed', id: value.id, periods })
}

function isAiSettings(value: Record<string, unknown>): value is { editorialEnabled: boolean; webSearchEnabled: boolean; webSearchAuthorizedAt?: string } {
  const keys = Object.keys(value)
  const allowed = ['editorialEnabled', 'webSearchEnabled', 'webSearchAuthorizedAt']
  return keys.every((key) => allowed.includes(key))
    && keys.some((key) => key === 'editorialEnabled' || key === 'webSearchEnabled')
    && typeof value.editorialEnabled === 'boolean'
    && typeof value.webSearchEnabled === 'boolean'
    && (value.webSearchAuthorizedAt === undefined || typeof value.webSearchAuthorizedAt === 'string')
}

function isLanguageView(value: unknown): value is DailyBriefingLanguageView {
  if (!isRecord(value) || !isRecord(value.settings) || !isRecord(value.plan)) return false
  const settings = value.settings
  const plan = value.plan
  if (settings.primary !== 'follow-ui' || !Array.isArray(settings.additional) || !settings.additional.every(isDailyBriefingLocale)) return false
  if (!Array.isArray(plan.locales) || !plan.locales.every(isDailyBriefingLocale)) return false
  if (!isRecord(plan.primary) || !isText(plan.primary.requested) || !isDailyBriefingLocale(plan.primary.used)) return false
  if (plan.primary.fallbackReason !== undefined && plan.primary.fallbackReason !== 'ui-language-unsupported') return false
  return typeof plan.writeCount === 'number' && Number.isSafeInteger(plan.writeCount) && plan.writeCount === plan.locales.length
}

async function readSettings(read: () => Promise<unknown>): Promise<DailyBriefingSettingsResult> {
  try {
    const value = await read()
    if (!isRecord(value) || !isRecord(value.settings) || !isAiSettings(value.settings) ||
      !isLanguageView(value.language) || typeof value.webSearchSupported !== 'boolean') {
      return { state: 'unavailable', failureCode: 'daily-briefing-settings-invalid' }
    }
    return {
      state: 'available',
      view: {
        settings: value.settings,
        language: value.language,
        webSearchSupported: value.webSearchSupported
      }
    }
  } catch {
    return { state: 'unavailable', failureCode: 'daily-briefing-request-failed' }
  }
}

export const dailyBriefingSettingsClient: DailyBriefingSettingsClient = {
  async getSettings() {
    return readSettings(() => invokeRegisteredMethod(METHODS.getSettings, {}))
  },
  async saveSettings(patch) {
    return readSettings(() => invokeRegisteredMethod(METHODS.saveSettings, patch))
  },
  async list(locale) {
    const value = await invokeRegisteredMethod(METHODS.listPeriods, { locale })
    if (!Array.isArray(value)) throw new Error('daily-briefing-period-invalid-result')
    return Object.freeze(value.map((entry) => {
      const period = parseBriefingPeriod(entry)
      if (!period) throw new Error('daily-briefing-period-invalid-result')
      return period
    }))
  },
  async create(draft, locale) {
    return parsePeriodWriteResult(await invokeRegisteredMethod(METHODS.createPeriod, { draft, locale }))
  },
  async update(id, draft, locale) {
    return parsePeriodWriteResult(await invokeRegisteredMethod(METHODS.updatePeriod, { id, draft, locale }))
  },
  async remove(id, locale) {
    return parsePeriodRemoveResult(await invokeRegisteredMethod(METHODS.removePeriod, { id, locale }))
  }
}
