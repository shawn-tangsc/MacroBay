/**
 * 能力入口（驾驶舱）的注入端口 + **空实现**（设计 §5.5 / §9.3 / §11.1 表「点头像打开能力入口」）。
 *
 * `surfaces` 属于**能力**，按主代理人（lead）触发：殿里点某个 lead 的头像，平台拿它的
 * `capabilityId` 查这份端口——
 *  - 没注册端口 / 能力没声明 → `detail-only`：**只显示详情**，不假可点、不印占位；
 *  - 一个入口或标了 `primary` 的入口 → 直接开那一个；
 *  - 多个入口且没有 `primary` → `choose`（界面给选择菜单，C7 接注册表时落）；
 *  - 小弟不占格、不上殿，所以 surfaces 永远按能力挂、按 lead 触发（不挂到小弟上）。
 *
 * 本阶段只落端口形状与缺省行为，不接能力包注册表（C7 才把来源换成注册表），
 * 缺省没有任何副作用：不注册就不暴露、不打开空洞、不退回「打开产品页」这类猜测。
 */
export const HALL_SURFACE_KINDS = ['drawer', 'panel'] as const
export type HallSurfaceKind = (typeof HALL_SURFACE_KINDS)[number]

export type HallSurfaceTitle = Readonly<{ 'zh-CN': string; 'en-US': string }>

export type HallSurfaceDeclaration = Readonly<{
  id: string
  /** 声明这个入口的能力包 id；宿主用它拼生成的 lazy 装载表键 `${capabilityId}/${id}`。 */
  capabilityId: string
  kind: HallSurfaceKind
  title: HallSurfaceTitle
  component: Readonly<{ module: string; export: string }>
  data?: Readonly<{ entrypoints?: readonly string[] }>
  /** 一个能力多个入口时标主入口：有它就直接开；没有且多于一个时弹菜单。 */
  primary?: boolean
}>

export type HallSurfacesPort = Readonly<{
  /** 某能力声明的入口（按 capabilityId 查；殿上只有 lead 有头像可点）。 */
  surfacesOf: (capabilityId: string) => readonly HallSurfaceDeclaration[]
}>

export type HallSurfaceEntry =
  | Readonly<{ state: 'detail-only' }>
  | Readonly<{ state: 'open'; surface: HallSurfaceDeclaration }>
  | Readonly<{ state: 'choose'; surfaces: readonly HallSurfaceDeclaration[] }>

const EMPTY_SURFACES: readonly HallSurfaceDeclaration[] = Object.freeze([])

let port: HallSurfacesPort | undefined

/** 一次注册；重复注册是装配错误（fail-fast 抛错并点名），不许后者覆盖前者。 */
export function registerHallSurfacesPort(next: HallSurfacesPort): void {
  if (port !== undefined) throw new Error('agent-hall: surfaces port already registered')
  port = next
}

export function currentHallSurfacesPort(): HallSurfacesPort | undefined {
  return port
}

/** 缺省（端口没注册）或能力没声明：空数组，调用方只显示详情。 */
export function hallSurfacesOf(capabilityId: string | undefined): readonly HallSurfaceDeclaration[] {
  if (capabilityId === undefined || capabilityId.trim() === '') return EMPTY_SURFACES
  if (port === undefined) return EMPTY_SURFACES
  const surfaces = port.surfacesOf(capabilityId)
  return Object.freeze([...surfaces])
}

export function primaryHallSurfaceOf(surfaces: readonly HallSurfaceDeclaration[]): HallSurfaceDeclaration | undefined {
  return surfaces.find((surface) => surface.primary === true)
}

/**
 * 点头像时该做什么（同一处判据，界面不各算一遍）：
 * 没声明 → 只显示详情；有 primary → 开它；只有一个 → 开它；多个无 primary → 弹菜单。
 */
export function hallSurfaceEntryOf(capabilityId: string | undefined): HallSurfaceEntry {
  const surfaces = hallSurfacesOf(capabilityId)
  if (surfaces.length === 0) return Object.freeze({ state: 'detail-only' as const })
  const primary = primaryHallSurfaceOf(surfaces)
  if (primary !== undefined) return Object.freeze({ state: 'open' as const, surface: primary })
  if (surfaces.length === 1) return Object.freeze({ state: 'open' as const, surface: surfaces[0]! })
  return Object.freeze({ state: 'choose' as const, surfaces })
}

/** 仅供用例：清空注册表（模块级状态，用例间互不污染）。 */
export function resetHallSurfacesPortForTests(): void {
  port = undefined
}
