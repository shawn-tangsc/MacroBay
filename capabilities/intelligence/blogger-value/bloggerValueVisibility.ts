import type { RawRecordStore } from '@capabilities/data-sources'

import {
  bloggerPostKeyOf,
  bloggerStatusIdOf,
  type BloggerValueVerdict
} from '../contracts/bloggerValueVerdict'
import type { MonkeyPostValueStore } from '../store/monkeyPostValueStore'
import { bloggerRawPostOf } from '../x-bloggers/bloggerRawPost'

/**
 * 读口先判后见（r55 §十二 / 技术设计 §3.3）：所有可见/下游读者共用这一份价值可见性判据。
 *
 * - `isPostKeep(statusId)`：价值判定 `keep` **且** 当前正文的 contentSig 与判定一致（未判/失败/
 *   内容变化都不算）；读价值库或原始记录失败会抛错（调用方按 unavailable / 不放行处理）；
 * - `verdictOf(statusId)`：只读闭集判定（不校验当前正文）；
 * - `stateOf(ref)`：给巳蛇候选撤下的状态读口（`x-post:<id>` 或 statusId；未判/未知 → `unjudged`）。
 */
export type BloggerValueVisibility = Readonly<{
  isPostKeep: (statusId: string) => boolean
  verdictOf: (statusId: string) => BloggerValueVerdict | undefined
  stateOf: (ref: string) => 'keep' | 'drop' | 'unjudged'
}>

export function createBloggerValueVisibility(input: Readonly<{
  valueStore: MonkeyPostValueStore | undefined
  rawRecordStore: Pick<RawRecordStore, 'listBySourceId' | 'readPayloadBody'>
}>): BloggerValueVisibility {
  const requireStore = (): MonkeyPostValueStore => {
    if (input.valueStore === undefined) throw new Error('blogger-value-store-unavailable')
    return input.valueStore
  }
  let currentSigs: Map<string, string> | undefined
  const sigsOf = (): Map<string, string> => {
    if (currentSigs !== undefined) return currentSigs
    const map = new Map<string, string>()
    for (const record of input.rawRecordStore.listBySourceId('x-bloggers')) {
      const post = bloggerRawPostOf(record, (entry) => input.rawRecordStore.readPayloadBody(entry))
      if (post === undefined || post.textState !== 'available') continue
      map.set(post.id, post.contentSig)
    }
    currentSigs = map
    return map
  }
  const isPostKeep = (statusId: string): boolean => {
    const normalized = bloggerStatusIdOf(statusId) ?? statusId.trim()
    const record = requireStore().getVerdict(bloggerPostKeyOf(normalized))
    if (record?.verdict !== 'keep') return false
    const sig = sigsOf().get(normalized)
    return sig !== undefined && sig === record.contentSig
  }
  const verdictOf = (statusId: string): BloggerValueVerdict | undefined => {
    const normalized = bloggerStatusIdOf(statusId) ?? statusId.trim()
    return requireStore().getVerdict(bloggerPostKeyOf(normalized))?.verdict
  }
  const stateOf = (ref: string): 'keep' | 'drop' | 'unjudged' => {
    const record = requireStore().getVerdict(bloggerPostKeyOf(ref))
    return record === undefined ? 'unjudged' : record.verdict
  }
  return { isPostKeep, verdictOf, stateOf }
}
