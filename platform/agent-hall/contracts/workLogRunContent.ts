import type { DatabaseSync } from 'node:sqlite'

/**
 * 运行行内容的分派注册表（B3-3）：平台只按注册顺序问每个 provider，不认识具体能力。
 *
 * 领域内容仍归各能力（`*WorkLogContentOfRun`），由产品装配注册；这里只提供注册与顺序分派。
 */
export type WorkLogRunContent = Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export type WorkLogRunContentInput = Readonly<{
  database: DatabaseSync
  runId: string
  status: 'running' | 'succeeded' | 'failed' | 'abandoned' | 'skipped'
  triggerKey: string
  queuedAt: string
  newsJudgementOf?: (itemId: string) => unknown
  /** 成功行还没落库时，写点把这一跑的结论摘要直接传进来（S5 §9.5）；否则 provider 按 runId 读工作记录。 */
  summary?: Readonly<Record<string, unknown>>
}>

export type WorkLogRunContentProvider = (input: WorkLogRunContentInput) => WorkLogRunContent | undefined

let providers: readonly WorkLogRunContentProvider[] = Object.freeze([])

/** 产品装配注册（幂等覆盖）；同一装配重复执行不会把 provider 越堆越多。 */
export function registerWorkLogRunContentProviders(next: readonly WorkLogRunContentProvider[]): void {
  providers = Object.freeze([...next])
}

export function currentWorkLogRunContentProviders(): readonly WorkLogRunContentProvider[] {
  return providers
}

export function runContentOf(input: WorkLogRunContentInput): WorkLogRunContent | undefined {
  for (const provider of providers) {
    const content = provider(input)
    if (content !== undefined) return content
  }
  return undefined
}
