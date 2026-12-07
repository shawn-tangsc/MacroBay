/**
 * 分析这条线的**产品日志**（`app.log`）登记点。
 *
 * 为什么要一个登记点，而不是把 logger 一路传下去：装配链是 module → runtimes → register → 编排器，
 * 五层每层加一个参数只为传同一件事，改六七个文件、还容易漏（同 `analysisDshAuthors` 的理由）。
 * 这里让模块启动时登记一次，拒绝路径现读。
 *
 * 两条纪律：
 * 1. **认不出来就是没有**：没登记时返回 `undefined`，调用方退回 stdout（headless / 窄测试），
 *    不静默丢事实；
 * 2. 用例要能重置，避免文件之间互相影响。
 */
export type AnalysisDiagnosticLog = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

let registered: AnalysisDiagnosticLog | undefined

/** 模块装配时登记一次（`intelligenceModuleRuntimes`）。传 `undefined` 等于撤掉。 */
export function setAnalysisDiagnosticLog(log: AnalysisDiagnosticLog | undefined): void {
  registered = log
}

/** 拒绝路径取它：没有登记就返回 `undefined`，由调用方决定退路。 */
export function analysisDiagnosticLog(): AnalysisDiagnosticLog | undefined {
  return registered
}

/** 只给用例：清空登记，避免文件之间互相影响。 */
export function resetAnalysisDiagnosticLog(): void {
  registered = undefined
}
