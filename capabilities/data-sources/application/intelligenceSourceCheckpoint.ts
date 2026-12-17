import type { AppendRawRecordInput } from '../schema/intelligenceRecord'

export type SourceCollectionCheckpoint = {
  appended: number
  parserVersion: string
  lastPublishedAt?: string
  cursor?: string
}

export function buildSourceCollectionCheckpoint(input: {
  rawInputs: AppendRawRecordInput[]
  /**
   * 这一轮**真的写进库**的那几条。`lastPublishedAt` 只从它们算：它的语义是「最后一次真的带来
   * 新条目」（2026-12-12 报警恢复的触发点）。不传时退回整批（旧调用点的行为）。
   */
  newInputs?: AppendRawRecordInput[]
  parserVersion: string
  appended: number
}): SourceCollectionCheckpoint {
  let lastPublishedAt: string | undefined
  let cursor: string | undefined

  for (const record of input.newInputs ?? input.rawInputs) {
    if (record.publishedAt) {
      if (!lastPublishedAt || record.publishedAt.localeCompare(lastPublishedAt) > 0) {
        lastPublishedAt = record.publishedAt
      }
    }
  }
  // 游标仍看整批（包含重复）：读者下次从那一条之后继续取。
  for (const record of input.rawInputs) {
    if (record.externalId) {
      cursor = record.externalId
    }
  }

  return {
    appended: input.appended,
    parserVersion: input.parserVersion,
    lastPublishedAt,
    cursor
  }
}

export function formatSourceCheckpointPreview(checkpoint: SourceCollectionCheckpoint): string {
  const parts = [`appended=${checkpoint.appended}`, `parser=${checkpoint.parserVersion}`]
  if (checkpoint.lastPublishedAt) parts.push(`lastPublishedAt=${checkpoint.lastPublishedAt}`)
  if (checkpoint.cursor) parts.push(`cursor=${checkpoint.cursor}`)
  return parts.join('; ')
}
