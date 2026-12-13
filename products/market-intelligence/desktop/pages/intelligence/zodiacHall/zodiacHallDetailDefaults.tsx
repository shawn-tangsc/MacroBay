import type { ReactElement } from 'react'
import { workLogActors } from '../../../../contracts/workLogActors'
import { zodiacActorKeys } from '../../../../contracts/workLog'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogReader'
import { registerZodiacHallDetailContent } from './zodiacHallDetailRegistry'
import { ChiefSelfTestDetailContent, type ChiefSelfTestPayload } from './chiefSelfTestDetail/ChiefSelfTestDetailContent'
import { PostRunDetailBody } from './postRunDetail/PostRunDetailBody'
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

/** 抽屉里只给读者看「可见且两语都解析得出」的格子（契约里 `visible` + `labelKeys`）。 */
export function visibleFieldPairs(detail: WorkLogDetail, resolveText: Resolve): readonly Readonly<{ label: string; value: string }>[] {
  const latest = detail.items.at(-1)
  if (latest === undefined) return []
  const declaration = workLogActors.find((actor) => actor.actorKey === latest.actorKey)
  if (declaration === undefined) return []
  const payload = latest.detailRef
  const pairs: Array<Readonly<{ label: string; value: string }>> = []
  for (const field of declaration.payload.fields) {
    if (field.visible !== true || field.labelKeys === undefined) continue
    const raw = (payload as Record<string, unknown>)[field.name]
    if (raw === undefined || raw === null || raw === '') continue
    const labelKey = field.labelKeys[0]
    if (labelKey === undefined) continue
    pairs.push({ label: resolveText(labelKey), value: String(raw) })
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
  registerZodiacHallDetailContent(actorKey, defaultDetailContent)
}

/**
 * 子鼠（市场状态）的内容槽（用户 2026-12-12 点头的原型）：结论行 → 正文四段 → 触发 → 对象 → 失效条件。
 * 覆盖必须在默认登记之后——注册表是「后写覆盖先写」。
 */
registerZodiacHallDetailContent('zodiac-rat', marketStateDetailContent)

/**
 * 申猴 · 新闻分析（用户 2026-12-12 定稿）：有 `newsAnalysisDetail` 投影就画内容页；
 * 没有就回落到默认块（结论 + 对象 + 可见字段）——不画半页空标题。
 */
registerZodiacHallDetailContent('zodiac-monkey', (detail, resolveText) => (
  newsAnalysisDetailDataOf(detail) === undefined
    ? defaultDetailContent(detail, resolveText)
    : <NewsAnalysisDetailSlot detail={detail} resolveText={resolveText} />
))

/**
 * 发稿单（巳蛇）的内容槽换成它自己的抽屉内容：正文／状态条／时间线／四个分组。
 * 四个写手的产出按 actorKey 归并到主人，所以只注册 `zodiac-snake` 一个键。
 */
registerZodiacHallDetailContent('zodiac-snake', (detail, resolveText) => (
  <PostRunDetailBody detail={detail} resolveText={resolveText} />
))

/**
 * 「小道童 · 测试群能力」（用户 2026-12-13）：自测那一行点开后按整轮上报画。
 * actor 是 chief（非生肖），内容只吃 payload、不回查库。
 */
registerZodiacHallDetailContent('chief', (detail, resolveText) => {
  const latest = detail.items.at(-1)
  if (latest === undefined) return null
  const payload = latest.payload
  if (payload === undefined || payload === null) return null
  return (
    <ChiefSelfTestDetailContent
      emptyLabel={resolveText('pages.intelligence.portal.dashboard.workLog.hall.groupEmpty')}
      payload={payload as ChiefSelfTestPayload}
    />
  )
})
