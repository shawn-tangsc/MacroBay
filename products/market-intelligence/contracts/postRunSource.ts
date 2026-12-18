/**
 * **临时转发件（2026-12-18，W1）**：`PostRunSource` 已搬进 `capabilities/we-media/contracts/`。
 *
 * 为什么还留这一行：发稿单详情页 `PostRunDetailBody.tsx` 是用户设计定稿，`postRunDesignFreeze`
 * 钉了它的 sha256，改它需要用户先点头。W1 只搬形状、不改页面，于是旧 import 路径继续能解析。
 *
 * 到期：W5 把 `postRunDetail/` 整个搬进 `capabilities/we-media/ui/` 时，那个页面改成相对
 * import，本文件删除；删之前这里不许再加任何东西。
 */
export type { PostRunSource } from '@capabilities/we-media'
