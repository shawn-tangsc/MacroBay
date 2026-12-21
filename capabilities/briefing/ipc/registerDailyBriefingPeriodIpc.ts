import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { isDailyBriefingLocale } from '../contracts/dailyBriefing/guards'
import type { DailyBriefingLocale } from '../contracts/dailyBriefingLocale'
import { briefingPeriodDraftIssue, type BriefingPeriodDraft } from '../contracts/dailyBriefingPeriod'
import type { BriefingPeriodStore } from '../service/dailyBriefingPeriodStore'
import { BRIEFING_PRODUCT_ID } from '../contracts/briefingIdentity'
import { DAILY_BRIEFING_IPC_METHODS } from '../contracts/briefingIpcMethods'

const PRODUCT_ID = BRIEFING_PRODUCT_ID

/**
 * The period configuration's write seam: four methods, one store.
 *
 * Validation happens twice on purpose: the shape here (a string is a string, an id is bounded) and
 * the rule inside the store (the hour is in the table, the triple is unique). The UI runs the same
 * rule before it enables Save, so an ordinary reader never sees the refusal; it exists for callers
 * that do not go through the form.
 *
 * Nothing here touches the old generation settings: `saveSettings` keeps its own file, and a test
 * asserts it is not written when a period is added.
 */
export function registerDailyBriefingPeriodIpc(
  register: ProductIpcRegistrar,
  store: BriefingPeriodStore,
  /** 平台装配按 `product.manifest.id` 传入；缺省保留迁移期调用方的旧值。 */
  productId: string = PRODUCT_ID
): void {
  register(productId, DAILY_BRIEFING_IPC_METHODS.listPeriods, async (payload) =>
    store.list(readLanguage(payload)))

  register(productId, DAILY_BRIEFING_IPC_METHODS.createPeriod, async (payload) => {
    const { draft, locale } = readDraftRequest(payload)
    return store.create(draft, locale)
  })

  register(productId, DAILY_BRIEFING_IPC_METHODS.updatePeriod, async (payload) => {
    const { id, draft, locale } = readDraftRequest(payload, true)
    return store.update(id, draft, locale)
  })

  register(productId, DAILY_BRIEFING_IPC_METHODS.removePeriod, async (payload) => {
    if (!isRecord(payload) || typeof payload.id !== 'string' || payload.id.length === 0 || payload.id.length > 64) {
      throw new Error('daily-briefing-invalid-request')
    }
    return store.remove(payload.id, readLanguage(payload))
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * The reader's interface language is required, never guessed.
 *
 * The never-configured fallback period speaks this language; defaulting it to Chinese would show a
 * Chinese issue to an English reader and call it "the default". A caller that cannot say which
 * language it is gets a refusal, not a guess.
 */
function readLanguage(payload: unknown): DailyBriefingLocale {
  if (!isRecord(payload) || !isDailyBriefingLocale(payload.locale)) throw new Error('daily-briefing-locale-required')
  return payload.locale
}

function readDraftRequest(payload: unknown, withId = false): Readonly<{
  id: string
  draft: BriefingPeriodDraft
  locale: DailyBriefingLocale
}> {
  if (!isRecord(payload) || !isRecord(payload.draft)) throw new Error('daily-briefing-invalid-request')
  const allowed = withId ? ['id', 'draft', 'locale'] : ['draft', 'locale']
  if (Object.keys(payload).some((key) => !allowed.includes(key))) throw new Error('daily-briefing-invalid-request')
  const draft = payload.draft
  if (Object.keys(draft).some((key) => !['generationTime', 'windowHours', 'language'].includes(key))) {
    throw new Error('daily-briefing-invalid-request')
  }
  // Shape first, rule second: the draft issue names the field the store would refuse anyway.
  const issue = briefingPeriodDraftIssue({
    generationTime: draft.generationTime,
    windowHours: draft.windowHours,
    language: draft.language
  })
  if (issue) throw new Error(`daily-briefing-period-invalid:${issue}`)
  const id = withId ? payload.id : ''
  if (withId && (typeof id !== 'string' || id.length === 0 || id.length > 64)) throw new Error('daily-briefing-invalid-request')
  return {
    id: typeof id === 'string' ? id : '',
    draft: {
      generationTime: draft.generationTime as string,
      windowHours: draft.windowHours as number,
      language: draft.language as DailyBriefingLocale
    },
    locale: readLanguage(payload)
  }
}
