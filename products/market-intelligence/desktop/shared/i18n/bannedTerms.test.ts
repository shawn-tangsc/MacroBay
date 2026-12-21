import { describe, expect, it } from 'vitest'

import { productText } from './productText'

/**
 * The reader-facing copy must not use our internal vocabulary.
 *
 * `MI-2-R14` said "no basis, source or fallback wording on the card" and the same coinage came back
 * twice, because a rule in a document is not a rule anything can check. A rule written as "scan
 * these four surfaces" is the same mistake one level down: the next new surface is not on the list.
 * So the scan covers every string and only named exceptions are skipped, each with its reason.
 */

describe('banned reader-facing terms', () => {
  it('reports every occurrence outside the shrinking baseline, by key', () => {
    const findings = findBannedReaderTerms(productText as unknown as Readonly<Record<string, unknown>>)
    const unexpected = findings.filter((finding) => KNOWN_OFFENDERS[finding.key] === undefined)
    // Keys, not a count: "one sentence is banned" sends someone reading a 3,700-line file.
    expect(unexpected.map((finding) => `${finding.key} :: ${finding.term}`)).toEqual([])
  })

  it('keeps the baseline honest: an entry that no longer offends must be deleted', () => {
    const found = new Set(findBannedReaderTerms(productText as unknown as Readonly<Record<string, unknown>>).map((finding) => finding.key))
    // Cleaning a sentence without deleting its line would make the list look like work still owed.
    expect(Object.keys(KNOWN_OFFENDERS).filter((key) => !found.has(key))).toEqual([])
  })

  it('catches a banned word in any visible sentence, so a new surface cannot slip past', () => {
    // The reverse check: inject one into copy that no scope list would have included.
    const injected = { 'zh-CN': { anywhere: { newlyAdded: '这里有一个快照。' } } }
    const findings = findBannedReaderTerms(injected)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ key: 'zh-CN.anywhere.newlyAdded', term: '快照' })
  })

  it('skips only the paths it names, and each one says why', () => {
    const injected = {
      'zh-CN': {
        settings: { intelligenceSources: { syncRun: { tasks: { t: '任务快照' } } } },
        elsewhere: { t: '任务快照' }
      }
    }
    const findings = findBannedReaderTerms(injected)
    // The run-record field is exempt; the same sentence outside it is still reported.
    expect(findings.map((finding) => finding.key)).toEqual(['zh-CN.elsewhere.t'])
  })

  it('has a word list with no duplicates and no empty entry', () => {
    expect(new Set(BANNED_READER_TERMS).size).toBe(BANNED_READER_TERMS.length)
    expect(BANNED_READER_TERMS.every((term) => term.trim() !== '')).toBe(true)
  })
})

/**
 * Reader-facing words this product does not use, and where the rule does not apply.
 *
 * One list, read by the guard that scans the copy table. It lives here rather than inside a test so
 * the split of `productText` into per-domain files cannot produce a second copy of it — the rule
 * "do not say X" is only as good as the one place that knows what X is.
 *
 * The scan is **everything by default**: a reader can see any string in this table, and a list of
 * "allowed surfaces" is always one screen behind (it already was, twice). Exceptions are named
 * individually, each with the reason it is not reader-facing.
 */
const BANNED_READER_TERMS: readonly string[] = [
  '回退值',
  '快照',
  '新鲜度',
  '兜底',
  '判读',
  '口径待定',
  '降级',
  // English equivalents of the same coinages.
  'Fallback',
  'snapshot reading',
  'freshness floor',
  'degraded'
]

const INTERNAL_ONLY_SCOPES: readonly Readonly<{ path: readonly string[]; reason: string }>[] = [
  {
    // Run history prints the task's own identifier so an operator can match it against the log.
    path: ['settings', 'intelligenceSources', 'syncRun', 'tasks'],
    reason: 'Run records name the task by its technical identifier, which is what an operator greps for'
  }
]

const KNOWN_OFFENDERS: Readonly<Record<string, string>> = {}

type BannedTermFinding = Readonly<{ key: string; term: string; sentence: string }>

function isInternalOnly(path: readonly string[]): boolean {
  return INTERNAL_ONLY_SCOPES.some((scope) => scope.path.every((part, index) => path[index] === part))
}

function walk(value: unknown, path: string[], into: (path: string[], sentence: string) => void): void {
  if (typeof value === 'string') {
    into(path, value)
    return
  }
  if (value === null || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) walk(child, [...path, key], into)
}

function findBannedReaderTerms(byLanguage: Readonly<Record<string, unknown>>): readonly BannedTermFinding[] {
  const findings: BannedTermFinding[] = []
  for (const [language, table] of Object.entries(byLanguage)) {
    walk(table, [language], (path, sentence) => {
      if (isInternalOnly(path.slice(1))) return
      for (const term of BANNED_READER_TERMS) {
        if (sentence.includes(term)) findings.push({ key: path.join('.'), term, sentence })
      }
    })
  }
  return findings
}

