import { useCallback, useEffect, useState } from 'react'

import {
  marketAnalysisTimelineClient,
  type MarketAnalysisSettingsPatch,
  type MarketAnalysisSettingsSaveResult,
  type MarketAnalysisSettingsView
} from '../../shared/ipc/marketAnalysisTimelineClient'

export type MarketAnalysisSettingsRefusal = Extract<MarketAnalysisSettingsSaveResult, { state: 'refused' }>['reason']

/**
 * The panel and the main-area conclusion card each read the switches, so a save in one must not
 * leave the other showing the previous state. This is a change signal only — every instance
 * re-reads, so there is one stored truth (the product settings file) and no second copy here.
 */
const listeners = new Set<() => void>()

function announceSettingsChanged(): void {
  for (const listener of listeners) listener()
}

export type UseMarketAnalysisSettingsResult = Readonly<{
  /** Absent while the first read is in flight or when the service cannot answer. */
  settings?: MarketAnalysisSettingsView
  saving: boolean
  refusal?: MarketAnalysisSettingsRefusal
  /** The dialog is the only writer: the mask opens it instead of saving on its own. */
  save: (patch: MarketAnalysisSettingsPatch) => Promise<boolean>
  reload: () => void
}>

/**
 * Owns the analysis switches for whichever surface renders the timeline.
 *
 * The panel is a thin view: it says what the reader chose, and the service decides whether that
 * choice is usable (a model that cannot be called now is refused there, not here). Settings that
 * have not been read yet are "unknown", never "off" — a failed read must not draw the mask over a
 * panel that is in fact enabled.
 */
export function useMarketAnalysisSettings(): UseMarketAnalysisSettingsResult {
  const [settings, setSettings] = useState<MarketAnalysisSettingsView>()
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<MarketAnalysisSettingsRefusal>()

  const reload = useCallback(() => {
    const read = async (): Promise<void> => {
      const next = await marketAnalysisTimelineClient.getSettings().catch(() => undefined)
      if (next) setSettings(next)
    }
    void read()
  }, [])

  useEffect(() => { reload() }, [reload])

  useEffect(() => {
    const listener = (): void => reload()
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [reload])

  const apply = useCallback(async (patch: MarketAnalysisSettingsPatch): Promise<boolean> => {
    setSaving(true)
    setRefusal(undefined)
    try {
      const result = await marketAnalysisTimelineClient.saveSettings(patch)
      if (result.state === 'saved') {
        setSettings(result.settings)
        announceSettingsChanged()
        return true
      }
      setRefusal(result.reason)
      return false
    } finally {
      setSaving(false)
    }
  }, [])

  return {
    settings,
    saving,
    refusal,
    save: apply,
    reload
  }
}
