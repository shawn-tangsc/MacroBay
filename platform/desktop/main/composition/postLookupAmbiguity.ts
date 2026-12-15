/**
 * 「不止这一单」的答话（2026-12-15 产品经理定句，用户口径：没有与拿不到必须分开）。
 *
 * 为什么单独一个模块：`get_post_record`、`post_generation_progress`、`revise_post` 三处
 * 都会遇到「按群名命中多条」，答话必须**同一份**，不许三处各写一句。
 *
 * 口径（产品定）：
 * ```
 * 「不止这一单，你指的是哪一单」＋ 编号列群名 ＋ 末句「回『第 2 条』或群名里几个字都行，我按你指的查，不猜」
 * 群名自带时刻，够读者认出是哪一单；超过 8 条只列最近 8 单，后面补「还有 N 单，把群名里更具体的字给我」
 * 编号从 1 起；**不出现单号和内部 id**（群名里带的时刻是给人看的，不算内部 id）
 * ```
 */
/**
 * 只要一个 `groupName`：三个工具手上的候选来自 `lookupPostWorkKey`（`{ workKey, groupName }`），
 * 而持久查表的 `PostLookupEntry` 还带 `at`。这里不绑定任何一方的完整形状，只要求能给读者看的那一列，
 * 免得三处各转一次类型（原来那些 `as never` 就是这么来的）。
 */
type PostLookupCandidateLike = Readonly<{ groupName: string }>

/** 一次最多列几条；超出只报个数。 */
export const AMBIGUOUS_LIST_LIMIT = 8

export const AMBIGUOUS_LEAD = '不止这一单，你指的是哪一单：'

export const AMBIGUOUS_TAIL = '回「第 2 条」或群名里几个字都行，我按你指的查，不猜。'

/** 结构化结果：只给编号与群名，不带单号/内部 id。 */
export type PostLookupCandidateView = Readonly<{ index: number; groupName: string }>

export function postLookupCandidateViewsOf(
  candidates: readonly PostLookupCandidateLike[]
): readonly PostLookupCandidateView[] {
  return candidates
    .slice(0, AMBIGUOUS_LIST_LIMIT)
    .map((entry, index) => ({ index: index + 1, groupName: entry.groupName }))
}

/** 人话那一句：编号 + 群名；多于上限时补一句要更具体的字。 */
export function ambiguousPostReplyOf(candidates: readonly PostLookupCandidateLike[]): string {
  const views = postLookupCandidateViewsOf(candidates)
  const lines = views.map((view) => `${String(view.index)}. ${view.groupName === '' ? '（这条记录没有群名）' : view.groupName}`)
  const extra = candidates.length > AMBIGUOUS_LIST_LIMIT
    ? [`还有 ${String(candidates.length - AMBIGUOUS_LIST_LIMIT)} 单，把群名里更具体的字给我。`]
    : []
  return [AMBIGUOUS_LEAD, ...lines, ...extra, AMBIGUOUS_TAIL].join('\n')
}
