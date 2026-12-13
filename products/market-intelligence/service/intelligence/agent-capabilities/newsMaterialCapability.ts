import { newsMaterialInputSchema, newsMaterialOutputSchema } from './newsMaterialCapabilitySchemas'


/**
 * 新闻判读素材（2026-12-13 用户：巳蛇要能直接问申猴要某条新闻的结论）。
 * 条目单独成文件：能力目录已顶在体积基线上，只能变小。
 */
/** 只读能力统一的上限（与能力目录内同一个值：64 KiB）。 */
const READ_OUTPUT_BYTES = 64 * 1024

export const newsMaterialCapability = {
    id: 'get_news_material',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '新闻判读素材', 'en-US': 'News judgement material' },
    description:
      '读取某条新闻**判读出来的结构化素材**（一行一个字段）：事件类、涉及实体、量级与系统性、市场敏感度、谁最关心、值不值得深读与理由、这条新闻是什么、影响哪个市场、传导、经济影响、什么情况下会变、读数核对、要不要转深评与理由、判读时间。两种取法二选一：`itemId`，或 `title` + `publishedAt`（标题完全相等、发布时间 ±60 秒内定位同一条；找不到明确回「找不到这条素材」，绝不挑一条）。限制：查不到就回 state=unavailable，message 分三种——「没有这条素材」（库正常、这条没素材）、「读不到素材库：原因」（库打不开）、「找不到这条素材」（无 id 取法没命中）；不返回空对象、不回落别的新闻、不猜；只读，不触发打分或翻译；不含 runId / eventGroupId / storyKey / 版本号。',
    inputSchema: newsMaterialInputSchema,
    outputSchema: newsMaterialOutputSchema,
    handlerId: 'market-intelligence.get-news-material',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  } as const
