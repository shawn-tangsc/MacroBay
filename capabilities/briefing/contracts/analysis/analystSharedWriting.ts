/**
 * 分析助手共用的**渲染契约**（不是写作要求）。
 *
 * 2026-12-09 用户：「谁让你逼着所有 agent 共享的？大部分人有自己的分析方式，一定要按你的方式来吗？」
 *
 * 这段从前把**分析方式**也统一了（推理顺序、开场方式、句长、动作怎么写），
 * 于是七个角色写得像同一个人换了个名字。现在只留三样**界面与推送依赖的硬契约**：
 *
 * 1. **方向词闭集**——界面与推送按它取色、取值；
 * 2. **缺口三态**——读者可见语义：读不到 / 源未给出 / 尚未公布；
 * 3. **六个小标题与顺序**——渲染层按标题折叠（`CollapsibleGroup`）。
 *
 * 另留一条最小红线：不写内部的话（版本、进度、内部码、机器时刻）。它不是文体要求，
 * 是「读者看不懂」的那一条。
 *
 * **每个角色怎么分析、怎么开场、动作怎么写，写在它自己的 `SKILL.md` 里**，这里不再规定。
 */
import type { AnalysisConclusionDirection } from './marketAnalysisContracts'

export type AnalystSharedWritingRule = Readonly<{ id: string; text: string }>

/**
 * 方向词闭集（渲染契约的第一条）：题面、解析、记录、读侧都认这一张表。
 *
 * 2026-12-15：芯片题面已按五词问，解析/记录/读侧还只认前三个，于是「暂不判断」与
 * 「信号冲突」都被落成「没有方向」——读者分不出「判不出」与「证据打架」。闭集放在这里，
 * 由下面这张表一处映射到语言无关的 key，别的文件不再各写一份三个词。
 */
export const ANALYSIS_DIRECTION_TERMS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const
export type AnalysisDirectionTerm = (typeof ANALYSIS_DIRECTION_TERMS)[number]

/** 方向词 → 语言无关的方向 key（与 `AnalysisConclusionDirection` 同一套五个 key）。 */
export const ANALYSIS_DIRECTION_KEY_OF_TERM: Readonly<Record<AnalysisDirectionTerm, AnalysisConclusionDirection>> = Object.freeze({
  偏多: 'bullish',
  偏空: 'bearish',
  震荡: 'range',
  暂不判断: 'undecided',
  信号冲突: 'mixed'
})

export const ANALYST_SHARED_WRITING_RULES = Object.freeze([
  {
    /** 渲染契约：界面与推送按这个闭集取色取值。 */
    id: 'three-directions',
    // 词表从 `ANALYSIS_DIRECTION_TERMS` 来：题面怎么写与解析认什么不许各写一份。
    text: `方向只取这五个词之一：${ANALYSIS_DIRECTION_TERMS.join('、')}。判不出写「暂不判断」并说清缺哪项，证据互相打架写「信号冲突」并说清哪两条——这两个词不许写成「震荡」。`
  },
  {
    /** 读者可见语义：两种「没有」不能合并。 */
    id: 'gap-three-states',
    text: '缺口三态：暂时读不到 / 源未给出 / 尚未公布。「确实没有」与「拿不到」必须分开写，混成一态会让读者以为数据本来就不存在。'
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
     *
     * 这一条**只管这几个标题叫什么、按什么顺序**；每个块里要回答什么、怎么推，
     * 由各角色自己的 `SKILL.md` 定。
     */
    id: 'six-blocks',
    text: '六个小标题按此顺序：判断前提、因果链、证据与推导、数据缺口、本次变化、情景与后续关注；只写标题与内容，正文里不出现任何 HTML 标签或页面结构标记（版式由界面负责）。各块内部回答什么由该角色自己的 skill 决定。'
  },
  {
    /** 最小红线：不是文体，是「读者看不懂」。 */
    id: 'no-internal-talk',
    text: '不把内部的东西写进正文：版本、进度、本版做到哪一步都不写；不抄内部原因码（读不到就写「这次没拿到」并说清是哪一块）；不写原始机器时刻（要指时间就写「本期」「上一次」，具体时刻由界面显示）；不写对提问与流程的自指（「这一问」「按题目要求」），也不叙述取证过程与来源归类——直接说市场事实。'
  }
] as const satisfies readonly AnalystSharedWritingRule[])

/** 渲染成 instructions 里那一段编号列表。 */
export function renderAnalystSharedWritingRules(): string {
  return ANALYST_SHARED_WRITING_RULES.map((rule, index) => `${index + 1}. ${rule.text}`).join('\n')
}

/** 标题行：两份 skill 与 instructions 都靠它认出「这是同一段」。 */
export const ANALYST_SHARED_WRITING_HEADING = '渲染契约（方向闭集、缺口三态、六个小标题；写法与分析方式在各角色自己的 skill 里）：'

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
  '渲染契约（方向闭集、缺口三态、六个小标题）见 agent instructions，本文件不重复；**你自己的分析方式写在本文件里**，不与他人共用。'
