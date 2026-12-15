/**
 * 卡上「月-日」的短写法（`11–25`）：卡、浮层、ⓘ 三处共用这一份，不各写一次切片。
 *
 * 只做格式化，不做时区换算：传进来的一律是**已经算好的显示日期**（`YYYY-MM-DD`）；
 * 认不出日期就原样返回（宁可显示原串，也不编一个日子）。
 */
export function shortMonthDay(date: string): string {
  return date.length >= 10 ? `${date.slice(5, 7)}–${date.slice(8, 10)}` : date
}

/**
 * **进卡面的文本一律先过这里**（用户 2026-12-04 真机事故：中心渲染出 `共识 [object Object]`）。
 *
 * 值可能是三种形状：已格式化的字符串、`{ displayValue }` 这种契约值、或者别的对象。
 * 只认前两种；认不出就返回 `undefined`（那一行不画），**绝不 `String(对象)`**——
 * 把对象打印到界面上是最糟的降级：读者看到的是 `[object Object]`，我们还以为显示了。
 */
export function displayText(value: unknown): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (typeof value === 'object' && value !== null) {
    const inner = (value as { displayValue?: unknown }).displayValue
    if (typeof inner === 'string') return inner === '' ? undefined : inner
    if (typeof inner === 'number') return Number.isFinite(inner) ? String(inner) : undefined
  }
  return undefined
}
