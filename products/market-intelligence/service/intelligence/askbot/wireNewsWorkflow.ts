import { join } from 'node:path'

import type { AskBotWorkflow } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

import { createMonkeyNewsWorkStore } from '../monkey-work/monkeyNewsWorkStore'
import { createNewsWorkflow, parseLabelled } from './newsWorkflow'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/**
 * 申猴新闻链（`news`）的装配：注册工作流 + 把每一单写进 `monkey_news_work`。
 *
 * 与 `wirePostWorkflow` 同形：库打不开就只关掉留痕，工作流照常注册（不能因为记不下来就不干活）。
 * 一次工作一行：三段产出各自留档（谁做了什么一眼看得出），失败只写 `failed + failure_code`。
 */
export function wireNewsWorkflow(input: Readonly<{
  register: (name: string, workflow: AskBotWorkflow) => void
  dataDir: string
  log?: LogFn
  /** 测试用：直接给一个 store（`:memory:`）。 */
  store?: ReturnType<typeof createMonkeyNewsWorkStore>
}>): void {
  const store = input.store ?? ((): ReturnType<typeof createMonkeyNewsWorkStore> | undefined => {
    try {
      return createMonkeyNewsWorkStore(join(input.dataDir, 'monkey-news-work.sqlite'))
    } catch (error) {
      input.log?.('warn', 'monkey-news-work-store-unavailable', { message: error instanceof Error ? error.message : String(error) })
      return undefined
    }
  })()

  input.register('news', createNewsWorkflow({
    log: (event, fields) => input.log?.('info', event, fields),
    ...(store === undefined ? {} : {
      record: ({ requestKey, goal, result }) => {
        const itemId = itemIdOf(goal) ?? `askbot:${requestKey}`
        const now = new Date().toISOString()
        if (result.status === 'failed') {
          store.fail({
            workId: `mw-${requestKey}`, runId: `askbot:${requestKey}`, trigger: 'manual',
            itemId, failureCode: result.failureCode, finishedAt: now
          })
          return
        }
        const digest = parseLabelled(result.digestText, ['事实', '结论', '谁最关心'])
        const review = parseLabelled(result.reviewText, ['影响', '印证', '失效'])
        store.publish({
          workId: `mw-${requestKey}`, runId: `askbot:${requestKey}`, trigger: 'manual',
          itemId, finishedAt: now,
          factText: digest['事实'] ?? '', factState: 'done', readsState: 'absent',
          ...(review['失效'] === undefined ? {} : { invalidates: review['失效'] }),
          ...(digest['结论'] === undefined ? {} : { conclusion: digest['结论'] }),
          ...(digest['谁最关心'] === undefined ? {} : { audienceTag: digest['谁最关心'] }),
          // 三段产出各自留档：青尾原文包 / 墨尾草稿 / 申猴定稿。
          paragraphsJson: JSON.stringify({
            fetch: result.fetchText, digest: result.digestText, review: result.reviewText
          }),
          paragraphsState: 'published', status: 'published',
          modelCalls: 3
        })
      }
    })
  }))
}

/** 交办文本里带 `itemId：xxx` 就取它；取不到返回 undefined（由调用方兜底，不猜）。 */
export function itemIdOf(goal: string): string | undefined {
  const match = /itemId\s*[：:=]\s*([^\s，,；;]+)/u.exec(goal)
  return match?.[1]?.trim()
}
