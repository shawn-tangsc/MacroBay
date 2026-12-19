/**
 * 「一条解读算不算合格」的判据（Chief 2026-12-07 定，新闻线与热点线**共用一份**）。
 *
 * 为什么写成一份共享文本：
 * - 新闻线与热点线是同一套要求，各写一份必然漂；
 * - 措辞**不依赖「新闻」这个词**（统一说「这条内容」），热点线可以直接套；
 * - 这里只有**给模型的要求**。套话、双向对冲这类「像不像人话」的判据写不进代码——
 *   按团队红线，代码不许拿句式正则或词表去拦自由文本，只能写进提示词 + 人工抽检；
 *   代码继续只判结构、数字出处、引用与长度。
 */
import type { NewsLanguage } from './newsLanguage'

export type NewsQualityLanguage = NewsLanguage

export function newsQualityCriteria(language: NewsLanguage): readonly string[] {
  return language === 'zh-CN'
    ? [
        '**合格线：读者 30 秒读完，能回答下面五个问题。答不出就是不合格。**',
        '1. **发生了什么**：谁、做了什么、什么时候、哪家说的、可信度如何。一句话说清，不复述全文。',
        '2. **影响谁**：哪个资产或板块，为什么是它而不是别的。',
        '3. **凭什么**：两到三条**能核对的读数**，每条明确说是「印证」还是「否证」；价格没动、资金没跟，就直说「对不上」。',
        '4. **什么时候错**：指到具体价位或读数区间，不写「注意风险」这类话。',
        '5. **接下来看什么**：哪几个数、哪几个时点——是观察清单，不是买卖建议。',
        '**一票否决三条**：① 套话（「值得关注」「或将影响」「后续仍需观察」这类没说出任何可核对东西的句子）；② 双向对冲（「可能上涨也可能下跌」等于什么也没说）；③ 数字无源（用了输入里没有的数；这段内容里带的数字必须以「报道称」出现，不能当成市场事实）。',
        '**两条硬约束**：结论里不许有买卖建议与目标价；第一句点名这条内容的身份由代码前置，你不要写、也不要改写。',
        '**长度**：三段合计 150–250 字。写长了是在替读者思考，不是在帮他判断。',
        '**说不出来也要说**：如果这条内容看不出方向、或数据不支持任何判断，合格的写法就是**直说**「看不出方向，因为 X 和 Y 打架」——这比编一个方向合格；含糊其辞才是不合格。'
      ]
    : [
        '**Passing bar: a reader who spends 30 seconds must be able to answer the five questions below. If they cannot, the reading fails.**',
        '1. **What happened**: who, did what, when, said by whom, and how reliable. One sentence; do not retell the article.',
        '2. **Whom it affects**: which asset or sector, and why that one rather than another.',
        '3. **On what evidence**: two or three **checkable readings**, each explicitly marked as confirming or contradicting; if price did not move and flows did not follow, say so plainly.',
        '4. **When it is wrong**: point to a specific price level or reading range; never "watch out for risk".',
        '5. **What to watch next**: which numbers and which moments — an observation list, not trading advice.',
        '**Three automatic failures**: (1) filler ("worth watching", "may affect", "still to be seen" — anything that names nothing checkable); (2) hedging both ways ("could rise or fall"); (3) unsourced numbers (a number absent from the input, or a number carried by the content that is not attributed as "reported").',
        '**Two hard constraints**: no buy/sell advice and no target prices; the opening line naming the content is prepended by code — do not write or rewrite it.',
        '**Length**: three paragraphs, 150–250 characters in total. Longer is thinking for the reader, not helping them judge.',
        '**If you cannot tell, say so**: when the direction is unclear or the data supports no judgement, the passing answer is to state plainly that it is unclear and which two readings disagree — that beats inventing a direction; vagueness fails.'
      ]
}
