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

/**
 * 六条：先读技能 → 身份与读者 → 传导 → 不套报告结构 → 形态与交付 → 不自己发。
 *
 * 2026-12-15 精简（用户「说话干净利落」＋Chief「这 9 条每条消息都背着，最耗 token」）：删掉已作废的
 * Q0–Q8 分段问答、三档版面／style-defaulted、`<稿>`/STATE、五段拼接这些旧流程话，只留现行判据。
 */
export const PUBLICATION_WRITING_RULES = Object.freeze([
  '先读 `publish-angle`（值不值得写、观点、身份与读者）→ `publish-write`（成文）→ `publish-review`（自审），母本照 `publish-playbook`；顺序不许反：先有观点再动笔，写完再自审。',
  '身份与读者同源：读者取 `newsAudience` 那一条答案，身份是**关心者中的一员**，用第一人称从他们的处境说；答案为空就按 `publish-write` 降级（同资产持有人 → 明说按市场整体说），不许编。',
  '**先判传导**：同一资产、可指的时间窗、至少一条读数或已发生的事实，三条缺一不算；无传导的帖子不写方向、不写动作、不写失效条件，改写成「这条讲的是什么／为什么与价格无关／值得盯哪个节点」。',
  '**不得套用分析结论那套六个小标题的报告结构**：帖子只用空行分段，不写分节标题、不写免责、不写自述处境。',
  '形态硬约束：只交正文（标题单独一棒交），开头两句内给结果或冲突，一帖只答一个问题，每个数字回出处；回执六项以 `爆点：`／`判断：`／`依据：`／`反证：`／`失效条件：`／`身份：` 开头，只进记录、不进正文；不交半稿与过程，正文不加任何前缀或署名。',
  '不自己发：发送由平台在过审之后做；也不改别人的数、不编引用。'
] as const)

/** 标题行：两份 skill 与 instructions 都靠它认出「这是同一段」。 */
export const PUBLICATION_WRITING_HEADING = '发帖写法（定观点 → 定身份与读者 → 成文 → 自审）：'

/** 整段：标题 + 编号列表。发帖角色的 instructions 原样带上它。 */
export function renderPublicationWritingBlock(): string {
  return `${PUBLICATION_WRITING_HEADING}\n${PUBLICATION_WRITING_RULES.map((rule, index) => `${index + 1}. ${rule}`).join('\n')}`
}
