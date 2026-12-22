/**
 * 把产品账注册的「结论/冲突」贴到读口的行上（B1，架构师 ④-2）：
 * 列表每行、详情整链（取 workKey 的结论）都只带通用的 `statusChip` / `statusConflict`。
 * 端口没注册（或对某条没有结论）时字段不出现——不编一个空 chip。
 */
import type { HallRecordVerdictPort } from '../contracts/verdict'
import type { WorkLogDetail, WorkLogListItem, WorkLogPage } from './workLogShapes'

function withChipOf(item: WorkLogListItem, port: HallRecordVerdictPort | undefined): WorkLogListItem {
  const verdict = port?.verdictOf(item.workKey)
  if (verdict === undefined) return item
  return Object.freeze({
    ...item,
    ...(verdict.conclusion === undefined ? {} : { statusChip: Object.freeze({ ...verdict.conclusion }) }),
    ...(verdict.conflict === undefined ? {} : { statusConflict: Object.freeze({ ...verdict.conflict }) }),
    ...(verdict.statusLine === undefined ? {} : { statusLine: Object.freeze({ ...verdict.statusLine }) })
  })
}

export function applyHallVerdictsOnPage(page: WorkLogPage, port: HallRecordVerdictPort | undefined): WorkLogPage {
  if (port === undefined) return page
  return Object.freeze({ ...page, items: Object.freeze(page.items.map((item) => withChipOf(item, port))) })
}

export function applyHallVerdictsOnDetail(detail: WorkLogDetail, port: HallRecordVerdictPort | undefined): WorkLogDetail {
  const verdict = port?.verdictOf(detail.workKey)
  if (verdict === undefined) return detail
  return Object.freeze({
    ...detail,
    ...(verdict.conclusion === undefined ? {} : { statusChip: Object.freeze({ ...verdict.conclusion }) }),
    ...(verdict.conflict === undefined ? {} : { statusConflict: Object.freeze({ ...verdict.conflict }) }),
    ...(verdict.statusLine === undefined ? {} : { statusLine: Object.freeze({ ...verdict.statusLine }) })
  })
}
