import type { ReactElement } from 'react'
import { workLogActors } from '../../../../contracts/workLogActors'
import { zodiacActorKeys } from '../../../../contracts/workLog'
import type { WorkLogPayloadField } from '../../../../contracts/workLog'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogReader'
import { registerZodiacHallDetailDefault } from './zodiacHallDetailRegistry'
import { NewsAnalysisDetailSlot, newsAnalysisDetailDataOf } from './newsAnalysisDetail/NewsAnalysisDetailSlot'
import { marketStateDetailContent } from './zodiacHallDetailMarketState'

/**
 * 殿详情的**默认内容**（2026-12-12，从 `ZodiacHall.tsx` 抽出来）：它已顶在 500 行门禁上，
 * 而 12 类的默认实现与发稿单的注册都只是「模块 → 渲染器」的登记，不参与外壳渲染。
 *
 * 顺序要紧：先给 12 类都登记默认实现（记录字段 `visible + labelKeys`），再把 `zodiac-snake`
 * 覆盖成发稿单自己的内容槽——覆盖必须是最后一次登记。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

/** 布尔格子的两个词（两语都在文案表里，键只此一处）。 */
const BOOLEAN_VALUE_KEYS = Object.freeze({
  yes: 'pages.intelligence.portal.dashboard.workLog.field.boolean.yes',
  no: 'pages.intelligence.portal.dashboard.workLog.field.boolean.no'
} as const)

type WorkLogPayloadFieldView = WorkLogPayloadField

/**
 * 这一格的读者文案：布尔走统一的两个词，闭集码走登记表里的 `valueKeys`，
 * 其余标量原样（数据日、条数这类本身就是读者读法）。
 *
 * 结构化值（对象 / 数组）**不给**：默认块只会印成 `[object Object]`，
 * 那种格子要它自己的渲染器，宁可不画。
 */
function fieldValueText(field: WorkLogPayloadFieldView, raw: unknown, resolveText: Resolve): string | undefined {
  if (typeof raw === 'boolean') return resolveText(BOOLEAN_VALUE_KEYS[raw ? 'yes' : 'no'])
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  if (typeof raw !== 'string') return undefined
  const mapped = field.valueKeys?.[raw]
  if (mapped !== undefined) {
    // 声明了却解析不出（键写错/漏译）＝这一格没有读者读法：不画，也不退回内部码。
    const text = resolveText(mapped)
    return text === '' ? undefined : text
  }
  /**
   * 没声明映射的字符串：**带拉丁字母的一律不印**。
   *
   * 这一条挡的是内部码（`asia`、`done`、`weak` 这类 kebab / 拉丁标识），不是措辞：
   * 判定只看字符形状，不看它是不是某个词。日期（`2026-12-15`）、数字与中文值（已经是读者读法）
   * 照旧显示。要给某个闭集码上屏，就在登记表里声明 `valueKeys`——那是唯一入口。
   */
  return /[A-Za-z]/.test(raw) ? undefined : raw
}

/**
 * 抽屉里只给读者看「可见且两语都解析得出」的格子（契约里 `visible` + `labelKeys`）。
 *
 * 值从 **`payload`** 取（契约是 `payload.fields`）：`detailRef` 只是指回正文的指针，
 * 从这里读字段等于把指针当内容（Chief 2026-12-15 查出的读侧缺陷）。
 *
 * **读口现算的格子优先**（`item.computedFields`，如酉鸡的「迟到补跑」）：它跟着读者时区变，
 * 库里不存、也不拿存储里的旧值顶——现算覆盖存储。
 */
