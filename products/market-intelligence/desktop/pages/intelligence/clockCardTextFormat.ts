/**
 * 卡上「月-日」的短写法（`11–25`）：卡、浮层、ⓘ 三处共用这一份，不各写一次切片。
 *
 * 只做格式化，不做时区换算：传进来的一律是**已经算好的显示日期**（`YYYY-MM-DD`）；
 * 认不出日期就原样返回（宁可显示原串，也不编一个日子）。
 */
export function shortMonthDay(date: string): string {
  return date.length >= 10 ? `${date.slice(5, 7)}–${date.slice(8, 10)}` : date
}
