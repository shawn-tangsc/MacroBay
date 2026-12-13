/**
 * 第 ⓪ 步 · 取申猴对这条新闻的判读（2026-12-13 用户：**直接调只读工具取已落库的内容，不现问**）。
 *
 * 读口核对（2026-12-13，逐个工具核过）：
 * - `get_news_material(itemId)`：**细判读**在这里。表 `news_material` 一行一个字段，含判读时间、事件类、
 *   实体、量级、系统性、市场敏感度、谁最关心、值不值得深读与理由、这条新闻是什么、影响哪些市场、
 *   传导、读数核对、什么情况下会变、经济影响、要不要转深评与理由；
 * - `get_news_sentiment_item(itemId)`：只有浅字段（标题／来源／发布时间／多空判定／正文摘录），不够这一单用；
 * - `get_latest_conclusion` / `get_market_analysis_context`：是别的读口，不落这条新闻的细判读。
 *
 * 所以这里读 `get_news_material` 的那张表，字段归位复用 `readNewsMaterialsOf`（不另写解析）。
 * 拿不到就如实写原因，**不编、不拿 ask_bot 现问补一份**。
 */
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { NewsMaterialSource } from '../../../contracts/newsMaterialFields'
import { readNewsMaterialsOf, type NewsMaterials, type NewsMaterialStoredRow } from '../store/newsMaterialStore'
import { newsDatabasePathOf, type PostGenerationMaterial } from './postGenerationMaterial'

export type PostGenerationJudgement = Readonly<{
  state: 'available' | 'unavailable'
  /** 读的是哪个口（写进记录，核账用）。 */
  source: 'get_news_material'
  itemId: string
  message?: string
  /** 一行一项的成段判读（给群里与记录看）。 */
  text: string
  material?: Readonly<Record<string, unknown>>
}>

const lineOf = (label: string, value: string | number | boolean | readonly string[] | undefined): string | undefined => {
  if (value === undefined) return undefined
  if (Array.isArray(value)) return value.length === 0 ? undefined : `${label}：${value.join('、')}`
  if (typeof value === 'boolean') return `${label}：${value ? '是' : '否'}`
  const text = String(value).trim()
  return text === '' ? undefined : `${label}：${text}`
}

/** 事件类原始码 → 人话（用户 2026-12-13：码不许顶到屏幕上）。 */
const EVENT_KIND_TEXT: Readonly<Record<string, string>> = {
  policy: '政策', regulation: '监管', macro: '宏观数据', token: '代币事件',
  unlock: '解锁/解禁', hack: '安全事件', listing: '上币/下架', institutional: '机构动向', market: '盘面异动'
}
const humanEventKindOf = (value: string | undefined): string | undefined => {
  if (value === undefined || value.trim() === '') return undefined
  return EVENT_KIND_TEXT[value.trim().toLowerCase()] ?? '其他事件'
}

/** 判读字段 → 一行一项（字段名与 `get_news_material` 的返回同一套，不另起词）。 */
export function judgementTextOf(materials: NewsMaterials): string {
  const text = materials.text
  const list = (name: string): readonly string[] | undefined => materials.lists[name]
  const number = (name: string): number | undefined => materials.numbers[name]
  const flag = (name: string): boolean | undefined => materials.booleans[name]
  return [
    lineOf('判读时间', materials.judgedAt),
    lineOf('事件类', humanEventKindOf(text['event_kind'])),
    lineOf('实体', list('entity')),
    lineOf('量级', number('magnitude')),
    lineOf('系统性', flag('systemic')),
    lineOf('市场敏感度', materials.sensitivity),
    lineOf('谁最关心', text['audience']),
    lineOf('这条新闻是什么', text['interpretation_fact']),
    lineOf('影响哪些市场', list('market')),
    lineOf('传导', text['transmission']),
    lineOf('读数核对', text['reading_verdict']),
    lineOf('读数矛盾', flag('reading_contradiction')),
    lineOf('什么情况下会变', text['invalidation']),
    lineOf('经济影响', text['economic_impact']),
  ].filter((line): line is string => line !== undefined).join('\n')
}

/** 只读取一口 `news_material`：SQL 与 `createNewsMaterialStore().listByItem` 同形，归位仍走 `readNewsMaterialsOf`。 */
const listByItemOf = (database: import('node:sqlite').DatabaseSync, itemId: string): readonly NewsMaterialStoredRow[] => {
  const rows = database.prepare(`
    select item_id, field, source, ordinal, text_value, num_value, bool_value, unit, at
      from news_material where item_id = ? order by field asc, ordinal asc
  `).all(itemId) as Array<Record<string, unknown>>
  return rows.map((row) => ({
    itemId: String(row.item_id),
    field: String(row.field),
    source: String(row.source) as NewsMaterialSource,
    ordinal: Number(row.ordinal),
    ...(row.text_value == null ? {} : { textValue: String(row.text_value) }),
    ...(row.num_value == null ? {} : { numValue: Number(row.num_value) }),
    ...(row.bool_value == null ? {} : { boolValue: Number(row.bool_value) === 1 }),
    ...(row.unit == null ? {} : { unit: String(row.unit) }),
    at: String(row.at)
  }))
}

export function readJudgementOf(dataDir: string, material: PostGenerationMaterial): PostGenerationJudgement {
  const itemId = material.itemId.trim()
  if (itemId === '') {
    return Object.freeze({
      state: 'unavailable' as const,
      source: 'get_news_material' as const,
      itemId: '',
      message: '没有 item id，暂无法取细判读（无 id 的按标题＋时间查要等读口加上）',
      text: ''
    })
  }
  let database: import('node:sqlite').DatabaseSync | undefined
  try {
    database = openSqliteDatabase(newsDatabasePathOf(dataDir), { readOnly: true })
    const materials = readNewsMaterialsOf({ listByItem: (id) => listByItemOf(database!, id) }, itemId)
    if (materials === undefined) {
      return Object.freeze({
        state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
        message: '读不到申猴判读：库里没有这条素材', text: ''
      })
    }
    const text = judgementTextOf(materials)
    if (text === '') {
      return Object.freeze({
        state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
        message: '读不到申猴判读：这条没有可用的判读字段', text: ''
      })
    }
    return Object.freeze({
      state: 'available' as const,
      source: 'get_news_material' as const,
      itemId,
      text,
      material: Object.freeze({
        ...materials.text,
        ...materials.numbers,
        ...materials.booleans,
        ...materials.lists,
        ...(materials.sensitivity === undefined ? {} : { sensitivity: materials.sensitivity }),
        ...(materials.judgedAt === undefined ? {} : { judgedAt: materials.judgedAt }),
        ...(materials.failed.length === 0 ? {} : { failedFields: materials.failed })
      })
    })
  } catch (error) {
    return Object.freeze({
      state: 'unavailable' as const, source: 'get_news_material' as const, itemId,
      message: `读不到申猴判读：${error instanceof Error ? error.message : String(error)}`,
      text: ''
    })
  } finally {
    try {
      database?.close()
    } catch {
      // 关不掉不影响读到的结果。
    }
  }
}

