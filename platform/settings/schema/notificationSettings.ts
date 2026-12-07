import {
  createDefaultNotificationRuntimeSettings,
  type NotificationRuntimeSettings
} from '@platform/notifications/contracts/notificationContracts'

/**
 * 应用设置里「通知」这一组：形状直接就是通知运行时的契约，这里只做转出。
 *
 * 为什么单独成文件：`appSettings.ts` 已经超过体积门禁的 500 行上限，而通知这一组是
 * 一个**完整的类别**（形状 + 归一 + 两张子表的归一），整块搬走不会把任何对象切成两半。
 * 搬出来之后 `appSettings.ts` 只保留「通知设置存在这里」这一条事实与转出。
 */
export type NotificationSettings = NotificationRuntimeSettings

/**
 * 通知设置里**类型认识**的字段登记表。列表之外的键照旧保留（见下面的说明），但会回报一次。
 *
 * 为什么是对象而不是手写数组：这个白名单就是上次静默丢数据的根因——**每加一个字段都要人记得
 * 回来加一行**，漏一次就读回来没有、还不报错。`satisfies Record<keyof NotificationSettings, true>`
 * 把「登记是否齐全」交给编译器：类型里新增一个字段而这里没跟上，`tsc` 当场红（缺键）；
 * 这里写了一个类型里没有的键，也当场红（多键）。字段清单由它的键派生，不存在第二处手抄。
 */
const NOTIFICATION_SETTING_FIELDS = {
  desktopEnabled: true,
  toastEnabled: true,
  popupEnabled: true,
  channelEvents: true,
  surfaceSelections: true,
  push: true,
  retentionDays: true,
  defaultSnoozeMinutes: true,
  quietHours: true,
  minimumDisruptivePriority: true,
  productPermissions: true
} as const satisfies Record<keyof NotificationSettings, true>

/**
 * 免打扰时段：**默认没有**（用户 2026-12-07：不允许默认 22:00–次日 08:00）。
 *
 * 三条硬规矩，每条都对应一次会被误读的情形：
 *
 * - **没写过就是没有**（`undefined`），不是「用默认窗口」：悄悄替读者挡掉整夜通知，是这一版
 *   最不能接受的默认值。此前的 `?? '22:00'` / `?? '08:00'` 兜底就是这个「静悄悄替你静音」。
 * - **开着但时间不全或起止相同 → 落成关闭**，不猜窗口：开着却缺时间，猜一个等于凭空白名单；
 *   起止相同（`22:00–22:00`）在运行时本来就判成「不在窗口内」，界面若还显示开启就是说谎。
 * - **关着时允许时间为空串**：它只是「上次填过什么」的残留，判定只看 `enabled`，
 *   但不许回落到 `defaults`——否则关掉一次之后又被旧窗口顶回去。
 */
const QUIET_HOURS_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

function normalizeQuietHours(
  raw: unknown,
  fallback: NotificationSettings['quietHours']
): NotificationSettings['quietHours'] {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'object') return fallback
  const candidate = raw as { enabled?: unknown; startLocalTime?: unknown; endLocalTime?: unknown }
  const start =
    typeof candidate.startLocalTime === 'string' && QUIET_HOURS_TIME.test(candidate.startLocalTime)
      ? candidate.startLocalTime
      : null
  const end =
    typeof candidate.endLocalTime === 'string' && QUIET_HOURS_TIME.test(candidate.endLocalTime)
      ? candidate.endLocalTime
      : null
  const off: NotificationSettings['quietHours'] = {
    enabled: false,
    startLocalTime: start ?? '',
    endLocalTime: end ?? ''
  }
  if (candidate.enabled !== true) return off
  if (start === null || end === null || start === end) return off
  return { enabled: true, startLocalTime: start, endLocalTime: end }
}

/** 派生出来的成员判定表：归一化只查这一处，不再维护第二份清单。 */
const KNOWN_NOTIFICATION_SETTING_FIELDS: ReadonlySet<string> = new Set(Object.keys(NOTIFICATION_SETTING_FIELDS))

/**
 * 通知设置的归一化：**已知字段严格校验，未知字段原样保留**。
 *
 * 为什么保留未知字段：这张表以前是纯白名单，每加一个字段都要人记得回来加一行，漏一次就
 * **静默丢数据**——`channelEvents`（情报四条「推不推手机」）丢了整整一版，`surfaceSelections`
 * （表面选择）一进来就丢，用户的症状是「勾了弹回去、点了没反应」。保留之后，最坏情况是
 * 「值存住了但还没人读」（可查），而不是「值被丢掉」（不可查）。
 *
 * **保留不等于默认它对**：这些字段名会被回报一次（每个名字只报一次），拼错的键不会永久潜伏
 * 而没人知道。已知字段的校验一点没放松——类型不对照旧回落默认，不会被当成「未知」留下来。
 */
