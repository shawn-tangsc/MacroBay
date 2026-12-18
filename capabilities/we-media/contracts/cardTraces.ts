/**
 * 开工卡里两项「**为什么写成这样**」的留痕：论证 ①②③ 与心情（及其依据）。
 *
 * 为什么单独解析：这两项此前**只活在群里的人话里**——观点进了 `judgment`、身份进了 `persona_text`、
 * 证据进了 `publish_post_evidence`，唯独「凭什么这么判」与「读者该是什么心情」查不出来。
 *
 * 边界（用户 2026-12-12 / 仓库原则「AI 输出只查事实与结构」）：
 * - 这里**只判形状**：有没有 `论证①②③：…`、`读者心情：…` 这类行，**不评价论证好不好**；
 * - 卡里没写 → 存 `null` 并记 `card-incomplete`（warn），**不许替它补、不许编**；
 * - 解析失败不拦流程：拿不到就是 null，照样往下走。
 */

export type CardArgument = Readonly<{
  /** 序号（①→1、②→2；写阿拉伯数字也认）。 */
  n: number
  /** 论证原文（一句）。 */
  text: string
  /** 依据类别：素材原文／读数／事实（写成别的就照实存，不改写）。 */
  basis: string
  /** 出处或原文片段；没写就是空串。 */
  ref: string
}>

export type CardEmotion = Readonly<{
  /** 读者读完该有的心情。 */
  reader: string
  /** 写的人此刻的心情（应与读者同一个方向）。 */
  author: string
  /** 哪条后果把读者定位到这个心情。 */
  because: string
}>

export type CardTraces = Readonly<{
  /** 卡里的论证；一条都没有 → `null`（不是空数组：空数组会被误读成「有，但都被过滤掉了」）。 */
  arguments: readonly CardArgument[] | null
  /** 论证少于两条＝断言（技能口径）：照实存并标出来，不替它凑。 */
  assertionOnly: boolean
  /** 心情；卡里没写 → `null`。 */
  emotion: CardEmotion | null
}>

export const EMPTY_CARD_TRACES: CardTraces = Object.freeze({
  arguments: null, assertionOnly: false, emotion: null
})

const ORDINALS: Readonly<Record<string, number>> = Object.freeze({
  '①': 1, '②': 2, '③': 3, '④': 4, '⑤': 5, '⑥': 6, '⑦': 7, '⑧': 8, '⑨': 9, '⑩': 10
})

/** 「未写」「无」「—」这类占位都算没写：占位不是内容。 */
const NOT_WRITTEN = /^(未写|没写|无|暂无|不详|-|—|\?|？)?$/u

const clean = (value: string): string => value.trim()

/** `读数：美国 12 月 CPI 3.1%` → `{ basis:'读数', ref:'美国 12 月 CPI 3.1%' }`；拆不开就整句当类别。 */
function splitBasis(raw: string): Readonly<{ basis: string; ref: string }> {
  const text = clean(raw)
  if (text === '') return { basis: '', ref: '' }
  const matched = /^([^：:]{1,10})[：:]\s*(.+)$/u.exec(text)
  if (matched === null) return { basis: text, ref: '' }
  return { basis: clean(matched[1] ?? ''), ref: clean(matched[2] ?? '') }
}

/**
 * 从一段回文里取出开工卡的论证与心情。
 *
 * 认的行形状（轮询问句里写死的同一份，改一处要同步）：
 * `论证①：<一句论证>｜依据：<素材原文|读数|事实>：<出处>`
 * `读者心情：<…>`／`笔者心情：<…>`／`心情依据：<…>`
 */
export function parseCardTraces(text: string): CardTraces {
  const argumentsList: CardArgument[] = []
  const emotion = { reader: '', author: '', because: '' }

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const argument = /^论证\s*([①②③④⑤⑥⑦⑧⑨⑩]|\d{1,2})\s*[：:]\s*(.+)$/u.exec(line)
    if (argument !== null) {
      const rest = clean(argument[2] ?? '')
      if (NOT_WRITTEN.test(rest)) continue
      const [head = '', ...tail] = rest.split(/[｜|]/u).map(clean)
      const basisCell = tail.find((part) => part.startsWith('依据'))
      const basis = basisCell === undefined
        ? { basis: '', ref: '' }
        : splitBasis(basisCell.replace(/^依据\s*[：:]?\s*/u, ''))
      if (head !== '') {
        argumentsList.push(Object.freeze({
          n: ORDINALS[argument[1] ?? ''] ?? Number(argument[1]),
          text: head, basis: basis.basis, ref: basis.ref
        }))
      }
      continue
    }
    const reader = /^读者\s*(?:该有的)?\s*心情\s*[：:]\s*(.+)$/u.exec(line)
    if (reader !== null) {
      const value = clean(reader[1] ?? '')
      if (!NOT_WRITTEN.test(value)) emotion.reader = value
      continue
    }
    const author = /^(?:笔者|作者)\s*心情\s*[：:]\s*(.+)$/u.exec(line)
    if (author !== null) {
      const value = clean(author[1] ?? '')
      if (!NOT_WRITTEN.test(value)) emotion.author = value
      continue
    }
    const because = /^心情依据\s*[：:]\s*(.+)$/u.exec(line)
    if (because !== null) {
      const value = clean(because[1] ?? '')
      if (!NOT_WRITTEN.test(value)) emotion.because = value
    }
  }

  const hasEmotion = emotion.reader !== '' || emotion.author !== ''
  return Object.freeze({
    arguments: argumentsList.length === 0 ? null : Object.freeze(argumentsList),
    assertionOnly: argumentsList.length === 1,
    emotion: hasEmotion ? Object.freeze(emotion) : null
  })
}

/**
 * 写进 `segment_positions_json` 的三个键。
 * 卡里没写也照写 `null`——**键要在**，空着也要能被查出来，不许干脆不写、让人以为没这个字段。
 */
export function cardTracesOf(traces: CardTraces): Readonly<{
  arguments: CardTraces['arguments']
  assertionOnly: boolean
  emotion: CardTraces['emotion']
}> {
  return Object.freeze({ arguments: traces.arguments, assertionOnly: traces.assertionOnly, emotion: traces.emotion })
}
