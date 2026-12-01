/**
 * The one place a venue page address is built.
 *
 * Two callers need it — the policy path's venue row, and a card's market-implied expectation — and
 * two copies of this concatenation are two truths: change the path in one and the other becomes a
 * dead link nobody notices until a reader clicks it (Chief 2026-11-27).
 *
 * Call this only with a slug the source itself confirmed: the collection step queries `?slug=` and
 * compares the returned event's slug for exact equality, so the identifier is verified rather than
 * derived from a title. A caller holding a template-computed slug that failed that comparison must
 * not call this at all — an address invented from a name is a link to a page we never saw.
 */
const eventBase = 'https://polymarket.com/event/'

export function polymarketEventUrl(slug: string): string {
  return `${eventBase}${slug}`
}