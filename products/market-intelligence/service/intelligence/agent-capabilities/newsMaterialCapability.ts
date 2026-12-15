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
      '读取某条新闻**判读出来的结构化素材**（一行一个字段）。'
      + '返回字段：`state`、`itemId`、`judgedAt`（这批字段最近一次写入的判读时间），以及 `material` 里的一项一字段——'
      + '`eventKind` 事件类、`entities` 涉及实体、`magnitude` 量级、`systemic` 系统性、`sensitivity` 市场敏感度（high/medium/low）、'
      + '`audience` 谁最关心、`worthDeepRead` 值不值得深读与 `deepReadReason` 理由、`interpretation` 这条新闻是什么、'
      + '`markets` 影响哪个市场、`transmission` 传导、`readings` 读数核对、`invalidation` 什么情况下会变、'
      + '`economicImpact` 经济影响、`transferToDeepReview` 要不要转深评与 `transferReason` 理由；另带 `failedFields` 字段级缺失与 `message`。'
      + '不含 runId / eventGroupId / storyKey / 版本号。'
      + '取不到时的状态词：只有 `state=available` 与 `state=unavailable` 两种，`unavailable` 必须带 `reason`，五值原样——'
      + '`material-not-found`「没有这条素材」（库正常、这条没有素材行）、'
      + '`material-unreadable`「读不到素材库：<原因>」（库打不开或读时抛错）、'
      + '`item-not-found`「找不到这条素材」（无 id 取法没定位到同一条）、'
      + '`news-store-unreadable`「读不到新闻库：<原因>」（无 id 取法连新闻库都读不到）、'
      + '`input-required`「请给出 itemId，或标题加发布时间」。'
      + '「没有」与「读不到」是两态，不许互相改写、不许印成一句通用失败。'
      + '无 id 怎么办：`itemId` 优先；没有 `itemId` 时必须**同时**给 `title` + `publishedAt`——'
      + '标题（原题或中文译文）**完全相等**、发布时间在 **±60 秒**内定位同一条；命中 0 条或命中多条（同名不同条）都回 '
      + '`unavailable` + `item-not-found`，**绝不挑一条、绝不回落「最近一条」**；只给标题或只给时间回 `input-required`。'
      + '限制：不返回空对象、不猜、不触发打分或翻译；只读。',
    inputSchema: newsMaterialInputSchema,
    outputSchema: newsMaterialOutputSchema,
    handlerId: 'market-intelligence.get-news-material',
    timeoutMs: 10_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  } as const
