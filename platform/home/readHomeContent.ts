/**
 * 首页静态内容的校验：**形状坏不抛异常**，返回「坏在哪」。
 *
 * 为什么不是 try/catch 契约：「没有贡献」与「贡献坏了」是两件不同的事实，页面要给两种不同状态
 * （空态 / 错误态）。抛异常会把「记得 catch」变成正确性的前提，忘一次就是白屏。
 *
 * 两条对外入口，职责不合并：
 *  - `readHomeScreenSnapshot(value)`：只校验形状，坏就 `null`；
 *  - `readHomeContentModule(loaded)`：从模块对象里取 `homeContent` 再校验，回 `{ ok, value|reason }`。
 *
 * 未知键一律拒绝：拼错的字段不能静默变成空，那是「看着有值、其实没读到」的经典来源。
 */
import {
  HOME_FLOW_KINDS,
  HOME_FLOW_TONES,
  HOME_FLOAT_TONES,
  HOME_ROLE_KINDS,
  HOME_ROLE_LIMIT,
  HOME_ROLE_STATUSES,
  HOME_TASK_TONES,
  HOME_TERMINAL_PART_KINDS,
  type HomeDutyStrip,
  type HomeFloat,
  type HomeFlow,
  type HomeFlowKind,
  type HomeFlowTone,
  type HomeFloatTone,
  type HomeRole,
  type HomeRoleKind,
  type HomeRoleStatus,
  type HomeScreenSnapshot,
  type HomeTask,
  type HomeTaskTone,
  type HomeTerminalLine,
  type HomeTerminalPart,
  type HomeTerminalPartKind,
  type HomeUsageCopy
} from './contracts'
import type { LocalizedText } from '../product-manifest'

export type HomeContentReadResult =
  | Readonly<{ ok: true; value: HomeScreenSnapshot }>
  | Readonly<{ ok: false; reason: string }>

class ReadFailure extends Error {}

function fail(where: string, message: string): never {
  throw new ReadFailure(`${where}: ${message}`)
}

function objectOf(value: unknown, where: string, allowed: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(where, 'must be an object')
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) fail(where, `unknown key "${key}"`)
  }
  return record
}

function stringOf(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) fail(where, 'must be a non-empty string')
  return value
}

function textOf(value: unknown, where: string): LocalizedText {
  const record = objectOf(value, where, ['zh-CN', 'en-US'])
  return Object.freeze({
    'zh-CN': stringOf(record['zh-CN'], `${where}.zh-CN`),
    'en-US': stringOf(record['en-US'], `${where}.en-US`)
  })
}

function textsOf(value: unknown, where: string): readonly LocalizedText[] {
  if (!Array.isArray(value)) fail(where, 'must be an array')
  return Object.freeze(value.map((entry, index) => textOf(entry, `${where}[${index}]`)))
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], where: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail(where, `must be one of ${allowed.join(' | ')}`)
  }
  return value as T
}

function optionalOneOf<T extends string>(value: unknown, allowed: readonly T[], where: string): T | undefined {
  return value === undefined ? undefined : oneOf(value, allowed, where)
}

function finiteNumberOf(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(where, 'must be a finite number')
  return value
}

function arrayOf(value: unknown, where: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(where, 'must be an array')
  return value
}

function parseRole(entry: unknown, where: string): HomeRole {
  const record = objectOf(entry, where, [
    'id', 'kind', 'name', 'roleTitle', 'status', 'accent', 'roleColor', 'avatarUrl', 'ordinal', 'channels', 'usagePercent'
  ])
  const usagePercent = record.usagePercent
  if (usagePercent !== undefined) {
    const percent = finiteNumberOf(usagePercent, `${where}.usagePercent`)
    if (percent < 0 || percent > 100) fail(`${where}.usagePercent`, 'must be between 0 and 100')
  }
  return Object.freeze({
    id: stringOf(record.id, `${where}.id`),
    kind: oneOf<HomeRoleKind>(record.kind, HOME_ROLE_KINDS, `${where}.kind`),
    name: textOf(record.name, `${where}.name`),
    roleTitle: textOf(record.roleTitle, `${where}.roleTitle`),
    status: oneOf<HomeRoleStatus>(record.status, HOME_ROLE_STATUSES, `${where}.status`),
    accent: stringOf(record.accent, `${where}.accent`),
    ...(record.roleColor === undefined ? {} : { roleColor: stringOf(record.roleColor, `${where}.roleColor`) }),
    ...(record.avatarUrl === undefined ? {} : { avatarUrl: stringOf(record.avatarUrl, `${where}.avatarUrl`) }),
    ...(record.ordinal === undefined ? {} : { ordinal: stringOf(record.ordinal, `${where}.ordinal`) }),
    ...(record.channels === undefined ? {} : { channels: textsOf(record.channels, `${where}.channels`) }),
    ...(usagePercent === undefined ? {} : { usagePercent: finiteNumberOf(usagePercent, `${where}.usagePercent`) })
  })
}

