#!/usr/bin/env node
/**
 * Generates the agent-facing tool reference from the capability catalog.
 *
 * The catalog is the single source of truth; this file only renders it. Run it after changing the
 * catalog (the build and test scripts do it automatically) instead of editing reference.md.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { intelligenceAgentCapabilities } from '../products/market-intelligence/service/intelligence/agent-capabilities/capabilityCatalog'
import { renderReference } from './agentCapabilityReference'

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = resolve(
  workspaceRoot,
  'products/market-intelligence/agents/skills/intelligence-ops/reference.md'
)

async function main(): Promise<void> {
  const next = renderReference(intelligenceAgentCapabilities)
  let current = ''
  try {
    current = await readFile(outputPath, 'utf8')
  } catch {
    // A missing reference file is the normal first run.
  }

  if (current === next) {
    console.log(`agent capability reference is up to date (${intelligenceAgentCapabilities.length} tools)`)
    return
  }

  await writeFile(outputPath, next, 'utf8')
  console.log(`agent capability reference written (${intelligenceAgentCapabilities.length} tools)`)
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
