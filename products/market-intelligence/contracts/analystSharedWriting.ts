/**
 * 所有分析助手共用的写法（唯一一份，用户 2026-11-27 定）。
 *
 * 五个模块的分析助手（市场解读、宏观事件、重点舆情，以及以后加进来的）**共用同一套写法**：
 * 三档方向、动作三件套、缺口三态、不写内部话、六块标题与顺序。它们曾经被复制进每一份
 * `SKILL.md`——skill 是静态文本，不能 import 代码，于是每加一个助手就多一份副本，改一处忘一处
 * 两边的分析口径就会悄悄不一致（而且不会有任何用例报错）。
 *
 * 现在它住在这里，由 agent 的 `instructions` 渲染进去；`SKILL.md` 只写一句「见 instructions」。
 * 以后加模块：import 这一份，不加复制。守卫 `analystSharedWritingAlignment.test.ts` 逐份比对。
 */
export type AnalystSharedWritingRule = Readonly<{ id: string; text: string }>

export const ANALYST_SHARED_WRITING_RULES = Object.freeze([
  {
    id: 'three-directions',
    text: '三档方向只写「偏多 / 偏空 / 震荡」；判不出写「暂不判断」并说清缺哪项，证据打架写「信号冲突」并说清哪两条。禁用「可能」「倾向于」这类含糊词。'
  },
  {
    id: 'action-three-parts',
    text: '每档参考动作必须三件齐全：动作 + 触发条件 + 失效条件。动作无量纲（不追、分批、减半、观望、等确认后再进）；不写目标价，不写仓位百分比。'
  },
  {
    id: 'gap-three-states',
    text: '缺口三态：暂时读不到 / 源未给出 / 尚未公布。「确实没有」与「拿不到」必须分开写，混成一态会让读者以为数据本来就不存在。'
  },
  {
    id: 'no-internal-talk',
    text: '不写内部话：版本、进度、本版做到哪一步、我们还没接什么，都不进读者可见的正文；也不抄内部原因码（读不到就写「这次没拿到」，并说清是哪一块），不写原始机器时刻（要指时间就写「本期」「上一次」，具体时刻由界面显示）。也不写对提问与流程的自指——「这一问」「这一题」「按题目要求」这类词一律不进正文，直接说市场事实；不叙述取证过程与来源归类（例如「预期来源是数据源标注的，属于机构共识这一类」），要说出处只写来源名与时刻。'
  },
  {
    /**
     * 六块只是**六个小标题**，折叠是界面的事（用户 2026-12-05）。
     *
     * 原文写的是「六块折叠固定为…」，模型把它读成了「要写折叠标记」，于是正文里出现了
     * `<details><summary>…` 这种字样——读者看到的就是一堆 HTML。折叠由渲染层的
     * `CollapsibleGroup` 按标题生成（`docs/development/collapsible-group.md`：调用方不许写 `<details>`），
     * 模型自然也不该是例外。**规则里连「折叠」这个词都不出现**：模型看见它就会去写标记，
     * 只留标题与顺序，排版的字一个都不给。
     */
    id: 'six-blocks',
    text: '六个小标题按此顺序：判断前提、因果链、证据与推导、数据缺口、本次变化、情景与后续关注；只写标题与内容，正文里不出现任何 HTML 标签或页面结构标记（版式由界面负责）；标题与顺序所有模块共用，模块差异只体现在各块内部回答的问题。'
  }
] as const satisfies readonly AnalystSharedWritingRule[])

/** 渲染成 instructions 里那一段编号列表。 */
export function renderAnalystSharedWritingRules(): string {
  return ANALYST_SHARED_WRITING_RULES.map((rule, index) => `${index + 1}. ${rule.text}`).join('\n')
}

/** 标题行：两份 skill 与 instructions 都靠它认出「这是同一段」。 */
export const ANALYST_SHARED_WRITING_HEADING = '共用写规则（三档方向、动作三件套、缺口三态、不写内部话、六块标题与顺序）：'

/** 整段：标题 + 编号列表。agent 的 instructions 原样带上它。 */
export function renderAnalystSharedWritingBlock(): string {
  return `${ANALYST_SHARED_WRITING_HEADING}\n${renderAnalystSharedWritingRules()}`
}

/**
 * `SKILL.md` 里那一句：指向 instructions，不再复制。
 *
 * 静态文本不能 import 代码，所以 skill 只能「指过去」——这也是它唯一该做的事。
 */
export const ANALYST_SHARED_WRITING_REFERENCE =
  '共用写规则（三档方向、动作三件套、缺口三态、不写内部话、六块标题与顺序）见 agent instructions，本文件不重复。'