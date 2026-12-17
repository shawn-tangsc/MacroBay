import type { ReactElement, ReactNode } from 'react'
import type { Root } from 'react-dom/client'

import { SourcesUiProvider } from '@capabilities/data-sources/ui'

import { useSourcesUiRuntime } from './sourcesUiRuntime'

/**
 * Product-side test harness: mounts capability UI components with the same injected
 * runtime the product mount builds (product copy, clients, market data, source rows).
 */
export function SourcesUiTestProvider({ children }: Readonly<{ children?: ReactNode }>): React.ReactElement {
  const runtime = useSourcesUiRuntime()
  return <SourcesUiProvider runtime={runtime}>{children}</SourcesUiProvider>
}

/** Test-only render shim: wraps whatever a test renders with the product runtime provider. */
export function renderWithSourcesUi(root: Root | null | undefined, element: ReactElement): void {
  if (root === null || root === undefined) return
  root.render(<SourcesUiTestProvider>{element}</SourcesUiTestProvider>)
}
