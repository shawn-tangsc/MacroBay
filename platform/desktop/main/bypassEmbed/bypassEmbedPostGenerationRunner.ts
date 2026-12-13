/**
 * 「生成帖子」按钮的运行入口注册处（2026-12-13）。
 *
 * 为什么是注册位而不是平台自己实现：素材在新闻库、成员与留痕口径在巳蛇那条线（产品侧），
 * 平台只负责把按钮的 IPC 转发给产品注册的 runner；没注册就如实回「未接线」，不假装跑过。
 */
/**
 * 一次「生成帖子」要写的素材（读者引用那条的标题 + 正文原文）。
 *
 * 频道那条路（`generate_post` 工具）**必须显式给**：不猜、不自己挑一条新闻；
 * 殿里那颗按钮不给（`runner()`），仍按本线原口径取新闻库里最新一条。
 */
export type PostGenerationRequest = Readonly<{ title: string; body: string }>

export type PostGenerationRunner = (input?: PostGenerationRequest) => Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>

let runner: PostGenerationRunner | undefined

/** 产品启动时调一次；重复注册以后一次为准。 */
export function setPostGenerationRunner(next: PostGenerationRunner | undefined): void {
  runner = next
}

export function postGenerationRunner(): PostGenerationRunner | undefined {
  return runner
}

/** 用例用：清空注册。 */
export function forgetPostGenerationRunnerForTest(): void {
  runner = undefined
}
