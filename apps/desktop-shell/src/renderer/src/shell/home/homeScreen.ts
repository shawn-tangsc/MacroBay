/**
 * 首页（总览页）的**快照形状**：壳层只按这份数据渲染，自己不含任何角色名/产品词。
 *
 * 这是页面自己的输入契约（props），不是跨模块契约：谁提供它、用什么名字注册，由产品侧静态贡献
 * 决定（架构师定形状）；壳这边只保证「给一份快照就画这一页、没给就什么都不编」。
 *
 * 静态版口径（用户 2026-12-17）：不接 IPC、不接存储、不发请求——快照是纯常量。
 * 所以类型里没有任何 Promise/函数/时间戳来源，只有一个不可变的只读对象。
 */

/** 节点身份：调配中枢 / 对外频道 / 岗位成员。只影响尺寸与样式分支，不携带业务含义。 */
export type HomeRoleKind = 'chief' | 'master' | 'member'

/** 角色状态是**固定枚举**（用户 2026-11-11）：词由壳的文案表给，数据只给值。 */
export type HomeRoleStatus = 'active' | 'busy' | 'done' | 'offline'

export type HomeRole = Readonly<{
  /** 稳定键，流程（flows）与工作记录靠它指向角色；壳不解释它的字面含义。 */
  id: string
  kind: HomeRoleKind
  /** 显示名（数据）。 */
  name: string
  /** 岗位/身份一行（数据）。 */
  roleTitle: string
  status: HomeRoleStatus
  /** 节点与卡片的主色（数据里给 CSS 颜色值）。 */
  accent: string
  /** 头像地址（由提供方按静态 import 解析后的 URL；缺省时节点退化、不编造图）。 */
  avatarUrl?: string
  /** 节点角标里的序号（如 `01`）；没有就不画。 */
  ordinal?: string
  /** 对外频道标签；只有 `master` 这一类会有。 */
  channels?: readonly string[]
  /** 卡片底部进度条百分比（0–100）；没有就不画条。 */
  usagePercent?: number
}>

export type HomeTaskTone = 'default' | 'token' | 'fail'

export type HomeTask = Readonly<{
  id: string
  /** 分组日期（读者可见的日期，原样显示）。 */
  day: string
  /** 归属角色的显示名（角色名 + 岗位，由快照给全，壳不再拼）。 */
  actorName: string
  /** 归属角色键；用于取头像，缺省时不画头像。 */
  actorId?: string
  job: string
  time: string
  badge: string
  tone?: HomeTaskTone
  tokenLabel?: string
  title?: string
  note?: string
}>

export type HomeTerminalTone = 'dim' | 'run' | 'ok' | 'gold' | 'mag'

export type HomeTerminalLine = Readonly<{ tone: HomeTerminalTone; text: string }>

export type HomeFlowTone = 'default' | 'gold' | 'mag' | 'lime'

export type HomeFlow = Readonly<{
  kind: 'dispatch' | 'handoff' | 'external'
  /** 起点角色键；`external` 只有终点。 */
  from?: string
  to?: string
  /** 包上的短标签。 */
  label: string
  /** 终端与浮层里的事件标题。 */
  title: string
  tone?: HomeFlowTone
  /** 到达后接收方进入的状态；缺省 `busy`（设计稿里只有一个特殊：编辑部接手后是进行中）。 */
  toStatus?: HomeRoleStatus
}>

export type HomeDutyStrip = Readonly<{
  actorId?: string
  /** 值班标签（由数据提供，壳不拼身份词）。 */
  label: string
  /** 右侧三项计数/时刻，原样显示（数据）。 */
  facts: readonly string[]
}>

/** 舞台上贴着某角色的短浮层。 */
export type HomeFloat = Readonly<{
  text: string
  /** 跟随哪个角色；缺省时贴旋转中心。 */
  follow?: string
  /** 相对跟随角色的偏移（像素）。 */
  dx?: number
  dy?: number
  tone?: 'hot' | 'gold'
}>

/** 舞台左上/右上 HUD：静态两句来自数据，动态部分由引擎自己算（不编数据）。 */
export type HomeHudCopy = Readonly<{
  busLine: string
  tagline: string
}>

export type HomeScreenSnapshot = Readonly<{
  /** 页头主标题与后面那截强调字。 */
  title: string
  titleAccent?: string
  /** 标题下方那行等宽小字（引擎会按拓扑计数重写，模板见 `topologyTemplate`）。 */
  subtitle?: string
  /** 拓扑读数模板，参数 `{hubs} {edges} {sats} {packets} {flow}`；不给就不必重写副标题。 */
  topologyTemplate?: string
  hud: HomeHudCopy
  /** 底部终端面板标题。 */
  terminalTitle: string
  /** 终端启幕行（数据给的原文，壳只上色）。 */
  terminalIntro: readonly HomeTerminalLine[]
  duty: HomeDutyStrip
  usage: Readonly<{ title: string; meta: string }>
  /** 顺序即布局槽位：中枢、对外频道、其后 12 个岗位。 */
  roles: readonly HomeRole[]
  tasks: readonly HomeTask[]
  flows: readonly HomeFlow[]
  /** 舞台上跟随角色的短浮层。 */
  floats?: readonly HomeFloat[]
  /** 对外频道直连的岗位键（画成金色虚线通道）。 */
  masterLinks?: readonly string[]
}>

/** 没有快照时的空形状：壳不编任何名字、不画任何假数。 */
export const EMPTY_HOME_SCREEN: HomeScreenSnapshot = Object.freeze({
  title: '',
  hud: Object.freeze({ busLine: '', tagline: '' }),
  terminalTitle: '',
  terminalIntro: Object.freeze([]),
  duty: Object.freeze({ label: '', facts: Object.freeze([]) }),
  usage: Object.freeze({ title: '', meta: '' }),
  roles: Object.freeze([]),
  tasks: Object.freeze([]),
  flows: Object.freeze([])
})

/** 角色状态词由壳的文案表给：这里是「状态值 → 文案键」的唯一映射。 */
export const HOME_STATUS_KEY: Readonly<Record<HomeRoleStatus, 'active' | 'busy' | 'done' | 'offline'>> =
  Object.freeze({
    active: 'active',
    busy: 'busy',
    done: 'done',
    offline: 'offline'
  })
