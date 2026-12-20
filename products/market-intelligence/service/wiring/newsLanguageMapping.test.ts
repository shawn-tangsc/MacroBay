import { describe, expect, it } from 'vitest'

import { supportedLanguages } from '@platform/settings/schema/appSettings'
import { NEWS_LANGUAGES } from '@capabilities/intelligence'

import { toNewsLanguage } from '@capabilities/intelligence'

describe('news language mapping', () => {
  it('maps every platform language exhaustively and keeps the capability union in step', () => {
    expect([...NEWS_LANGUAGES]).toEqual([...supportedLanguages])
    for (const language of supportedLanguages) expect(toNewsLanguage(language)).toBe(language)
  })
})
