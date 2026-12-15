import type { NotificationRecord } from '../contracts/notificationContracts'

/**
 * 报警的**根源—从属**表与抑制判定（2026-12-11 遥信模型，Chief 裁定）。
 *
 * 两条纪律：
 * 1. **只在同一对象内成对**：根与从属必须指向同一个对象（同一个源、同一条通道）。
 *    跨对象压报警会把没修好的东西藏起来——模型/接口失败不算任何对象的从属。
 * 2. **只压上送，不压列表**：从属报警照常写入中心（读者能看到全貌），只是不推手机/桌面；
 *    根源清除后，仍 active 的从属恢复正常上送。电力的声光只报根源，报警表仍旧是全的。
 */
export type AlarmCascadePair = Readonly<{
  /** 根源报警的事件类型。 */
  rootEventTypeId: string
  /** 从属报警的事件类型。 */
  childEventTypeId: string
  /** 两条报警共用的对象变量名（同一条源 / 同一条通道）。 */
  sameVar: string
}>

/**
 * 平台自己能命名的成对关系。**产品事件的根—从属由产品注册**（见 `registerAlarmCascadePairs`）：
 * 平台代码里出现产品事件名会被 boundary 守卫拦下，而且跨产品的映射不该由平台维护。
 */
const platformPairs: AlarmCascadePair[] = Object.freeze([
  {
    rootEventTypeId: 'platform.channel.connection-lost',
    childEventTypeId: 'platform.channel.push-suspended',
    sameVar: 'channelId'
  }
]) as unknown as AlarmCascadePair[]

const registeredPairs: AlarmCascadePair[] = []

/** 产品侧注册自己的根—从属关系（装配期调用一次；同一对重复注册按第一次生效）。 */
export function registerAlarmCascadePairs(pairs: readonly AlarmCascadePair[]): void {
  for (const pair of pairs) {
    if (registeredPairs.some((existing) => existing.rootEventTypeId === pair.rootEventTypeId && existing.childEventTypeId === pair.childEventTypeId)) continue
    registeredPairs.push(pair)
  }
}

function allPairs(): readonly AlarmCascadePair[] {
  return [...platformPairs, ...registeredPairs]
}

export const ALARM_CASCADE_PAIRS: readonly AlarmCascadePair[] = { [Symbol.iterator]: () => allPairs()[Symbol.iterator]() } as unknown as readonly AlarmCascadePair[]

/** `productId|template` 里的模板部分：报警身份的比较只需要模板与变量。 */
export function dedupeTemplateOf(dedupeKey: string): string {
  const index = dedupeKey.indexOf('|')
  return index < 0 ? dedupeKey : dedupeKey.slice(index + 1)
}

/** 把模板里的 `{var}` 换成实际值，得到这条报警应有的 dedupeKey 模板段。 */
export function renderAlarmTemplate(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/gu, (whole, name: string) => vars[name] ?? whole)
}

/**
 * 这次提交的从属报警要不要**压住上送**：同一对象上已有 active 的根源报警就压。
 * 返回被压的根源报警（供诊断），没有就返回 null。
 */
export function cascadeSuppressorOf(input: {
  records: readonly NotificationRecord[]
  eventTypeId: string
  vars: Readonly<Record<string, string>>
  catalog: { get: (id: string) => { dedupeKeyTemplate?: string } | undefined }
}): NotificationRecord | null {
  const pairs = allPairs().filter((pair) => pair.childEventTypeId === input.eventTypeId)
  if (pairs.length === 0) return null
  for (const pair of pairs) {
    const objectId = input.vars[pair.sameVar]
    if (objectId === undefined) continue
    const rootTemplate = input.catalog.get(pair.rootEventTypeId)?.dedupeKeyTemplate
    if (rootTemplate === undefined) continue
    const wanted = renderAlarmTemplate(rootTemplate, { [pair.sameVar]: objectId })
    const root = input.records.find((record) =>
      record.eventTypeId === pair.rootEventTypeId
      && record.clearedAt === undefined
      && dedupeTemplateOf(record.dedupeKey ?? '') === wanted)
    if (root !== undefined) return root
  }
  return null
}
