import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  BUNDLED_DSH_ENTRY_RELATIVE,
  BYPASS_RESOURCES_DIR,
  bundledNodeRelative,
  resolveBypassEmbedConfig
} from '../../platform/desktop/main/bypassEmbed/bypassEmbedConfig.ts'

import { BYPASS_STAGE_DIR, DSH_STAGE_SUBDIR, NODE_STAGE_SUBDIR, dshEntryRelative, stagedNodeBinaryRelative } from './bypass-dsh-layout.mjs'

/**
 * 内嵌 DSH 真的进了安装包——0.5.0 的缺口就长在这里，而且长得最隐蔽：
 * `scripts/release/stage-bypass-dsh.mjs` 写了、设计稿也写了「打包后从包里的 dsh 起」，
 * 但 **electron-builder.yml 没搬它、dist 脚本与 release.yml 也没调它**。
 * 文件存在、代码正确、安装包里没有——用户装完点日报，拿到的是 `launch-missing`。
 *
 * 所以这里钉的不是「代码里出现过某个字符串」，而是三处必须指向**同一个位置**：
 *   1. 运行时算出来的路径（`resolveBypassEmbedConfig` 在 isPackaged 下的 command/args）；
 *   2. `electron-builder.yml` 把它从 staging 根搬到哪个 `to:`；
 *   3. staging 脚本把文件放在 staging 根的哪个子目录。
 * 任何一处被改到别处，用户装完就起不来。
 */

const REPO = process.cwd()
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')
const PKG = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
const RELEASE = readFileSync(join(REPO, '.github/workflows/release.yml'), 'utf8')

/** 把路径统一成 `/` 分隔，才能把「运行时算出来的」和「yml 里写的」放在一起比。 */
function slash(path) {
  return path.split(sep).join('/')
}

/** `extraResources` 的 from → to 条目（只认两条、中间不夹注释的写法，跟现有文件一致）。 */
function extraResources() {
  const entries = new Map()
  for (const match of YML.matchAll(/^\s{2}- from: (.+?)\s*$\n\s{4}to: (.+?)\s*$/gmu)) {
    entries.set(match[1].trim(), match[2].trim())
  }
  return entries
}

/** 一个 job 的正文：从 `  <name>:` 到下一个 job 之前。 */
function jobBlock(name) {
  const starts = [...RELEASE.matchAll(/^ {2}([a-z0-9-]+):\s*$/gmu)].map((match) => ({
    name: match[1],
    index: match.index ?? 0
  }))
  const position = starts.findIndex((entry) => entry.name === name)
  if (position < 0) throw new Error(`release.yml 里没有 job ${name}`)
  const from = starts[position].index
  const to = position + 1 < starts.length ? starts[position + 1].index : RELEASE.length
  return RELEASE.slice(from, to)
}

/** 打包后 `<resources>` 下的相对路径——**由运行时代码算出来**，不是这里另写一份。 */
function packagedRelative(platform) {
  const config = resolveBypassEmbedConfig({
    userDataDir: '/tmp/bypass-packaging-check',
    isPackaged: true,
    resourcesPath: '/RES',
    platform,
    env: {}
  })
  return {
    node: slash(relative('/RES', config.launch.command)),
    dsh: slash(relative('/RES', config.launch.argsPrefix[0]))
  }
}

