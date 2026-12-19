import type { ProductSkillRegistration } from '../../../platform/product-manifest'

/**
 * 本产品的技能声明（清单里的 `skills`）。
 *
 * 单独成文件是因为清单已到体积线：这里是**纯数据**，不读环境、不判断。改技能只动这一处，
 * 清单那边只留一行引用。
 */
export const marketIntelligenceSkills: readonly ProductSkillRegistration[] = [
  { id: 'market-analysis-skill-v1', title: '市场影响分析', description: '使用可追溯证据生成条件式市场分析。', module: '../../platform/ai/agent/skills/market-analysis' },
  {
    id: 'daily-brief-editor-skill-v1',
    title: '每日简报 AI 编辑',
    description: '以交易分析师视角决定日报候选的展示与 why，缺失结论可带来源补查。',
    module: '@capabilities/briefing/skills/daily-brief-editor'
  },
  {
    id: 'calendar-release-value-lookup-skill-v1',
    title: '网上回补某一期读数',
    description: '日历该有值却没有时，去网上找回那一期那一个测度；四条核对（同期次、同测度、给网址、片段含该数）不过即不可得。',
    module: '@capabilities/event-watch/skills/calendar-release-value-lookup'
  },
  {
    id: 'macro-event-analysis-skill-v1',
    title: '宏观事件分析',
    description: '按一场发布的实际值、预期与前值做条件式判断，写法与五段话术（用户 2026-11-27）。',
    module: '@capabilities/macro-research/skills/macro-event-analysis'
  },
  {
    id: 'news-sentiment-analysis-skill-v1',
    title: '舆情事件分析',
    description: '按一条已发布情报的强度与标的做条件式判断，写法与五段话术（用户 2026-11-27）。',
    module: '@capabilities/intelligence/skills/news-sentiment-analysis'
  },
  {
    id: 'market-state-skill-v1',
    title: '行情观察台（子鼠）',
    description: '读跨资产五条腿与相对强弱，用四态表达读数状态；不做预测点位，不越界到其它模块。',
    module: '@capabilities/market-watch/skills/market-state'
  },
  {
    id: 'daily-review-skill-v1',
    title: '复盘台',
    description: '同一场发布的第二次运行：只写跟首份比哪些读数变了、哪些没变，比不了的带理由码，不重写首屏结论。',
    module: '@capabilities/retrospect/skills/daily-review'
  },
  {
    id: 'market-trading-skill-v1',
    title: '交易厅',
    description: '量化交易策略、回测与 Polymarket 套利：把规则写成可检验的策略、扣完成本在历史上验证、算出预测市场的价差与容量；不下单、不承诺收益。',
    module: '@capabilities/trading-desk/skills/market-trading'
  },
  {
    id: 'publish-angle-skill-v1',
    title: '选题与观点',
    description: '从一条已分类的新闻/热点判断值不值得写；值得时给一句观点、方向、圈子、短标签、理由、有效期与依据引用。',
    module: '@capabilities/we-media/skills/publish-angle'
  },
  {
    id: 'publish-write-skill-v1',
    title: '写文章',
    description: '把一句观点＋依据＋口吻写成可发布的正文：钩子、结构、口吻、数字回出处、条件与失效条件、去 AI 味、收尾。',
    module: '@capabilities/we-media/skills/publish-write'
  },
  {
    id: 'publish-deep-review-skill-v1',
    title: '深评写法',
    description: '跨时点的长文：为什么／怎么传导到钱／什么情况下我错，末尾一个能核对的失效条件；与 publish-write 的分界是体裁不是版面。',
    module: '@capabilities/we-media/skills/publish-deep-review'
  },
  {
    id: 'publish-review-skill-v1',
    title: '新闻编辑部',
    description: '发出去前过一道：数字有出处、时刻统一、无内部码与 HTML、判断带条件，再按渠道给成稿。',
    module: '@capabilities/we-media/skills/publish-review'
  },
  {
    id: 'publish-playbook-skill-v1',
    title: '观点评论方法论',
    description: '写手与审稿共用的母本：为什么这么写、正面与反面范例、每种情绪怎么落到读者的钱与时间上；SKILL.md 的结构以它为准。',
    module: '@capabilities/we-media/skills/publish-playbook'
  },
  {
    id: 'publish-material-skill-v1',
    title: '梳理素材',
    description: '把一条新闻整理成素材单：事实句、原文引句、读数明细、来源与发布时间、传导、失效条件；取不到就说取不到，不判稿。',
    module: '@capabilities/we-media/skills/publish-material'
  },
  {
    id: 'capability-map-skill-v1',
    title: 'Bot 能力清单',
    description: '谁取什么、从哪个读口取：14 行索引（角色／取什么／只读工具／字段摘要／缺时状态词／核对时间）；返回字段以工具说明为准，谁能取以角色表为准。',
    module: '../../capabilities/shared-skills/capability-map'
  },
  {
    id: 'calendar-broadcast-skill-v1',
    title: '事件监听台（丑牛）',
    description: '只播名字、时刻、还有多久；同一发布时刻合成一条，不解读、不代发。',
    module: '@capabilities/event-watch/skills/calendar-broadcast'
  },
  {
    id: 'ox-macro-event-analysis-skill-v1',
    title: '日历发布解读（丑牛）',
    description: '丑牛自己的宏观发布解读：先核对发布与共识，再讲偏离、对利率与风险资产的含义、什么条件下判断失效。',
    module: '@capabilities/event-watch/skills/ox-macro-event-analysis'
  },
  {
    id: 'calendar-evidence-scout-skill-v1',
    title: '日历取证（一次性）',
    description: '一条事件一次取证：共识值／公布时刻／官网地址；只读检索、不写库、只回结构化结果，不带历史。',
    module: '@capabilities/event-watch/skills/calendar-evidence-scout'
  },
  {
    id: 'fear-greed-skill-v1',
    title: '情绪交易所（寅虎）',
    description: '看情绪换没换档、期权偏斜同不同意，按代码里的触发口径解释为什么跑。',
    module: '@capabilities/sentiment/skills/fear-greed'
  },
  {
    id: 'daily-briefing-skill-v1',
    title: '日报社（卯兔）',
    description: '读当天六行读数与已发布结论讲人话；读不到日报正文、不生成不重生成。',
    module: '@capabilities/briefing/skills/daily-briefing'
  },
  {
    id: 'funds-skill-v1',
    title: '资金账房（未羊）',
    description: '稳定币存量与净流、链上池子、ETF 每日净流（T+1）：钱在进还是在出。',
    module: '@capabilities/funds-ledger/skills/funds'
  },
  {
    id: 'positioning-skill-v1',
    title: '合约赌坊（戌狗）',
    description: '持仓量（15 分钟桶）与资金费率的符号反转：杠杆在加还是在去、谁在付费。',
    module: '@capabilities/derivatives/skills/positioning'
  },
  {
    id: 'session-open-skill-v1',
    title: '开盘钟楼（酉鸡）',
    description: '三个开盘到点各看一次：过去 8 小时怎么走、是谁在推、后面 8 小时盯什么、动作；不等信号、不给点位。',
    module: '@capabilities/market-open/skills/session-open'
  },
  {
    id: 'plain-speech-skill-v1',
    title: '说人话',
    description: '所有角色共用的说话规则：八条基本要求、AI 味式1–式9、观点评论要避免的雷；全是提示词规则，不许写成正则或词表去拦输出。',
    module: '../../capabilities/shared-skills/plain-speech'
  },
  {
    id: 'intelligence-ops-skill-v1',
    title: '情报运维',
    description: '先读后写、一次一改、凭据不经过模型。',
    module: '@capabilities/data-sources/skills/intelligence-ops'
  }
]
