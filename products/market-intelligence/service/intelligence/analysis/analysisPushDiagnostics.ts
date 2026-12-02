/**
 * 结论推送留痕的默认出口（从编排器抽出，那份文件贴着体积门禁）。
 *
 * 用 console 的 `MI_*` marker，与原处几行诊断同一形态：
 * `{"marker":"MI_ANALYSIS_CONCLUSION_PUSH_FAILED","runId":"…","stage":"notify","error":"…"}`。
 */
export function defaultPushDiagnostic(entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>): void {
  console.log(JSON.stringify(entry))
}
