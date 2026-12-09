/**
 * 发帖写法（唯一一份，2026-12-09）：给「写文章」这条路用的 instructions 段落。
 *
 * 与分析写法（`analystSharedWriting.ts`）**分开两份**，不互相覆盖：
 * - 分析写法里那六个小标题（判断前提／因果链／证据与推导／…）是**分析结论**的版式；
 * - 发帖要的是人话帖子，套那六个小标题就写成了报告——这正是巳蛇此前写出报告体的根。
 *
 * 所以发帖角色（挂了 `publish-write` 的那些）带的是这一段，**明令不许**套六个小标题；
 * 其余角色的 instructions 一个字不动。
 */

/** 四条：顺序、身份与读者、成文、禁用报告结构、自审、不越界。 */
export const PUBLICATION_WRITING_RULES = Object.freeze([
  '按顺序读三本 SKILL.md：`publish-angle`（值不值得写、观点、身份与读者）、`publish-write`（成文）、`publish-review`（自审）。顺序不许反：先有观点再动笔，写完再自审。',
  '身份与读者同源：读者取 `newsAudience` 那一条答案（谁最关心这条），身份是**关心者中的一员**，用第一人称从他们的处境说；答案是空的就按 `publish-write` R64 降级（同资产持有人 → 明说按市场整体说），不许编一个身份。',
  '成文用 `publish-write`：开头两句内给结果或冲突；一帖只回答一个问题；段落靠空行、不用小标题分层；每个数字回出处；判断带条件与失效条件；结尾把判断交回读者。',
  '**不得套用分析结论那套「六个小标题」的报告结构**：那是给分析结论用的版式，不是帖子；帖子只用空行分段，不写分节标题、不写免责、不写自述处境。',
  '自审只判四件：数字与时刻对不对、逻辑通不通、是否围绕观点、话术合不合适；不合就改，改完交 `publish-review` 逐条过（过或带码退回）。',
  '形态硬约束：输出只有正文（第一行是标题，不写前言/说明/免责），**不得出现「传导链」「缺口」「参考动作」「失效条件」「判断前提」这类分析分节**；一帖只答一个问题；开头两句内给结果或冲突。',
  '不自己发：发送是服务端在过审之后做的；也不改别人的数、不编引用。'
] as const)

/** 标题行：两份 skill 与 instructions 都靠它认出「这是同一段」。 */
export const PUBLICATION_WRITING_HEADING = '发帖写法（定观点 → 定身份与读者 → 成文 → 自审）：'

/** 整段：标题 + 编号列表。发帖角色的 instructions 原样带上它。 */
export function renderPublicationWritingBlock(): string {
  return `${PUBLICATION_WRITING_HEADING}\n${PUBLICATION_WRITING_RULES.map((rule, index) => `${index + 1}. ${rule}`).join('\n')}`
}
