/**
 * 本能力支持**打分**哪几种语言（G11-5 判读层，2026-12-19 架构师裁定）。
 *
 * 这不是「能力层写死界面语言」：被禁的是市场常量；这里声明的是能力边界——
 * 舆情评分对哪几种界面语言各有一套题面与结论串，换一种语言就是换一套问法。
 *
 * **值的唯一来源是平台**（`platform/settings/schema/appSettings.ts` 的 `supportedLanguages`）。
 * 产品侧装配处做穷尽映射 `toScoringLanguage(language: AppLanguage)`（`switch` + `never` 兜底），
 * 平台加第三种语言时编译红落在装配源头（`platform/desktop/main/app.ts` 把三值赋给两值返回值），
 * 不是落在这个联合上——所以这份联合本身不需要跟着平台改，改的是产品那次映射。
 *
 * 能力包**不许** import `@platform/settings`（G14，含 `import type`），因此联合只能自持一份。
 * 数组常量同时供产品侧反漂移用例取值（与 `supportedLanguages` 逐项相等），
 * **不许**在用例里再抄一份 `['zh-CN', 'en-US']` 字面数组——那会变成第三个副本。
 */
export const NEWS_SCORING_LANGUAGES = Object.freeze(['zh-CN', 'en-US'] as const)

export type NewsScoringLanguage = (typeof NEWS_SCORING_LANGUAGES)[number]