export function normalizeNotificationSettings(
  value: unknown,
  // 默认值直接取通知契约自己的默认：此前走 `createDefaultAppSettings().notifications`，
  // 为了拿到这一组而把整棵设置树构造一遍；搬出本文件后也必须断开这条反向依赖。
  defaults: NotificationSettings = createDefaultNotificationRuntimeSettings(),
  onUnknownField?: (field: string) => void
): NotificationSettings {
  if (!value || typeof value !== 'object') return defaults
  const candidate = value as Partial<NotificationSettings> & Record<string, unknown>
  const known: NotificationSettings = {
    desktopEnabled: typeof candidate.desktopEnabled === 'boolean' ? candidate.desktopEnabled : defaults.desktopEnabled,
    toastEnabled: typeof candidate.toastEnabled === 'boolean' ? candidate.toastEnabled : defaults.toastEnabled,
    popupEnabled: typeof candidate.popupEnabled === 'boolean' ? candidate.popupEnabled : defaults.popupEnabled,
    // 通道选择：空字符串视为未选（null 即关，不另加 enabled 布尔，契约 §2）。
    push: {
      channelId:
        typeof candidate.push?.channelId === 'string' && candidate.push.channelId.length > 0
          ? candidate.push.channelId
          : null
    },
    retentionDays:
      typeof candidate.retentionDays === 'number' && candidate.retentionDays > 0
        ? Math.min(90, Math.round(candidate.retentionDays))
        : defaults.retentionDays,
    defaultSnoozeMinutes:
      typeof candidate.defaultSnoozeMinutes === 'number' && candidate.defaultSnoozeMinutes > 0
        ? Math.round(candidate.defaultSnoozeMinutes)
        : defaults.defaultSnoozeMinutes,
    quietHours: normalizeQuietHours(candidate.quietHours, defaults.quietHours),
    minimumDisruptivePriority: candidate.minimumDisruptivePriority ?? defaults.minimumDisruptivePriority,
    productPermissions: candidate.productPermissions ?? defaults.productPermissions,
    // 下面两行曾经都缺着。写法是白名单：没列进来的字段在读回时被丢掉——写进去了、重启后没有，
    // 页面把勾冲掉，表现是「这一格点了不能改」，而且不报错。
    //
    // - `channelEvents`（情报四条「推不推手机」）从上一版起就在丢，比「通知方式」那一排更早；
    // - `surfaceSelections`（第三层「发到哪些地方」）是这次新加的字段，一进来就丢。
    channelEvents: normalizeChannelEvents(candidate.channelEvents),
    surfaceSelections: normalizeSurfaceSelections(candidate.surfaceSelections)
  }

  // 未知字段原样留下（深拷贝，别把读进来的引用直接交出去），并回报字段名。
  const preserved: Record<string, unknown> = {}
  for (const [field, raw] of Object.entries(candidate)) {
    if (KNOWN_NOTIFICATION_SETTING_FIELDS.has(field)) continue
    preserved[field] = cloneJsonValue(raw)
    onUnknownField?.(field)
  }
  return Object.keys(preserved).length === 0 ? known : { ...known, ...preserved }
}

/** JSON 形状的深拷贝：设置文件只存 JSON，走这一条就够，不引第三方深合并。 */
function cloneJsonValue<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
}

/**
 * 「推不推手机」那张表（契约 §5.4）的归一：值只收布尔，别的键丢掉。
 *
 * 它和 `surfaceSelections` 是同一个病：白名单里没列，写进去就被静默丢掉——
 * 四条开关重启后全部回默认，读者会以为「这软件记不住我选的」。
 */
function normalizeChannelEvents(value: unknown): NotificationSettings['channelEvents'] {
  if (!value || typeof value !== 'object') return undefined
  const out: Record<string, boolean> = {}
  for (const [eventId, enabled] of Object.entries(value as Record<string, unknown>)) {
    if (typeof enabled === 'boolean') out[eventId] = enabled
  }
  return Object.keys(out).length === 0 ? undefined : out
}

/**
 * 表面选择的白名单归一：只留三个可逐事件选的面的布尔值，别的键一律丢。
 *
 * 丢未知键是故意的：越权面（例如某条没批的 `desktop`）本来也不该落盘；读端还会再夹一次，
 * 但落盘就不该留它——「存了一份不生效的配置」比「没存」更难查。
 */
function normalizeSurfaceSelections(
  value: unknown
): NotificationSettings['surfaceSelections'] {
  if (!value || typeof value !== 'object') return undefined
  const out: Record<string, { channel?: boolean; toast?: boolean; desktop?: boolean }> = {}
  for (const [key, selection] of Object.entries(value as Record<string, unknown>)) {
    if (!selection || typeof selection !== 'object') continue
    const entry = selection as Record<string, unknown>
    const normalized: { channel?: boolean; toast?: boolean; desktop?: boolean } = {}
    for (const surface of ['channel', 'toast', 'desktop'] as const) {
      if (typeof entry[surface] === 'boolean') normalized[surface] = entry[surface]
    }
    if (Object.keys(normalized).length > 0) out[key] = normalized
  }
  return Object.keys(out).length === 0 ? undefined : out
}
