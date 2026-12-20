import { describe, expect, it } from 'vitest'

import { productText } from '../../../desktop/shared/i18n/productText'
import { resolveProductOrSentimentTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import {
  workLogAiActionStatuses, workLogDetailRefKinds, workLogEventKinds, workLogFieldMissingStates,
  workLogLifecycleStatuses, workLogRuleTriggerStatuses, workLogWritePoints
} from '@platform/agent-hall/contracts/workLog'
import { zodiacActorKeys } from '@products/market-intelligence/catalogs/zodiacActorKeys'
import { capabilityWorkLogActorDeclarations } from '@platform/agent-hall/contracts/capabilityWorkLogActors'

const workLogActors = capabilityWorkLogActorDeclarations
const enabledWorkLogActors = workLogActors.filter((actor) => actor.enabled)

/**
 * 十二生肖殿的登记守卫（设计 §4.1）。它守的不是「表里 12 行」这件事本身，而是四条**能反向变红**的差别：
 *
 * 1. 12 只**恰好各一条**，`actorKey` 与角色表的 `agentId` 同字（写错一个字母就是另一只生肖）；
 * 2. 灰着的两只（午马、亥猪）**没有任何写点**——灰是启用态，不是「日志里没有行」；
 * 3. `event_kind` / `status` 都在闭集内，没有任何一只自造状态词；
 * 4. 每个 `titleKey` 在中英两侧文案表里**都解析得出**——删一条标题键，这条用例必须红。
 *
 * 「不共用一套 payload 写法」由评审看登记表判，不靠词表守卫（设计 §4.1 末句）。
 */
type Language = keyof typeof productText

function textOf(language: Language, key: string): string | undefined {
  const value = resolveProductOrSentimentTextKey(language, key)
  return value === '' ? undefined : value
}

function declaration(actorKey: string) {
  const found = workLogActors.find((actor) => actor.actorKey === actorKey)
  if (found === undefined) throw new Error(`work-log-actor-unknown: ${actorKey}`)
  return found
}

describe('workLogActors 登记', () => {
  it('12 只恰好各一条，与 agentRoles 的 agentId 逐条同字同序', () => {
    expect(workLogActors.map((actor) => actor.actorKey)).toEqual(agentRoles.map((role) => role.agentId))
    expect(new Set(workLogActors.map((actor) => actor.actorKey)).size).toBe(12)
    expect(workLogActors.map((actor) => actor.actorKey)).toEqual([...zodiacActorKeys])
  })

  it('灰着的两只（午马、亥猪）没有任何写点、事件与标题', () => {
    const disabled = workLogActors.filter((actor) => !actor.enabled)
    expect(disabled.map((actor) => actor.actorKey)).toEqual(['zodiac-horse', 'zodiac-pig'])
    for (const actor of disabled) {
      expect(actor.writePoints, `${actor.actorKey} 不该有写点`).toEqual([])
      expect(actor.eventKinds, `${actor.actorKey} 不该产生事件`).toEqual([])
      expect(actor.titleKeys, `${actor.actorKey} 不该有行标题键`).toEqual([])
      expect(actor.payload.fields, `${actor.actorKey} 还没有记录结构`).toEqual([])
    }
    expect(enabledWorkLogActors.map((actor) => actor.actorKey))
      .toEqual(workLogActors.filter((actor) => actor.enabled).map((actor) => actor.actorKey))
  })

  it('启用的每只都声明了事件类型，写点与事件全在闭集内、不重复', () => {
    for (const actor of enabledWorkLogActors) {
      expect(actor.eventKinds.length, `${actor.actorKey} 没有事件类型`).toBeGreaterThan(0)
      for (const point of actor.writePoints) expect(workLogWritePoints).toContain(point)
      for (const kind of actor.eventKinds) expect(workLogEventKinds).toContain(kind)
      expect(new Set(actor.writePoints).size, `${actor.actorKey} 的写点重复`).toBe(actor.writePoints.length)
      expect(new Set(actor.eventKinds).size, `${actor.actorKey} 的事件类型重复`).toBe(actor.eventKinds.length)
    }
  })

  it('还没有后端的巳蛇是唯一没有写点的启用角色（发帖台未落，S2 不接）', () => {
    expect(
      enabledWorkLogActors.filter((actor) => actor.writePoints.length === 0).map((actor) => actor.actorKey)
    ).toEqual(['zodiac-snake'])
  })

  it('W1–W5 各自至少有一只启用中的生肖在用（W6 是补记，不归某一只，判据在 S2）', () => {
    const declared = new Set(enabledWorkLogActors.flatMap((actor) => actor.writePoints))
    // 守的是「每个写点都有人用」，不是「写点总数恰好是 5」：W7（丑牛上网取证，用户 2026-12-10）
    // 落地后，原来的整体相等把一份正确的登记判红了。
    for (const point of ['W1', 'W2', 'W3', 'W4', 'W5'] as const) {
      expect(declared, `${point} 没有生肖在用`).toContain(point)
    }
    expect(declared, 'W6 是补记，不归某一只').not.toContain('W6')
  })

  it('每个标题键在中英两侧文案表里都解析得出，并覆盖它声明的每种事件', () => {
    for (const actor of enabledWorkLogActors) {
      expect(actor.titleKeys.length, `${actor.actorKey} 没有标题键`).toBeGreaterThan(0)
      for (const key of actor.titleKeys) {
        expect(textOf('zh-CN', key), `${actor.actorKey} 的中文标题键不存在：${key}`).toBeDefined()
        expect(textOf('en-US', key), `${actor.actorKey} 的英文标题键不存在：${key}`).toBeDefined()
      }
      for (const kind of actor.eventKinds) {
        // 统一事件类型 `work` 的行标题仍按写点自己的后缀（.aiAction / .ruleTrigger / .webBackfill …）；
        // 旧种类保留原来的后缀判据（历史行渲染那几天一直用它）。
        if (kind === 'work') continue
        const suffix = kind === 'rule-trigger' ? '.ruleTrigger' : '.aiAction'
        expect(actor.titleKeys.some((key) => key.endsWith(suffix)), `${actor.actorKey} 缺少 ${kind} 的标题键`)
          .toBe(true)
      }
    }
  })

  it('抽屉只认 visible=true 且两语都解析得出的字段；指针类字段默认不显示', () => {
    // 指针类：读者拿它们做不了任何事，印出来就是「把内部 id 顶给读者」。
    const pointerFields = new Set(['snapshotId', 'snapshotHash', 'recordRef', 'itemId', 'releaseKey'])
    for (const actor of enabledWorkLogActors) {
      for (const field of actor.payload.fields) {
        expect(field.visible === true, `${actor.actorKey}.${field.name} 不该默认可见`).toBe(
          pointerFields.has(field.name) ? false : field.visible === true
        )
        if (pointerFields.has(field.name)) expect(field.visible ?? false, `${actor.actorKey}.${field.name} 是指针，不许可见`).toBe(false)
        if (field.visible !== true) continue
        expect(field.labelKeys?.length ?? 0, `${actor.actorKey}.${field.name} 可见却没有文案键`).toBeGreaterThan(0)
        for (const key of field.labelKeys ?? []) {
          expect(textOf('zh-CN', key), `${actor.actorKey}.${field.name} 的中文键不存在：${key}`).toBeDefined()
          expect(textOf('en-US', key), `${actor.actorKey}.${field.name} 的英文键不存在：${key}`).toBeDefined()
        }
        // 闭集码的值键同一条两语要求：声明了却解析不出，这一格要么空白、要么把内部码退回给读者。
        for (const key of Object.values(field.valueKeys ?? {})) {
          expect(textOf('zh-CN', key), `${actor.actorKey}.${field.name} 的中文值键不存在：${key}`).toBeDefined()
          expect(textOf('en-US', key), `${actor.actorKey}.${field.name} 的英文值键不存在：${key}`).toBeDefined()
        }
      }
    }
  })

  it('旧状态词与统一生命周期状态词在中英两侧都有句子', () => {
    for (const status of [...workLogRuleTriggerStatuses, ...workLogAiActionStatuses, ...workLogLifecycleStatuses]) {
      const key = `pages.intelligence.portal.dashboard.workLog.status.${status}`
      expect(textOf('zh-CN', key), `缺少中文状态词：${status}`).toBeDefined()
      expect(textOf('en-US', key), `缺少英文状态词：${status}`).toBeDefined()
    }
  })

  it('记录结构：至少一格、字段名不重、缺席词是四态之一、版本从 1 起', () => {
    for (const actor of enabledWorkLogActors) {
      expect(Number.isInteger(actor.payloadSchemaVersion), `${actor.actorKey} 的记录版本不是整数`).toBe(true)
      expect(actor.payloadSchemaVersion, `${actor.actorKey} 的记录版本小于 1`).toBeGreaterThanOrEqual(1)
      expect(actor.payload.fields.length, `${actor.actorKey} 没有记录字段`).toBeGreaterThan(0)
      expect(new Set(actor.payload.fields.map((field) => field.name)).size)
        .toBe(actor.payload.fields.length)
      for (const field of actor.payload.fields) {
        expect(field.records.length, `${actor.actorKey}.${field.name} 没写记什么`).toBeGreaterThan(0)
        expect(workLogFieldMissingStates, `${actor.actorKey}.${field.name} 的缺席词不在四态里`)
          .toContain(field.whenMissing)
      }
      expect(actor.detailRef.length, `${actor.actorKey} 没写指回什么`).toBeGreaterThan(0)
      for (const ref of actor.detailRef) expect(workLogDetailRefKinds).toContain(ref)
    }
  })

  it('每一条登记都写了「故意不记什么」', () => {
    for (const actor of workLogActors) {
      expect(actor.explicitlyExcluded.length, `${actor.actorKey} 缺 explicitlyExcluded`).toBeGreaterThan(0)
    }
  })

  it('按 actorKey 取登记取得到，取不到就抛', () => {
    expect(declaration('zodiac-goat').eventKinds).toEqual(['work'])
    expect(() => declaration('zodiac-cat')).toThrow(/work-log-actor-unknown/)
  })
})
