/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 把观潮自己的 MCP 服务端点**交给旁路里的 DSH 子进程**（`@deepseek-ai/dsh-mcp-client` 的一行声明）。
 *
 * 走的是它支持的配置通道，不是另造一套：
 *  - 声明形状取自它自己的 `templates/mcp/cordis.patch.yml`：`- insert: [ { id, name, config } ]`；
 *  - 写法是 profile 覆盖层（`<DSH_HOME>/profiles/web/cordis.patch.yml`），与我们写预置智能体同一条
 *    `applyPatches` 通道（`insert` 不带 id ⇒ 顶层追加）。实测：这一行 `--dump-config` 能组合出来，
 *    子进程启动后确实连上来并 `tools/list`（见提交说明里的连通证据）。
 *
 * 令牌怎么给（为什么写在文件里）：
 *  - **不进命令行参数**（进程列表看得见），**不进日志**（任何一行都不带它）；
 *  - 它这套客户端只支持在 `config.headers` 里直接写；`${credential:REF}` 需要它那边有凭据提供者，
 *    旁路这个 profile 里没有。所以写进我们自己的私有目录：目录 0700、文件 0600。
 *  - 每次启动都是**新端口 + 新令牌**，这一段每次都按当前端点重写；退出不删也无效（服务已停），
 *    留着是为了下次启动不必先建目录，且它读不到旧端点也没有意义。
 *
 * 覆盖它的界面/配置的地方照规矩注释：这是**在它的配置里插一行**，它升级后若改了这套客户端的
 * 配置字段或 patch 语法，失效表现是「chief 看不到观潮的工具」（页面照常可用，日志里有具名原因）。
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 块起止标记：块在就**替换**（端口与令牌每次都变），别的条目一字节不动。 */
export const MCP_CLIENT_BLOCK_BEGIN = '# ── 观潮平台能力（MCP；由观潮写入，每次启动更新端口与令牌）──'
export const MCP_CLIENT_BLOCK_END = '# ── 观潮平台能力结束 ──'

/** 它的工具名会变成 `mcp__<serverName>__<tool>`；这个名字同时出现在日志里，要能一眼认出来。 */
export const BYPASS_MCP_SERVER_NAME = 'macrobay'
/** patch 行的 id：只用于覆盖层里的定位，不与它自带的条目重名。 */
export const BYPASS_MCP_CLIENT_ID = 'mcp-macrobay-platform'

const yamlString = (value: string): string => JSON.stringify(value)

export function buildMcpClientBlock(input: { url: string; token: string }): string {
  return [
    MCP_CLIENT_BLOCK_BEGIN,
    '- insert:',
    `    - id: ${BYPASS_MCP_CLIENT_ID}`,
    `      name: '@deepseek-ai/dsh-mcp-client'`,
    '      config:',
    `        serverName: ${BYPASS_MCP_SERVER_NAME}`,
    '        transport: streamable-http',
    `        url: ${yamlString(input.url)}`,
    '        headers:',
    `          Authorization: ${yamlString(`Bearer ${input.token}`)}`,
    MCP_CLIENT_BLOCK_END,
    ''
  ].join('\n')
}

export type McpClientWriteResult = 'written' | 'unchanged' | `failed: ${string}`

/**
 * 把端点写进它的 profile 覆盖层。
 *
 * 幂等口径与预置智能体不同：预置是「块在就不写」，这里是「**端点变了就重写**」——端口与令牌
 * 每次启动都是新的，留着旧端点等于让它连一个已经关掉的服务。内容没变就一个字节不写。
 */
export function ensureMcpClientConfig(input: {
  dshHome: string
  url: string
  token: string
  profile?: string
}): McpClientWriteResult {
  if (input.token.trim().length === 0) return 'failed: token-missing'
  if (!/^https?:\/\/127\.0\.0\.1:\d+\//.test(input.url)) return 'failed: url-not-loopback'
  const profile = input.profile ?? 'web'
  const file = join(input.dshHome, 'profiles', profile, 'cordis.patch.yml')

  let existing = ''
  try {
    if (existsSync(file)) existing = readFileSync(file, 'utf8')
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }

  const block = buildMcpClientBlock({ url: input.url, token: input.token })
  const next = mergeBlock(existing, block)
  if (next === existing) return 'unchanged'

  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, next, { encoding: 'utf8', mode: 0o600 })
    // 文件里带着令牌：权限收紧到只有本用户可读（已存在的老文件 mode 不会自动改，这里显式设一次）。
    chmodSync(file, 0o600)
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }

  // 读回校验：令牌那一行真的在里面（读不到就当失败，绝不假装写成功）。
  try {
    const readBack = readFileSync(file, 'utf8')
    return readBack.includes(`Bearer ${input.token}`) ? 'written' : 'failed: read-back missing'
  } catch (error) {
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}

/** 替换标记块；没有块就追加在末尾。别的条目（含预置智能体的块）原样保留。 */
function mergeBlock(existing: string, block: string): string {
  const begin = existing.indexOf(MCP_CLIENT_BLOCK_BEGIN)
  const end = existing.indexOf(MCP_CLIENT_BLOCK_END)
  if (begin >= 0 && end > begin) {
    const before = existing.slice(0, begin).trimEnd()
    const after = existing.slice(end + MCP_CLIENT_BLOCK_END.length).replace(/^\s*\n/, '').trim()
    return [before, block.trimEnd(), after].filter((part) => part.length > 0).join('\n') + '\n'
  }
  const base = existing.trim().length === 0 || existing.trim() === '[]' ? '' : `${existing.trimEnd()}\n`
  return `${base}${block}`
}

/**
 * 子进程那一侧可能把我们给的 URL 打进自己的日志（含端口、可能含请求头）。
 * 任何要落进观潮日志的它的话，先过这一道：把令牌字符串抹掉。
 */
export function scrubToken(text: string, token: string): string {
  if (token.length === 0) return text
  return text.split(token).join('[redacted]')
}
