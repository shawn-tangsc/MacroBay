import type { ProductSkillRegistration } from '../../../platform/product-manifest'

/**
 * 本产品的技能声明（清单里的 `skills`）。
 *
 * 单独成文件是因为清单已到体积线：这里是**纯数据**，不读环境、不判断。改技能只动这一处，
 * 清单那边只留一行引用。
 */
export const marketIntelligenceSkills: readonly ProductSkillRegistration[] = [
  { id: 'market-analysis-skill-v1', title: '市场影响分析', description: '使用可追溯证据生成条件式市场分析。', module: './agents/skills/market-analysis' },
  {
    id: 'daily-brief-editor-skill-v1',
    title: '每日简报 AI 编辑',
    description: '以交易分析师视角决定日报候选的展示与 why，缺失结论可带来源补查。',
    module: './agents/skills/daily-brief-editor'
  },
  {
    id: 'macro-event-analysis-skill-v1',
    title: '宏观事件分析',
    description: '按一场发布的实际值、预期与前值做条件式判断，写法与五段话术（用户 2026-11-27）。',
    module: './agents/skills/macro-event-analysis'
  },
  {
    id: 'news-sentiment-analysis-skill-v1',
    title: '舆情事件分析',
    description: '按一条已发布情报的强度与标的做条件式判断，写法与五段话术（用户 2026-11-27）。',
    module: './agents/skills/news-sentiment-analysis'
  },
  {
    id: 'market-state-skill-v1',
    title: '市场状态（子鼠）',
    description: '读跨资产五条腿与相对强弱，用四态表达读数状态；不做预测点位，不越界到其它模块。',
    module: './agents/skills/market-state'
  },
  {
    id: 'daily-review-skill-v1',
    title: '复盘',
    description: '收盘后逐条对账今天的判断，错只归三类（证据不足／阈值太松／传导判断错），产出改提示词或改阈值的具体建议。',
    module: './agents/skills/daily-review'
  },
  {
    id: 'market-trading-skill-v1',
    title: '看行情做交易',
    description: '盘中只给持仓含义与动作（不追／减半／分批／等确认），不给点位；动作挂在读数上、带失效条件。',
    module: './agents/skills/market-trading'
  },
  {
    id: 'publish-review-skill-v1',
    title: '审稿发帖',
    description: '发出去前过一道：数字有出处、时刻统一、无内部码与 HTML、判断带条件，再按渠道给成稿。',
    module: './agents/skills/publish-review'
  },
  {
    id: 'intelligence-ops-skill-v1',
    title: '情报运维',
    description: '先读后写、一次一改、凭据不经过模型。',
    module: './agents/skills/intelligence-ops'
  }
]