function parseTask(entry: unknown, where: string, roleIds: ReadonlySet<string>): HomeTask {
  const record = objectOf(entry, where, [
    'id', 'day', 'actorName', 'actorId', 'job', 'time', 'badge', 'tone', 'tokenLabel', 'title', 'note'
  ])
  const actorId = record.actorId === undefined ? undefined : stringOf(record.actorId, `${where}.actorId`)
  if (actorId !== undefined && !roleIds.has(actorId)) fail(`${where}.actorId`, `unknown role id "${actorId}"`)
  return Object.freeze({
    id: stringOf(record.id, `${where}.id`),
    day: stringOf(record.day, `${where}.day`),
    actorName: textOf(record.actorName, `${where}.actorName`),
    ...(actorId === undefined ? {} : { actorId }),
    job: textOf(record.job, `${where}.job`),
    time: stringOf(record.time, `${where}.time`),
    badge: textOf(record.badge, `${where}.badge`),
    ...(record.tone === undefined ? {} : { tone: oneOf<HomeTaskTone>(record.tone, HOME_TASK_TONES, `${where}.tone`) }),
    ...(record.tokenLabel === undefined
      ? {}
      : { tokenLabel: textOf(record.tokenLabel, `${where}.tokenLabel`) }),
    ...(record.title === undefined ? {} : { title: textOf(record.title, `${where}.title`) }),
    ...(record.note === undefined ? {} : { note: textOf(record.note, `${where}.note`) })
  })
}

function parseTerminalPart(entry: unknown, where: string): HomeTerminalPart {
  const record = objectOf(entry, where, ['kind', 'text'])
  return Object.freeze({
    kind: oneOf<HomeTerminalPartKind>(record.kind, HOME_TERMINAL_PART_KINDS, `${where}.kind`),
    text: textOf(record.text, `${where}.text`)
  })
}

function parseTerminalLine(entry: unknown, where: string): HomeTerminalLine {
  const record = objectOf(entry, where, ['text', 'roleColor', 'routine', 'parts'])
  if (record.routine !== undefined && record.routine !== true) fail(`${where}.routine`, 'must be true when present')
  const parts = record.parts === undefined
    ? undefined
    : arrayOf(record.parts, `${where}.parts`).map((part, index) =>
        parseTerminalPart(part, `${where}.parts[${index}]`)
      )
  const roleColor = record.roleColor === undefined ? undefined : stringOf(record.roleColor, `${where}.roleColor`)
  return Object.freeze({
    text: textOf(record.text, `${where}.text`),
    ...(roleColor === undefined ? {} : { roleColor }),
    ...(record.routine === true ? { routine: true as const } : {}),
    ...(parts === undefined ? {} : { parts: Object.freeze(parts) })
  })
}

function parseFlow(entry: unknown, where: string, roleIds: ReadonlySet<string>): HomeFlow {
  const record = objectOf(entry, where, ['kind', 'from', 'to', 'label', 'title', 'tone', 'toStatus'])
  const kind = oneOf<HomeFlowKind>(record.kind, HOME_FLOW_KINDS, `${where}.kind`)
  const from = record.from === undefined ? undefined : stringOf(record.from, `${where}.from`)
  const to = record.to === undefined ? undefined : stringOf(record.to, `${where}.to`)
  if (kind === 'external') {
    // 对外流程从「对外频道」那一格向外发，两端都不由数据指（设计稿原文只有 kind/from=master 的旧写法，
    // 引擎按座位性质定位）。写了端点就是错的定位口径，两支都拒。
    if (from !== undefined) fail(`${where}.from`, 'external flow must not name a source role')
    if (to !== undefined) fail(`${where}.to`, 'external flow must not name a target role')
  } else {
    if (from === undefined) fail(`${where}.from`, 'must name a source role')
    if (to === undefined) fail(`${where}.to`, 'must name a target role')
  }
  for (const id of [from, to]) {
    if (id !== undefined && !roleIds.has(id)) fail(where, `unknown role id "${id}"`)
  }
  return Object.freeze({
    kind,
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    label: textOf(record.label, `${where}.label`),
    title: textOf(record.title, `${where}.title`),
    ...(record.tone === undefined ? {} : { tone: oneOf<HomeFlowTone>(record.tone, HOME_FLOW_TONES, `${where}.tone`) }),
    ...(record.toStatus === undefined
      ? {}
      : { toStatus: oneOf<HomeRoleStatus>(record.toStatus, HOME_ROLE_STATUSES, `${where}.toStatus`) })
  })
}

