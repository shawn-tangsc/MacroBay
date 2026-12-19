import { analysisDiagnosticLog } from './diagnosticLog'

export type AnalysisDiagnosticMarkers = Readonly<{
  ruleNotApplicable: string
  storageFailed: string
}>

export function logRulesNotApplicable(
  markers: AnalysisDiagnosticMarkers,
  runId: string,
  rules: readonly unknown[]
): void {
  if (rules.length === 0) return
  console.log(JSON.stringify({
    marker: markers.ruleNotApplicable,
    analysisRunId: runId,
    rules
  }))
}

export async function persistRunWithDiagnostics(
  markers: AnalysisDiagnosticMarkers,
  runId: string,
  persist: () => Promise<void>
): Promise<Readonly<{ ok: true }> | Readonly<{ ok: false; detail?: string }>> {
  try {
    await persist()
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error && typeof error.stack === 'string'
      ? error.stack.split('\n').slice(0, 3).join(' | ')
      : ''
    const detail = message.replace(/\s+/gu, ' ').slice(0, 120)
    const line = JSON.stringify({
      marker: markers.storageFailed,
      analysisRunId: runId,
      message,
      ...(stack === '' ? {} : { stack }),
      ...(detail === '' ? {} : { detail })
    })
    console.log(line)
    analysisDiagnosticLog()?.('warn', 'analysis-storage-failed', { line })
    return { ok: false, ...(detail === '' ? {} : { detail }) }
  }
}
