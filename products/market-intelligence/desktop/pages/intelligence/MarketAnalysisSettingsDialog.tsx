import { Button, Switch } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { Modal } from '@platform/ui/components/modal'
import type { MarketAnalysisTimelineText } from './MarketAnalysisTimeline'
import { useMarketAnalysisSettings } from './useMarketAnalysisSettings'

/** 标题键只在本调用点出现一次；句子由产品的文案表给，组件只认键。 */
const ANALYSIS_SETTINGS_TITLE_KEY = 'mi.analysis.settingsTitle'

type AnalysisDraft = Readonly<{ enabled: boolean }>

function analysisDraftOf(settings: Readonly<{ enabled: boolean }> | undefined): AnalysisDraft {
  return { enabled: settings?.enabled ?? false }
}

function sameAnalysisDraft(a: AnalysisDraft, b: AnalysisDraft): boolean {
  return a.enabled === b.enabled
}

export function MarketAnalysisSettingsDialog(props: {
  open: boolean
  text: MarketAnalysisTimelineText
  onClose: () => void
}): React.ReactElement {
  const { text } = props
  const settingsState = useMarketAnalysisSettings()
  const [draft, setDraft] = useState<AnalysisDraft | null>(null)
  const [baseline, setBaseline] = useState<AnalysisDraft | null>(null)
  const latestDraft = useRef<{ draft: AnalysisDraft | null; baseline: AnalysisDraft | null }>({ draft: null, baseline: null })
  useEffect(() => { latestDraft.current = { draft, baseline } }, [draft, baseline])

  useEffect(() => {
    if (!props.open) return
    const next = analysisDraftOf(settingsState.settings)
    const { draft: local, baseline: base } = latestDraft.current
    if (local !== null && base !== null && !sameAnalysisDraft(local, base)) return
    setDraft(next)
    setBaseline(next)
  }, [props.open, settingsState.settings])

  const submit = async (): Promise<void> => {
    if (!draft) return
    if (await settingsState.save(draft)) {
      setBaseline(draft)
      props.onClose()
    }
  }

  const footer = <>
    <Button onClick={props.onClose}>{text.cancel}</Button>
    <Button type="primary" loading={settingsState.saving} onClick={() => void submit()}>
      {settingsState.saving ? text.saving : text.save}
    </Button>
  </>

  const body = <>
    <div className="mi-analysis-timeline__settings-row">
      <div>
        <strong>{text.analysisEnabled}</strong>
        <small>{text.analysisEnabledHint}</small>
      </div>
      <Switch
        checked={draft?.enabled ?? false}
        onChange={enabled => setDraft(current => current ? { ...current, enabled } : { enabled })}
      />
    </div>
    {settingsState.refusal === undefined ? null : (
      <p role="alert" className="mi-analysis-timeline__settings-error">{text.refusalFailed}</p>
    )}
  </>

  return (
    <Modal
      open={props.open}
      width="standard"
      titleKey={ANALYSIS_SETTINGS_TITLE_KEY}
      resolveText={(key) => (key === ANALYSIS_SETTINGS_TITLE_KEY ? text.settingsTitle : '')}
      onClose={props.onClose}
      className="mi-analysis-timeline__settings-dialog"
      footer={footer}>
      {body}
    </Modal>
  )
}