function parseFloat(entry: unknown, where: string, roleIds: ReadonlySet<string>): HomeFloat {
  const record = objectOf(entry, where, ['text', 'follow', 'dx', 'dy', 'tone'])
  const follow = record.follow === undefined ? undefined : stringOf(record.follow, `${where}.follow`)
  if (follow !== undefined && !roleIds.has(follow)) fail(`${where}.follow`, `unknown role id "${follow}"`)
  return Object.freeze({
    text: textOf(record.text, `${where}.text`),
    ...(follow === undefined ? {} : { follow }),
    ...(record.dx === undefined ? {} : { dx: finiteNumberOf(record.dx, `${where}.dx`) }),
    ...(record.dy === undefined ? {} : { dy: finiteNumberOf(record.dy, `${where}.dy`) }),
    ...(record.tone === undefined ? {} : { tone: oneOf<HomeFloatTone>(record.tone, HOME_FLOAT_TONES, `${where}.tone`) })
  })
}

function parseDuty(value: unknown, roleIds: ReadonlySet<string>): HomeDutyStrip {
  const record = objectOf(value, 'duty', ['actorId', 'label', 'facts'])
  const actorId = record.actorId === undefined ? undefined : stringOf(record.actorId, 'duty.actorId')
  if (actorId !== undefined && !roleIds.has(actorId)) fail('duty.actorId', `unknown role id "${actorId}"`)
  return Object.freeze({
    ...(actorId === undefined ? {} : { actorId }),
    label: textOf(record.label, 'duty.label'),
    facts: textsOf(record.facts, 'duty.facts')
  })
}

function parseUsage(value: unknown): HomeUsageCopy {
  const record = objectOf(value, 'usage', ['title', 'meta'])
  return Object.freeze({
    title: textOf(record.title, 'usage.title'),
    meta: textOf(record.meta, 'usage.meta')
  })
}

function parseSnapshot(value: unknown): HomeScreenSnapshot {
  const record = objectOf(value, 'homeContent', [
    'title', 'terminalTitle', 'terminalIntro', 'duty', 'usage', 'roles', 'tasks', 'flows', 'floats',
    'externalLinks'
  ])

  const roles = arrayOf(record.roles, 'roles').map((entry, index) => parseRole(entry, `roles[${index}]`))
  if (roles.length === 0) fail('roles', 'must contain at least one role')
  if (roles.length > HOME_ROLE_LIMIT) fail('roles', `must not exceed ${HOME_ROLE_LIMIT} seats`)
  const roleIds = new Set(roles.map((role) => role.id))
  if (roleIds.size !== roles.length) fail('roles', 'role ids must be unique')

  const externalLinks =
    record.externalLinks === undefined
      ? undefined
      : Object.freeze(
          arrayOf(record.externalLinks, 'externalLinks').map((entry, index) => {
            const id = stringOf(entry, `externalLinks[${index}]`)
            if (!roleIds.has(id)) fail(`externalLinks[${index}]`, `unknown role id "${id}"`)
            return id
          })
        )

  return Object.freeze({
    title: textOf(record.title, 'title'),
    terminalTitle: textOf(record.terminalTitle, 'terminalTitle'),
    terminalIntro: Object.freeze(
      arrayOf(record.terminalIntro, 'terminalIntro').map((entry, index) => parseTerminalLine(entry, `terminalIntro[${index}]`))
    ),
    duty: parseDuty(record.duty, roleIds),
    usage: parseUsage(record.usage),
    roles: Object.freeze(roles),
    tasks: Object.freeze(
      arrayOf(record.tasks, 'tasks').map((entry, index) => parseTask(entry, `tasks[${index}]`, roleIds))
    ),
    flows: Object.freeze(arrayOf(record.flows, 'flows').map((entry, index) => parseFlow(entry, `flows[${index}]`, roleIds))),
    ...(record.floats === undefined
      ? {}
      : {
          floats: Object.freeze(
            arrayOf(record.floats, 'floats').map((entry, index) => parseFloat(entry, `floats[${index}]`, roleIds))
          )
        }),
    ...(externalLinks === undefined ? {} : { externalLinks })
  })
}

/** 只校验形状：坏就 `null`。调用方把它当成「这份贡献不能用」。 */
export function readHomeScreenSnapshot(value: unknown): HomeScreenSnapshot | null {
  try {
    return parseSnapshot(value)
  } catch {
    // 非 ReadFailure 的异常（例如实现里漏了个属性访问）同样按「形状不可用」处理：
    // 页面对形状的态度只有一种——坏了就不用，绝不让半个快照进渲染。
    return null
  }
}

/**
 * 从产品内容模块（`import()` 的命名空间）里取 `homeContent` 再校验。
 *
 * 两条失败路径**分开**：没有贡献（`absent`）与贡献坏了（`invalid`）——理由不同，界面状态也不同。
 */
export function readHomeContentModule(loaded: unknown): HomeContentReadResult {
  if (typeof loaded !== 'object' || loaded === null) {
    return Object.freeze({ ok: false, reason: 'module is not an object' })
  }
  const homeContent = (loaded as Record<string, unknown>).homeContent
  if (homeContent === undefined) return Object.freeze({ ok: false, reason: 'module exports no homeContent' })
  try {
    return Object.freeze({ ok: true, value: parseSnapshot(homeContent) })
  } catch (error) {
    return Object.freeze({ ok: false, reason: error instanceof Error ? error.message : 'invalid homeContent' })
  }
}
