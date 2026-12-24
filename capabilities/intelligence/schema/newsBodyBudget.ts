/**
 * 新闻正文两档内容预算的唯一常量出处（r57 P1-1，2026-12-25）。
 *
 * 放在 schema 层是为了让写入/截断侧（schema/newsSentiment、news-sentiment 的查询与抽取）与
 * prompt 采样侧共用同一份数值，避免各自再写一份 8000/4000。
 * - NEWS_ANALYSIS_BODY_BUDGET：进模型题面的分析预算（头中尾采样用，首期沿用旧 slice(0,4000)）。
 * - NEWS_ENRICH_BODY_BUDGET：正文抽取入 news_document / 详情回显的上限（保持现状 8000；不采样、不改原文）。
 */
export const NEWS_ANALYSIS_BODY_BUDGET = 4000
export const NEWS_ENRICH_BODY_BUDGET = 8000
