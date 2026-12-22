export type AnalysisDiagnosticLog = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

let registered: AnalysisDiagnosticLog | undefined

export function setAnalysisDiagnosticLog(log: AnalysisDiagnosticLog | undefined): void {
  registered = log
}

export function analysisDiagnosticLog(): AnalysisDiagnosticLog | undefined {
  return registered
}

export function resetAnalysisDiagnosticLog(): void {
  registered = undefined
}
