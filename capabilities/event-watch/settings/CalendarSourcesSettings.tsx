import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  BusinessSettingsContent,
  SourcesUiProvider,
  notifySettingsRevision,
  toSaveProfileInput,
  upsertProfile
} from '@capabilities/data-sources/ui'
import type { IntelligenceSourceProfile, SettingsView } from '@capabilities/data-sources'

import { BlsIcsImportAction } from './blsIcs/BlsIcsImportAction'
import { createCalendarIcsClient, createCalendarSourcesSettingsClient } from './calendarSourcesClient'
import {
  calendarProviderNamesBySource,
  calendarSourceEnabledById
} from './calendarSourcesModel'
import { createCalendarSourcesRuntime } from './calendarSourcesRuntime'
import { calendarSourceNames, calendarSettingsText, resolveCalendarSettingsText } from './calendarSettingsText'
import { useCalendarSourceCadence } from './useCalendarSourceCadence'

/**
 * event-watch 设置面 · **日历源项配置**（2026-12-19 S1）。
 *
 * 官方 / 聚合 / provider 分组、源项开关与采集频率档：与旧「业务设置 → 日历」屏同一份数据、
 * 同一份渲染（复用 data-sources 的通用展示件），写入走同一批方法与 payload：
 * `intelligence.readCellEnabled` / `intelligence.setCellEnabled`（`{ cellId, enabled }`）与
 * `intelligenceSources.saveProfile`（`toSaveProfileInput` 同一份形状）。
 * `macro-calendar-bls` 的 [secret] ICS 行内动作也随这一面走。
 */
export function CalendarSourcesSettings(): ReactElement {
  const language = useShellLanguage()
  const text = calendarSettingsText[language]
  const resolveText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveCalendarSettingsText(language, key, params === undefined ? undefined : Object.fromEntries(
        Object.entries(params).map(([name, value]) => [name, String(value)]))),
    [language]
  )
  const client = useMemo(() => createCalendarSourcesSettingsClient(), [])
  const icsClient = useMemo(() => createCalendarIcsClient(), [])
  const runtime = useMemo(() => createCalendarSourcesRuntime(resolveText), [resolveText])

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [view, setView] = useState<SettingsView>()
  const [profiles, setProfiles] = useState<readonly IntelligenceSourceProfile[]>([])
  const [cellEnabled, setCellEnabled] = useState<Readonly<Record<string, boolean>>>({})
  const [saveFailure, setSaveFailure] = useState(false)

  const load = useCallback(() => {
    setStatus('loading')
    void Promise.all([client.readSettingsView(), client.listProfiles(), client.readCellEnabled()])
      .then(([nextView, nextProfiles, nextCells]) => {
        setView(nextView)
        setProfiles(nextProfiles)
        setCellEnabled(nextCells)
        setStatus('ready')
      })
      .catch(() => { setStatus('error') })
  }, [client])

  useEffect(() => { load() }, [load])

  const cadence = useCalendarSourceCadence()
  const providerNamesBySource = useMemo(() => calendarProviderNamesBySource(view as never), [view])
  const sourceEnabled = useMemo(() => calendarSourceEnabledById(view as never), [view])

  const presetValues: Record<string, string> = {}
  const builtinCadence = new Set<string>()
  for (const group of view?.groups ?? []) {
    for (const provider of group.providers) {
      for (const source of provider.sources) {
        if (!source.enabled || source.visibility === 'pending' || source.unavailable !== undefined) continue
        if (source.collectionOwner === 'product' || (source as { collection?: string }).collection === 'none') {
          builtinCadence.add(source.sourceId)
          continue
        }
        const profile = profiles.find((entry) => entry.sourceId === source.sourceId)
        if (profile !== undefined) presetValues[source.sourceId] = profile.collectionPreset
      }
    }
  }

  const onPresetChange = (sourceId: string, preset: string): void => {
    const base = profiles.find((profile) => profile.sourceId === sourceId)
    if (base === undefined) return
    const next: IntelligenceSourceProfile = { ...base, collectionPreset: preset as never }
    setProfiles((current) => upsertProfile([...current], next))
    setSaveFailure(false)
    void client.saveProfile(toSaveProfileInput(next)).then(
      (detail) => {
        setProfiles((current) => upsertProfile([...current], detail.profile))
        notifySettingsRevision('sources', 'event-watch-calendar-sources')
      },
      () => {
        setProfiles((current) => upsertProfile([...current], base))
        setSaveFailure(true)
      }
    )
  }

  const onCellToggle = (cellId: string, enabled: boolean): void => {
    setCellEnabled((current) => ({ ...current, [cellId]: enabled }))
    void client.writeCellEnabled(cellId, enabled).then(
      () => { notifySettingsRevision('sources', 'event-watch-calendar-sources-cell') },
      () => undefined
    )
  }

  if (status === 'loading') {
    return <div className="event-watch-calendar-sources" data-event-watch-settings="calendar-sources">
      <LoadingState label={resolveText('settings.intelligenceSources.loading')} fill />
    </div>
  }
  if (status === 'error' || view === undefined) {
    return <div className="event-watch-calendar-sources" data-event-watch-settings="calendar-sources">
      <StateView
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: load }}
        reasonCode="unreadable"
        state="error"
      />
    </div>
  }

  return <div className="event-watch-calendar-sources" data-event-watch-settings="calendar-sources">
    {saveFailure
      ? <div className="intelligence-notification-form-note" role="status">
        {resolveText('settings.intelligenceSources.saveFailed')}
      </div>
      : null}
    <SourcesUiProvider runtime={runtime}>
      <BusinessSettingsContent
        business="calendar"
        resolveText={resolveText}
        sourceNames={calendarSourceNames[language]}
        providerNamesBySource={providerNamesBySource}
        isCellEnabled={(cellId) => cellEnabled[cellId]}
        onCellToggle={onCellToggle}
        isSourceEnabled={(sourceId) => sourceEnabled.get(sourceId)}
        presets={presetValues}
        onPresetChange={onPresetChange}
        builtinCadence={builtinCadence}
        cadence={cadence.bySource}
        cadenceAvailable={cadence.available}
      />
    </SourcesUiProvider>
    <section className="business-card" data-event-watch-settings="calendar-sources-ics">
      <h3 className="intelligence-section-title">{resolveText('pages.intelligence.portal.calendar.manualImport.title')}</h3>
      <div className="business-card__row" data-business-row="macro-calendar-bls">
        <div className="business-card__line">
          <span className="business-card__label">{calendarSourceNames[language]['macro-calendar-bls']}</span>
          <span className="business-card__toggle">
            <BlsIcsImportAction resolveText={resolveText} client={icsClient} />
          </span>
        </div>
      </div>
    </section>
  </div>
}
