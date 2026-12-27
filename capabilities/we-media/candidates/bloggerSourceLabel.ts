/**
 * §9.54 X 博主帖来源显示串（新候选写入与旧候选回填共用同一函数）：
 * 名字 = label → displayName → @handle；同名（忽略 @/大小写）不重复括号；
 * 有 description 追加备注；无 handle 只名字；缺段省略不出现空括号或孤立分隔点。
 */
export function xBloggerSourceLabelOf(input: Readonly<{
  label?: string | null
  displayName?: string | null
  handle?: string | null
  description?: string | null
}>): string {
  const handleRaw = typeof input.handle === 'string' ? input.handle.trim().replace(/^@+/u, '') : ''
  const atHandle = handleRaw === '' ? '' : `@${handleRaw}`
  const name = [input.label, input.displayName]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .find((value) => value !== '') ?? ''
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  let base = ''
  if (name !== '') {
    if (atHandle === '' || name.replace(/^@+/u, '').toLowerCase() === handleRaw.toLowerCase()) base = name
    else base = `${name}（${atHandle}）`
  } else {
    base = atHandle
  }
  if (description === '') return base
  if (base === '') return description
  // 名字含括号形态收尾时贴紧「· 」，纯名字/@handle 用「 · 」分隔（S1 定稿例：CZ（@cz_binance）· 币安创始人）。
  return base.endsWith('）') ? `${base}· ${description}` : `${base} · ${description}`
}
