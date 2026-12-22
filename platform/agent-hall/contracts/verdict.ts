/**
 * 卡片结论/冲突的注入端口（B1，架构师 2026-12-17 ④-2）。
 *
 * 「这一单有没有结论、有没有两源打架」来自产品自己的账（帖库/运行行），壳不能读产品库；
 * 所以产品装配期注册这个只读端口，平台在 `agentHall.list` / `agentHall.detail` 的行上带出
 * **通用的** `statusChip`（键 + 色调闭集）与 `statusConflict`——壳只认这两个通用字段，不认识业务类型。
 * 帖子详情来源（业务详情页）仍留给产品渲染器自己调。
 */
export type HallStatusChipTone = 'ok' | 'info' | 'warn' | 'bad' | 'muted'

export type HallStatusChip = Readonly<{ labelKey: string; tone: HallStatusChipTone }>

/**
 * 卡面结论下方那一整行（旧「已发出 · 记录说失败（以账为准）」）：产品给前缀/后缀文案键与可选色调，
 * 壳只用 `resolveText` 解析后按 `前缀 · 后缀` 拼出来；任何一段解不出都不印键名。
 */
export type HallStatusLine = Readonly<{
  prefixLabelKey: string
  detailLabelKey?: string
  tone?: HallStatusChipTone
}>

export type HallRecordVerdict = Readonly<{
  conclusion?: HallStatusChip
  conflict?: HallStatusChip
  statusLine?: HallStatusLine
}>

export type HallRecordVerdictPort = Readonly<{
  verdictOf: (workKey: string) => HallRecordVerdict | undefined
}>

let verdictPort: HallRecordVerdictPort | undefined

export function registerHallRecordVerdictPort(port: HallRecordVerdictPort): void {
  if (verdictPort !== undefined) throw new Error('agent-hall: verdict port already registered')
  verdictPort = port
}

export function currentHallRecordVerdictPort(): HallRecordVerdictPort | undefined {
  return verdictPort
}

export function resetHallRecordVerdictPortForTests(): void {
  verdictPort = undefined
}