describe('打包把 dsh 与随包 node 带到运行时找的位置', () => {
  it('运行时在打包形态下要的两个路径，就是 staging 脚本放的那两个（多一层 bypass-dsh）', () => {
    expect(packagedRelative('darwin')).toEqual({
      node: slash(join(BYPASS_RESOURCES_DIR, 'node', 'bin', 'node')),
      dsh: slash(join(BYPASS_RESOURCES_DIR, 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
    })
    // staging 脚本那侧只多 staging 根这一层；`dsh`/`node` 两个子目录名一致。
    expect(packagedRelative('darwin').dsh.endsWith(dshEntryRelative())).toBe(true)
    expect(packagedRelative('darwin').node.endsWith(stagedNodeBinaryRelative('darwin'))).toBe(true)
    // Windows 的可执行文件带 .exe：两处都带，否则装完是 launch-missing。
    expect(packagedRelative('win32').node).toBe(slash(bundledNodeRelative('win32')))
    expect(packagedRelative('win32').node.endsWith('node/bin/node.exe')).toBe(true)
    expect(packagedRelative('win32').dsh).toBe(slash(BUNDLED_DSH_ENTRY_RELATIVE))
  })

  it('electron-builder.yml 一条 extraResources 把整个 staging 目录搬到 <resources>/bypass-dsh', () => {
    const entries = extraResources()
    const to = entries.get(BYPASS_STAGE_DIR)
    expect(to, `electron-builder.yml 没有把 ${BYPASS_STAGE_DIR} 打进包`).toBeDefined()
    // `to:` 必须正好是运行时那个路径的第一段（多一层目录就找不到）。
    expect(slash(BYPASS_RESOURCES_DIR)).toBe(to)
    expect(packagedRelative('darwin').node.split('/')[0]).toBe(to)
    expect(packagedRelative('darwin').dsh.split('/')[0]).toBe(to)
  })

  it('来源根必须是 staging 根，不能逐个 `dsh/`、`node/` 搬——那会把 node_modules 整棵丢掉', () => {
    // app-builder-lib/out/util/filter.js 的 `relative === "node_modules"` 会把来源根正下方的
    // node_modules 过滤掉；0.5.0 的 ds-bot 就红在这里（包里只剩 package.json）。
    // 所以：再来一条 `from: build/bypass-dsh/dsh` 就等于「dsh 没有 node_modules」。
    const entries = extraResources()
    for (const subdir of [DSH_STAGE_SUBDIR, NODE_STAGE_SUBDIR]) {
      expect(
        entries.has(`${BYPASS_STAGE_DIR}/${subdir}`),
        `不要单独搬 ${BYPASS_STAGE_DIR}/${subdir}：来源根正下方的 node_modules 会被 electron-builder 过滤掉`
      ).toBe(false)
    }
  })

  it('dist 打包脚本都先 stage dsh 再调 electron-builder', () => {
    const distScripts = Object.entries(PKG.scripts).filter(([name]) => name.startsWith('dist:'))
    expect(distScripts.length).toBeGreaterThanOrEqual(6)
    expect(PKG.scripts['stage:bypass-dsh'], 'package.json 缺 stage:bypass-dsh').toContain('stage-bypass-dsh.mjs')
    for (const [name, script] of distScripts) {
      expect(script, `${name} 没有 stage dsh`).toContain('pnpm stage:bypass-dsh')
      expect(script.indexOf('pnpm stage:bypass-dsh'), `${name} 在 electron-builder 之后才 stage`).toBeLessThan(
        script.indexOf('electron-builder')
      )
    }
  })

  it('每个 dist 脚本 stage 的 node 与产物同架构（arm64 包里不许塞 x64 的 node）', () => {
    // 交叉构建（arm64 Mac 上打 x64 包）最容易错在这：流程全绿，装到用户机器上 node 起不来。
    const expectations = [
      ['dist:mac', 'pnpm stage:bypass-dsh:darwin-arm64'],
      ['dist:mac:dir', 'pnpm stage:bypass-dsh:darwin-arm64'],
      ['dist:mac:x64', 'pnpm stage:bypass-dsh:darwin-x64'],
      ['dist:mac:dir:x64', 'pnpm stage:bypass-dsh:darwin-x64'],
      ['dist:win', 'pnpm stage:bypass-dsh:win32-x64'],
      ['dist:win:dir', 'pnpm stage:bypass-dsh:win32-x64']
    ]
    for (const [name, expected] of expectations) {
      expect(PKG.scripts[name], `${name} 不存在`).toBeDefined()
      expect(PKG.scripts[name], `${name} 没有装上与产物同架构的 node`).toContain(expected)
    }
  })

  it('release.yml 三个打包作业都 stage dsh，并在打包后点名断言它在包里', () => {
    const expectations = [
      ['macos', 'bypass-dsh/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js', 'bypass-dsh/node/bin/node'],
      ['macos-x64', 'bypass-dsh/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js', 'bypass-dsh/node/bin/node'],
      ['windows', 'bypass-dsh/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js', 'bypass-dsh/node/bin/node.exe']
    ]
    for (const [job, dshPath, nodePath] of expectations) {
      const block = jobBlock(job)
      expect(block, `${job} 没有调用 pnpm stage:bypass-dsh`).toContain('pnpm stage:bypass-dsh')
      // 比的是「Package …」那一步，不是字符串 electron-builder：上面注释里也出现过它。
      expect(block.indexOf('pnpm stage:bypass-dsh'), `${job} 在打包之后才 stage`).toBeLessThan(
        block.indexOf('name: Package ')
      )
      expect(block, `${job} 打包后没有断言 ${dshPath} 在包里`).toContain(dshPath)
      expect(block, `${job} 打包后没有断言 ${nodePath} 在包里`).toContain(nodePath)
    }
  })
})

describe('随包 dsh 装的是哪一版', () => {
  it('打包脚本不传 --version、也不出现 latest（版本只由钉死的常量决定）', () => {
    const scripts = Object.entries(PKG.scripts).filter(
      ([name]) => name.startsWith('stage:bypass-dsh') || name.startsWith('dist:')
    )
    expect(scripts.length).toBeGreaterThanOrEqual(9)
    for (const [name, script] of scripts) {
      expect(script, `${name} 里出现 latest：发版产物会随上游漂`).not.toMatch(/latest/u)
      expect(script, `${name} 自己传 --version：版本就不再由钉死的常量决定`).not.toContain('--version')
    }
    expect(RELEASE).not.toContain('@deepseek-ai/dsh@latest')
    expect(RELEASE).not.toMatch(/stage-bypass-dsh[^\n]*--version/u)
  })
})