export function visibleFieldPairs(detail: WorkLogDetail, resolveText: Resolve): readonly Readonly<{ label: string; value: string }>[] {
  const latest = detail.items.at(-1)
  if (latest === undefined) return []
  const declaration = workLogActors.find((actor) => actor.actorKey === latest.actorKey)
  if (declaration === undefined) return []
  const payload: Readonly<Record<string, unknown>> = latest.payload ?? {}
  const computed = latest.computedFields
  const pairs: Array<Readonly<{ label: string; value: string }>> = []
  for (const field of declaration.payload.fields) {
    if (field.visible !== true || field.labelKeys === undefined) continue
    const labelKey = field.labelKeys[0]
    if (labelKey === undefined) continue
    const computedValue = computed?.[field.name]
    const value = fieldValueText(field, computedValue !== undefined ? computedValue : payload[field.name], resolveText)
    if (value === undefined || value === '') continue
    const label = resolveText(labelKey)
    if (label === '') continue
    pairs.push({ label, value })
  }
  return pairs
}

/**
 * 默认的「记录内容」实现：mi_work_log 的 `payload.fields`（visible + 两语可解析）。
 * 按 12 个 actorKey 各自注册同一份实现——不在壳里硬编任何模块字段；其它任务类型各自注册。
 */
/**
 * 默认内容（用户 2026-12-12）：**先把能显示的都显示出来**，不必等每个模块注册。
 * 顺序按读者最关心的：结论在最上面，然后是对象，再是这一条记录里的可见字段。
 * 缺哪一块就不画哪一块，不写占位字。
 */
const SUBJECT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.subject'

function defaultDetailContent(detail: WorkLogDetail, resolveText: Resolve): ReactElement | null {
  const latest = detail.items.at(-1)
  if (latest === undefined) return null
  const conclusion = (latest.summary ?? '').trim() !== '' ? (latest.summary ?? '').trim() : (detail.body?.text ?? '').trim()
  const rawObject = (latest.titleParams as Record<string, unknown> | undefined)?.object
  const object = typeof rawObject === 'string' ? rawObject.trim() : ''
  const pairs = visibleFieldPairs(detail, resolveText)
  if (conclusion === '' && object === '' && pairs.length === 0) return null
  return (
    <div className="zodiac-hall__detail-default">
      {conclusion === '' ? null : <p className="zodiac-hall__detail-conclusion">{conclusion}</p>}
      {object === '' ? null : (
        <p className="zodiac-hall__detail-object">
          {resolveText(SUBJECT_KEY, { object }).replace('{object}', object)}
        </p>
      )}
      {pairs.length === 0 ? null : (
        <dl className="zodiac-hall__fields">
          {pairs.map((pair) => (
            <div key={pair.label}>
              <dt>{pair.label}</dt>
              <dd>{pair.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

for (const actorKey of zodiacActorKeys) {
  registerZodiacHallDetailDefault(actorKey, defaultDetailContent)
}

/**
 * 子鼠（市场状态）的内容槽（用户 2026-12-12 点头的原型）：结论行 → 正文四段 → 触发 → 对象 → 失效条件。
 * 覆盖必须在默认登记之后——注册表是「后写覆盖先写」。
 */
registerZodiacHallDetailDefault('zodiac-rat', marketStateDetailContent)

/**
 * 申猴 · 新闻分析（用户 2026-12-12 定稿）：有 `newsAnalysisDetail` 投影就画内容页；
 * 没有就回落到默认块（结论 + 对象 + 可见字段）——不画半页空标题。
 */
registerZodiacHallDetailDefault('zodiac-monkey', (detail, resolveText) => (
  newsAnalysisDetailDataOf(detail) === undefined
    ? defaultDetailContent(detail, resolveText)
    : <NewsAnalysisDetailSlot detail={detail} resolveText={resolveText} />
))

/**
 * 发稿单（巳蛇）的内容槽**不在这里注册**（2026-12-13 分层纠正）：
 * 殿只认识 12 个 actorKey 的默认实现，业务线自己的记录类型由它自己的模块登记——
 * 见 `postRunDetail/registerSnakeHallDetail.tsx`（经 `zodiacHallDetailModules` 在默认实现之后执行）。
 */

/**
 * 「小道童 · 测试群能力」（用户 2026-12-13）：自测那一行点开后按整轮上报画。
 * actor 是 chief（非生肖），内容只吃 payload、不回查库。
 */
