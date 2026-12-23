/**
 * lead 判定题面（B3 热点 / B4 博主帖，2026-12-24）：问同一件事——「会不会影响价格交易」。
 *
 * 线索（`handoffKind='lead'`）不是已确认事件：这里只问「会不会影响价格交易（是/否）+
 * 可能影响哪几只池内标的 + 一句理由」，**不问 `confirmation`、不写「已确认」、不写方向 /
 * 点位 / 仓位 / 交易建议**。三种来源（热点 / 博主帖 / 未确认新闻）共用这一问与这一份解析，
 * 来源差异只在调用方传进来的 `context` 行里表达；池内标的闭集由调用方从契约常量传入。
 *
 * 与其它 AI 交互同一红线：只校验形状（`affects` 是/否、标的落闭集），不按措辞拦截；
 * 模型写出的池外代码由代码剔出来、写进 `gaps`；答不成形状返回 `undefined`（这次没判出来，
 * 调用方不写 lead、不猜）。
 */
export type MonkeyLeadAnswer = Readonly<{
  affects: boolean
  reason?: string
  /** 池内标的（已按池白名单过滤）。 */
  affectedSymbols: readonly string[]
  /** 模型写了但不在池内的代码——由代码剔出来、写进 `gaps`。 */
  outOfPoolSymbols: readonly string[]
  gaps: readonly string[]
}>

/**
 * 拼 lead 判定题面。`context` 是调用方拼好的事实行（热点：话题 / rank / 讨论数 / 抓取时刻；
 * 博主帖：@handle / 发布时间 / 原帖链接 / 全文或摘要；未确认新闻：标题 / 事实），本文件不碰来源表。
 */
export function monkeyLeadQuestion(input: Readonly<{
  context: readonly string[]
  pool: readonly string[]
}>): string {
  return [
    '只回答一个问题：这件事会不会影响价格交易？',
    '按下面 2 行回答，每行一个键；不要 JSON、不要标题、不要解释段落。',
    'affects=是/否 | 一句理由（为什么会 / 不会影响价格交易）',
    `instruments=可能影响的池内标的代码，逗号分隔，只能从这个闭集里选：${input.pool.join(', ')}；没有就留空`,
    '',
    '这是线索判断，不是已确认事件：不要写「已确认」，不要写 confirmation，不要写方向、点位、仓位、止损或交易建议。',
    '不确定时取保守档：affects 写「否」、不选标的，不要猜。',
    '只回答上面两行，不要补充其它字段。',
    '',
    ...input.context
  ].join('\n')
}

function textOfLines(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const rawLine of text.replace(/<\|[^>]*\|>/g, '').replace(/```[a-zA-Z]*/gu, '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = line.match(/^([A-Za-z][A-Za-z_-]*)\s*[=:：]\s*(.+)$/)
    if (match === null) continue
    const key = match[1]!.toLowerCase().replace(/_/g, '')
    if (!out.has(key)) out.set(key, match[2]!.trim())
  }
  return out
}

function headOf(value: string): string {
  return value.split(/[|｜]/)[0]!.trim()
}

function tailOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const joined = value.split(/[|｜]/).slice(1).join('|').trim()
  return joined.length === 0 ? undefined : joined
}

function affectsOf(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined
  const head = headOf(value).toLowerCase().replace(/\s+/gu, '')
  if (/^(是|会|可能|yes|true|y)$/.test(head)) return true
  if (/^(否|不会|不可能|no|false|n)$/.test(head)) return false
  return undefined
}

function splitSymbols(value: string, pool: readonly string[]): Readonly<{
  inPool: readonly string[]
  outOfPool: readonly string[]
}> {
  const allowed = new Set(pool.map(symbol => symbol.trim().toUpperCase()).filter(symbol => symbol.length > 0))
  const inPool: string[] = []
  const outOfPool: string[] = []
  for (const raw of headOf(value).split(/[,，、;；\s]+/)) {
    const token = raw.replace(/[.。]+$/u, '').trim()
    if (token.length === 0 || /^(无|none|null|n\/a)$/i.test(token)) continue
    const symbol = token.toUpperCase()
    if (allowed.has(symbol)) {
      if (!inPool.includes(symbol)) inPool.push(symbol)
    } else if (!/^[A-Z0-9.\-]{1,12}$/.test(symbol)) {
      continue
    } else if (!outOfPool.includes(symbol)) {
      outOfPool.push(symbol)
    }
  }
  return { inPool, outOfPool }
}

/**
 * 解析 lead 判定回答。`affects` 缺或不是是/否（形状不合格）→ `undefined`（没判出来，不猜）。
 * 标的只留池内；池外代码由代码剔出、写进 `gaps`。**返回值里没有 `confirmation` 字段**——
 * lead 不带确认状态，这是类型层的约束。
 */
export function parseMonkeyLeadAnswer(text: string, pool: readonly string[]): MonkeyLeadAnswer | undefined {
  const lines = textOfLines(text)
  const affectsRaw = lines.get('affects') ?? lines.get('affect') ?? lines.get('lead')
  const affects = affectsOf(affectsRaw)
  if (affects === undefined) return undefined
  const reason = tailOf(affectsRaw)
  const { inPool, outOfPool } = splitSymbols(
    lines.get('instruments') ?? lines.get('symbols') ?? lines.get('affectedinstruments') ?? lines.get('affected') ?? '',
    pool
  )
  const gaps = outOfPool.map(symbol => `池外标的：${symbol}`)
  return {
    affects,
    ...(reason === undefined ? {} : { reason }),
    affectedSymbols: inPool,
    outOfPoolSymbols: outOfPool,
    gaps
  }
}
