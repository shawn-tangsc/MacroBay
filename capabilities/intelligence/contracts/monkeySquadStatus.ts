/**
 * 申猴班组真实状态只读口契约（r57 `05-news-analysis-author-pool-design.md` §4 / Chief 11:19 对齐）。
 *
 * 只返回申猴的小弟（不含申猴本人）；名单、名字/岗位两语来自角色表，状态来自真实运行/任务登记；
 * 状态闭集 `running | queued | idle | unknown`，读不到不画空闲、不编任务标题。
 */
export type MonkeySquadStatus = 'running' | 'queued' | 'idle' | 'unknown'

export type MonkeySquadTaskKind = 'news-analysis' | 'hot-topics' | 'blogger-lead' | 'blogger-value'

export type MonkeyMainDutyTaskKind = Exclude<MonkeySquadTaskKind, 'news-analysis'>

export type MonkeySquadTask = Readonly<{
  kind: MonkeySquadTaskKind
  /** 仅新闻 run 可从冻结快照真实取到标题时给；拿不到省略，不编。 */
  title?: string
  /** 非新闻主职责任务的真实动作标签（classify/patrol/summary/lead/value 等）。 */
  label?: string
  runId?: string
  itemId?: string
  queuedAt?: string
  startedAt?: string
}>

export type MonkeySquadMemberTone = 'qing' | 'mo'

export type MonkeySquadMember = Readonly<{
  agentId: string
  zodiacKey: string
  role: 'deputy'
  ownerAgentId: 'zodiac-monkey'
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle: Readonly<{ 'zh-CN': string; 'en-US': string }>
  order: string
  /** 既有头像/状态色（青尾 cyan / 其余 vio）；不新增颜色。 */
  tone: MonkeySquadMemberTone
  status: MonkeySquadStatus
  task?: MonkeySquadTask
  /** 已绑定该作者的 queued 新闻 run 数（analysisRuns 可读时给真实值）。 */
  queuedCount?: number
  unknownReason?: 'analysis-runs-unavailable' | 'task-registry-unavailable' | 'no-source'
}>

export type MonkeySquadStatusSources = Readonly<{
  analysisRuns: 'available' | 'unavailable'
  taskRegistry: 'available' | 'unavailable'
}>

export type MonkeySquadStatusResult =
  | Readonly<{
    state: 'available'
    asOf: string
    members: readonly MonkeySquadMember[]
    sources: MonkeySquadStatusSources
  }>
  | Readonly<{ state: 'unavailable'; reason: string }>
