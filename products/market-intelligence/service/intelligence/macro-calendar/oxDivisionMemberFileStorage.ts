import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { isOxDivisionMember, type OxDivisionMember } from '@capabilities/event-watch/browser'

/**
 * **小弟实体的落盘**（Chief 2026-12-10 接线）：丑牛那套存储接口只要求
 * `readAll / writeAll`，这里给一个 JSON 文件实现——与日历线其它小存储同款：
 * 读不到就当空（第一次装机），写用「临时文件 + rename」原子替换。
 *
 * 读失败**不当空写回去**：文件存在但读不出来时抛给存储层，让它按「读不到」处理，
 * 不要把一整队小弟覆盖成空表——那是「没有」把「读不到」吃掉的老毛病。
 */
export type OxDivisionMemberFileStorage = Readonly<{
  readAll: () => Promise<readonly OxDivisionMember[]>
  writeAll: (members: readonly OxDivisionMember[]) => Promise<void>
}>

export function createOxDivisionMemberFileStorage(filePath: string): OxDivisionMemberFileStorage {
  return {
    async readAll() {
      let raw: string
      try { raw = readFileSync(filePath, 'utf8') } catch (error) {
        // 文件不存在＝第一次用，空表；其它读失败抛出去，别把它当「没有小弟」。
        if ((error as { code?: string }).code === 'ENOENT') return Object.freeze([])
        throw error
      }
      if (raw.trim() === '') return Object.freeze([])
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) throw new Error('ox-division-members-not-an-array')
      return Object.freeze(parsed.filter(isOxDivisionMember))
    },
    async writeAll(members) {
      mkdirSync(dirname(filePath), { recursive: true })
      const temporary = `${filePath}.tmp`
      writeFileSync(temporary, JSON.stringify(members, null, 2), 'utf8')
      renameSync(temporary, filePath)
    }
  }
}
