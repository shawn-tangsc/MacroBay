import type { ProductAgentRegistration } from '../../../platform/product-manifest'

import { allAgentRoles } from './agentRoles'

/**
 * 本产品的内置智能体声明（清单里的 `agents`）。
 *
 * 单独成文件与 `marketIntelligenceSkills` 同一个理由：清单已到体积线，而这里是**纯数据**，
 * 不读环境、不判断。加一个助手只动这一处，清单那边只留一行引用。
 *
 * 每个助手的 `instructions` 都只有一句、指向自己的 skill——五段话术与推理顺序住
 * `agents/skills/<name>/SKILL.md`，两处各写一份就是两份规则。
 */
/**
 * 简报这条线产出通知的角色 id（手机「回复某条推送」据此把问题落回来）。
 *
 * 一份真源：清单里那一行与通知提交两处都读它。**不许在通知里手写中文标题**——标题是展示文案，
 * 会改；也不许从标题反解角色（通道线 `522e95da6` 只接受角色键）。
 */
export const DAILY_BRIEF_EDITOR_AGENT_ID = 'daily-brief-editor'

/**
 * 宏观日历这条线产出通知的角色 id（手机「回复某条推送」据此把问题落回来）。
 *
 * 一条真源：清单里那一行、通知提交、以及智能体自身的 seed 都读它。
 *
 * 为什么不派给丑牛：它的职责写死是「只播三样，不解读、不代发」——读者在手机上回复一条播报通常是
 * 要问「这场发布意味着什么」，落到它身上只会被挡回来。宏观事件分析师才是按实际值/预期/前值给判断
 * 的那个角色。
 *
 * 这里**不写任何角色 id**：注册表必须从 `agentRoles` 那张表生成，字面量一进来，
 * `zodiacAgents` 那条守卫就分不清「注释里提了一句」与「又手写了一份」。
 */
export const MACRO_EVENT_ANALYST_AGENT_ID = 'macro-event-analyst'

/**
 * 日历**取证员**（用户 2026-12-10）：一次一条、零上下文的一次性任务。
 *
 * 与「发布后解读」是两个不同的 profile：解读挂丑牛本体那份 `ox-macro-event-analysis`，
 * 取证是这只单独的、只读、只回结构化结果的执行单元；两者不合并成一个 id。
 */
export const CALENDAR_EVIDENCE_SCOUT_AGENT_ID = 'calendar-evidence-scout'

export const marketIntelligenceAgents: readonly ProductAgentRegistration[] = [
  {
    id: 'crypto-market-analyst',
    title: '数字货币市场解读员',
    description: '基于可追溯市场证据生成条件式分析。',
    // 频道的默认助手（用户 2026-12-04 定）：频道设置里不再可选，消息交给它作答。
    // 这里是**唯一**来源；设置页与服务端都经 `resolveDefaultAgentId` 读它，不各抄一份。
    isDefault: true,
    seedModule: './agents/agents/cryptoMarketAnalyst',
    seedOnStartup: true,
    skillIds: ['market-analysis-skill-v1', 'intelligence-ops-skill-v1'],
    toolIds: ['get_market_analysis_context', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
    workflowIds: ['market-analysis-auto-run-v1']
  },
  {
    id: MACRO_EVENT_ANALYST_AGENT_ID,
    title: '宏观事件分析师',
    description: '按一场发布的实际值、预期与前值，给出条件式方向与参考动作。',
    seedModule: './agents/agents/macroEventAnalyst',
    seedOnStartup: true,
    // 第二份技能是取数规矩（`calendar-release-value-lookup`）：它只回答「某一期那个测度到底是多少」，
    // 与写法规矩（`macro-event-analysis`）分开放——两套规矩混在一份文件里，改一处另一处不会报错。
    skillIds: ['macro-event-analysis-skill-v1', 'calendar-release-value-lookup-skill-v1'],
    // 人工追问 / 现场核数用：日历该有值却没有时，去网上核那一期那一个测度。
    // 自动回补不经过 agent（服务函数直调），这一条不接进自动链路。
    toolIds: ['get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure', 'search_release_value'],
    workflowIds: []
  },
  {
    id: 'news-sentiment-analyst',
    title: '舆情分析师',
    description: '按一条已发布情报的强度与标的，给出条件式方向与参考动作。',
    seedModule: './agents/agents/newsSentimentAnalyst',
    seedOnStartup: true,
    skillIds: ['news-sentiment-analysis-skill-v1'],
    toolIds: ['get_market_analysis_context', 'explain_figure'],
    workflowIds: []
  },
  {
    id: DAILY_BRIEF_EDITOR_AGENT_ID,
    title: '每日简报编辑',
    description: '以交易分析师视角决定日报候选可见性并生成编辑层。',
    seedModule: './agents/agents/dailyBriefEditor',
    seedOnStartup: true,
    skillIds: ['daily-brief-editor-skill-v1'],
    toolIds: [],
    workflowIds: []
  },
  {
    id: CALENDAR_EVIDENCE_SCOUT_AGENT_ID,
    title: '日历取证员',
    description: '一条事件一次取证：共识、公布时刻或官网地址；只读检索，不写库，只回结构化结果。',
    seedModule: './agents/agents/calendarEvidenceScout',
    // 一次性任务：不进启动名单、不占常驻聊天席位；派单时按 id 现建现用。
    seedOnStartup: false,
    skillIds: ['calendar-evidence-scout-skill-v1'],
    // 只读：唯一登记过的检索工具。抓取走平台联网口，清单里没有任何写库/写文件能力。
    toolIds: ['search_release_value'],
    workflowIds: []
  }
,
  /**
   * 十二生肖（用户 2026-12-05：注册 12 个，且做成通用方式）。
   *
   * 一行一枚生肖来自 `contracts/agentRoles.ts`（唯一真源）；文案、工具、技能、顺序都读那一张表，
   * 这里不手写任何一条。seed 走同一个 `buildZodiacAgentSeed`，每个生肖只有一个薄壳模块
   * （产品注册表要求每个智能体各有一个 `seedModule`）。
   *
   * 与既有四条**并存**：用户 2026-12-05 明确「宏观事件分析师、舆情分析师暂时不要删，留着就好」，
   * 所以申猴（重点舆情）、辰龙（宏观发布）是**新增**入口，旧的两个不动——同一个能力因此有两个入口，
   * 这是用户拍板的现实，不是重复实现，别当 bug 删。
   */
  ...allAgentRoles.map((role): ProductAgentRegistration => ({
    id: role.agentId,
    title: role.title,
    description: role.description,
    // 三种壳目录：生肖 `zodiac/`、专职写手 `writer/`、小弟 `deputy/`。
    // **按角色类型判，不按 id 前缀**：小弟的 id 也共用生肖前缀，前缀会把它们指到 `zodiac/*`——
    // 2026-12-11 构建就红在这里（壳其实在 deputy/）。
    seedModule: role.groupKind === 'deputy'
      ? `./agents/agents/deputy/${role.agentId}`
      : role.agentId.startsWith('publish-writer-') || role.agentId.startsWith('publish-material-')
        ? `./agents/agents/writer/${role.agentId.replace(/^publish-writer-|^publish-material-/u, '')}`
        : `./agents/agents/zodiac/${role.agentId.replace(/^zodiac-/u, '')}`,
    // 小弟不常驻（用户 2026-12-11）：表里写 false 的就不在启动时建 bot，派单时按 id 现建现用。
    seedOnStartup: role.seedOnStartup ?? true,
    skillIds: [...role.skillIds],
    toolIds: [...role.toolIds],
    workflowIds: []
  }))
]
