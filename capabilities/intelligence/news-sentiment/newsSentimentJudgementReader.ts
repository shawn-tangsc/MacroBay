import type { NewsPolarity, NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentStore } from './newsSentimentStore'

/**
 * 殿行要读的那份判定（Chief 2026-12-11 拍：写点别自己拼查询，从这里注入）。
 *
 * 为什么单独一个读口：殿行内容由评分侧的纯函数 `newsWorkLogContentOf` 拼，但它只吃字段、
 * 不碰库；而字段在 `news_sentiment` 里、写点在另一个库的事务里。中间这一层就是这里——
 * **一处把行翻成字段**，写点拿到的是值，不是 SQL。
 *
 * 两条硬规矩：
 * 1. **读不到就 `undefined`**（没这条 / 库打不开 / 条目 id 空），不抛、不造数；
 * 2. 旧行缺的列（`title`、`title_zh`、`reason_text` 都是可空的）**缺席就是缺席**，
 *    不拿空串、内部 id 或「暂无」顶上。
 */

/** 殿行需要的字段：标题两版（中文优先由纯函数决定）+ 判定三字段。 */
export type NewsSentimentJudgementRead = Readonly<{
  itemId: string
  /** 原文标题；旧行可能没落（`NULL`）。 */
  title?: string
  /** 中文译文；缺席＝没译文，调用方回落原文。 */
  titleZh?: string
  polarity: NewsPolarity
  /** 评分链 2026-12-13 起停写；老行仍有，新行缺席。 */
  strength?: number
  /** 判定结论一句（可能自带「偏空：」这类方向前缀，去前缀是纯函数的事）。 */
  reasonText?: string
  /** 谁最关心（audience_tag）：殿详情「为什么值得分析」与结论行要用；缺席＝没这一列/没答出。 */
  audience?: string
  /** 事件类（闭集原键，`exploit` 这类）：详情「这条新闻拆出了什么」第一行；缺席＝没答出/旧行。 */
  eventKind?: string
  /** 实体名（多值，按库里顺序）：一行一个，不拼串。 */
  entities?: readonly string[]
  /** 原文引句（多值）：只取对得上正文的那一组（`factQuotes`），对不上的那组不进详情。 */
  quotes?: readonly string[]
}>

/** 读口：给条目 id，给殿行要的字段；读不到就是 `undefined`。 */
export type NewsSentimentJudgementReader = (itemId: string | undefined) => NewsSentimentJudgementRead | undefined

/** 读口只需要这一个库方法，不绑整个 store（写点注入时不用管打开/迁移/关闭）。 */
export type NewsSentimentJudgementStore = Pick<NewsSentimentStore, 'getNewestSentiment'>

/** 空白当缺失：库里可能落过空串，别让它变成一个空标题。 */
function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return trimmed.length === 0 ? undefined : trimmed
}

/**
 * 行 → 字段（**唯一一处映射**）。
 *
 * 只搬不改：`polarity` / `strength` 原样带走（`news_sentiment` 的表约束就是 1–5 与四选一，
 * 这里再判一遍等于把库的保证当怀疑，还会把一条真判定误判成缺失）；可空字段空则整个键不出现。
 */
export function newsSentimentJudgementOf(
  itemId: string | undefined,
  record: NewsSentimentRecord | undefined
): NewsSentimentJudgementRead | undefined {
  const id = present(itemId)
  if (id === undefined || record === undefined) return undefined
  const title = present(record.title)
  const titleZh = present(record.titleZh)
  const reasonText = present(record.reasonText)
  const audience = present(record.audienceTag)
  const eventKind = present(record.eventKind)
  // 多值字段：逐条清洗、空串丢掉；一条都不剩就不写这个键（不拿空数组顶「有这一块」）。
  const listOf = (values: readonly string[] | undefined): readonly string[] | undefined => {
    const cleaned = (values ?? []).map(value => present(value)).filter((value): value is string => value !== undefined)
    return cleaned.length === 0 ? undefined : cleaned
  }
  const entities = listOf(record.entities?.map(entity => entity.name))
  const quotes = listOf(record.factQuotes)
  return {
    itemId: id,
    polarity: record.polarity,
    ...(record.strength === undefined ? {} : { strength: record.strength }),
    ...(title === undefined ? {} : { title }),
    ...(titleZh === undefined ? {} : { titleZh }),
    ...(reasonText === undefined ? {} : { reasonText }),
    ...(audience === undefined ? {} : { audience }),
    ...(eventKind === undefined ? {} : { eventKind }),
    ...(entities === undefined ? {} : { entities }),
    ...(quotes === undefined ? {} : { quotes })
  }
}

/**
 * 装配一个读口。
 *
 * `openStore` 是**第一次读才调**的：殿行不是每轮都写，开机就开一个库连接没必要；
 * 而库打不开（文件被删、仍被旧进程锁着、版本比当前新而 fail-closed）在这里按
 * 「读不到」处理，绝不把异常抛进写点——写点那一步失败会连殿行一起丢掉，而读者只损失一句结果。
 * 打开失败**不缓存**：下一轮还试，库恢复了就自动有内容（不写「永久失败」这种事实）。
 */
export function createNewsSentimentJudgementReader(deps: Readonly<{
  openStore: () => NewsSentimentJudgementStore
  /** 读失败时的记录口（调用方接平台日志）；不给就静默——本模块不自己写日志。 */
  onReadFailure?: (itemId: string, error: unknown) => void
}>): NewsSentimentJudgementReader {
  let store: NewsSentimentJudgementStore | undefined
  return (itemId) => {
    const id = present(itemId)
    if (id === undefined) return undefined
    try {
      store ??= deps.openStore()
    } catch (error) {
      deps.onReadFailure?.(id, error)
      return undefined
    }
    let record: NewsSentimentRecord | undefined
    try {
      record = store.getNewestSentiment(id)
    } catch (error) {
      deps.onReadFailure?.(id, error)
      return undefined
    }
    return newsSentimentJudgementOf(id, record)
  }
}
