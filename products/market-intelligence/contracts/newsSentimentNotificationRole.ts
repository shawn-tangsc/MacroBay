/**
 * 舆情推送的**产出角色**（用户 2026-12-06）：读者在手机上回复一条舆情推送后再提问，问题要落到
 * 发这条推送的角色上，而不是落回默认角色（数字货币市场解读员）。
 *
 * 一份真源：推送提交处读它，清单 `agents[]` 里那一行必须是同一个 id——`newsSentimentNotificationRole.test.ts`
 * 逐条对清单，清单改名而这里没跟会当场红。
 *
 * 三条不许（与 `MARKET_STATE_NOTIFICATION_AGENT_ID`、`DAILY_BRIEF_EDITOR_AGENT_ID` 同一条规矩）：
 * 不许写中文标题（标题是展示文案，会改）；不许从标题反解角色；不许用默认角色顶替——顶替等于把
 * 读者的追问交给另一条线的角色。
 *
 * 为什么不放 `agents/agents/newsSentimentAnalyst.ts`：服务侧（推送提交处）不能反向依赖智能体种子模块，
 * 那会把种子装配拖进服务运行时；契约层是两边都读得着的最底一层。
 */
/**
 * 舆情推送署谁的名字：**申猴**（2026-12-10）。
 * 旧值 `news-sentiment-analyst` 已随该智能体退役（用户 2026-12-10：删掉、不再注册），
 * 留着会把读者回复交给一个不存在的角色。真正产出这条内容的作者就是新闻线的申猴。
 */
export const NEWS_SENTIMENT_NOTIFICATION_AGENT_ID = 'zodiac-monkey'
