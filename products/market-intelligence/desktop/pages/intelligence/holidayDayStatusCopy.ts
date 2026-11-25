import type { CalendarDayStatusSlot } from '../../features/macro/economic-calendar/dayStatusSlot'
import { holidayDayMarker, type HolidayDayMarker } from '../../features/macro/economic-calendar/holidayDayMarker'

/**
 * 日状态槽的**渲染文案**：把这天是什么日子拼成「一条主句 + 一段 ⓘ」。
 *
 * 三件事各归各的、一处实现：
 * - 「这天该不该画」由 `calendarDayStatusSlot` 判（签名里没有事件数组，0 条也照画）；
 *   整月那两句（「休市标记已关闭」/「休市信息暂时读不到」）不经过这里——它们是**视图级**的，
 *   由月格标题行与卡片那一级各自交代一次，同一个界面里不出现第二遍。
 * - 「用哪个键、ⓘ 有哪几段」由 `holidayDayMarker` 给（优先级、源没给时刻就不出时刻、闭集词）；
 * - 这里只做两件没人替它做的事：**填占位**、**按 `note.join` 把段连起来**。
 *
 * 占位缺值时**保留花括号原样**、不猜也不补：宁可让「{time}」露在测试里被抓住，
 * 也不许编一个 09:30 或半句话。用例里有一条钉住「渲染出来不含 `{`」。
 */
export type HolidayDayStatusCopy = Readonly<{
  kind: 'marker'
  main: string
  /** ⓘ 那一段（交易所句 / 假日句）；没有合适的键时缺席，宁可不写也不拼假话。 */
  help?: string
}>

function fill(sentence: string, params: Readonly<Record<string, string>>): string {
  return sentence.replace(/\{(\w+)\}/gu, (whole, name: string) => params[name] ?? whole)
}

export function holidayDayStatusCopy(
  slot: CalendarDayStatusSlot,
  resolveKey: (key: string) => string
): HolidayDayStatusCopy | undefined {
  if (slot.kind === 'none') return undefined
  const marker = holidayDayMarker(slot.note)
  // 有标记但一条键都拼不出来（源给了个空形状）时**整条不画**：不印半句，也不印「休市」两个字凑数。
  if (marker === undefined) return undefined
  return holidayDayMarkerCopy(marker, resolveKey)
}

/**
 * 一个标记 → 一条主句 + 一段 ⓘ。**填占位与连接段只有这一处**：
 * 按天的标记（`holidayDayStatusCopy`）与视图级那句（卡片的「休市表读不到」）都从这里出去，
 * 所以两处的 `{dayType}` 闭集词与 `note.join` 永远不会各写一套。
 */
export function holidayDayMarkerCopy(
  marker: HolidayDayMarker,
  resolveKey: (key: string) => string
): HolidayDayStatusCopy {
  // `{dayType}` 的词由文案表的闭集给（`dayType.holiday` / `dayType.generic`），不在这里编词。
  const dayType = marker.noteDayTypeKey === undefined ? undefined : resolveKey(marker.noteDayTypeKey)
  const withDayType = (params: Readonly<Record<string, string>>): Readonly<Record<string, string>> =>
    dayType === undefined ? params : { ...params, dayType }
  const main = fill(resolveKey(marker.mainKey), withDayType(marker.mainParams))
  const segments = marker.noteSegments ?? []
  if (segments.length === 0) return { kind: 'marker', main }
  const join = marker.noteJoinKey === undefined ? '' : resolveKey(marker.noteJoinKey)
  const help = segments
    .map((segment) => fill(resolveKey(segment.key), withDayType(segment.params ?? {})))
    .join(join)
  return help === '' ? { kind: 'marker', main } : { kind: 'marker', main, help }
}