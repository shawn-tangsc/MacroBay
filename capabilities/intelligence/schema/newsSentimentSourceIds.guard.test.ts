import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function sourceFilesUnder(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...sourceFilesUnder(path))
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) files.push(path)
  }
  return files
}

describe('NEWS_SENTIMENT_SOURCE_IDS has one source of truth', () => {
  it('is declared only in schema/newsSentiment.ts (no second list in settings/UI or runtime)', () => {
    const files = sourceFilesUnder('capabilities/intelligence')
    const definitions = files.filter((file) =>
      /export\s+const\s+NEWS_SENTIMENT_SOURCE_IDS\s*=/.test(readFileSync(file, 'utf8'))
    )
    expect(definitions).toEqual(['capabilities/intelligence/schema/newsSentiment.ts'])
  })

  it('intelligenceSelfRuntime binds judgement.newsSentimentSourceIds directly from schema, not the UI model', () => {
    const runtime = readFileSync('capabilities/intelligence/application/intelligenceSelfRuntime.ts', 'utf8')
    expect(runtime).toMatch(/import\s*\{\s*NEWS_SENTIMENT_SOURCE_IDS\s*\}\s*from\s*'\.\.\/schema\/newsSentiment'/)
    expect(runtime).not.toMatch(/NEWS_SENTIMENT_SOURCE_IDS[^\n]*from\s*'\.\.\/settings\/newsSourcesModel'/)
    expect(runtime).toMatch(/newsSentimentSourceIds:\s*NEWS_SENTIMENT_SOURCE_IDS/)
  })

  it('the UI settings model neither declares nor re-exports a second source list', () => {
    const model = readFileSync('capabilities/intelligence/settings/newsSourcesModel.ts', 'utf8')
    expect(model).not.toMatch(/export\s*\{\s*NEWS_SENTIMENT_SOURCE_IDS\s*\}/)
    expect(model).not.toMatch(/export\s+const\s+NEWS_SENTIMENT_SOURCE_IDS\s*=/)
  })
})
