/**
 * Owner: scripts/release。electron-builder 的 `afterPack` 钩子：**打包后、生成 dmg 之前**，
 * 对整个 `MacroBay.app` 做一次 ad-hoc 签名并当场验证。
 *
 * 为什么需要它（2026-12-16 用户实测）：`mac.identity: null` 让 electron-builder 完全跳过签名，
 * 包里只剩 Electron 自带的 linker-signed ad-hoc 签名、没有资源封印——
 * `codesign --verify --deep --strict` 报 `code has no resources but signature indicates they must be present`。
 * 浏览器下载带上 quarantine 之后，Gatekeeper 把这当成「包损坏」，双击直接提示
 * 「MacroBay 已损坏，无法打开。你应该推出磁盘映像」，连「右键→打开」都不给。
 *
 * 签名之后：包是完整的 ad-hoc 签名，quarantine 下提示变成「无法验证开发者」，
 * 右键→打开可以装上。**彻底消除这句提示需要 Apple Developer 证书 + 公证**（付费且要上传公证），
 * 这条钩子只解决「免费可落地」的一半。
 *
 * 为什么是 `.cjs`：electron-builder 用 `require()` 加载钩子文件，ESM 的 `.mjs` 在上面跑不起来。
 */
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

/** 只对 macOS 签名：Windows/Linux 上跑 codesign 只会失败。 */
function isDarwinPack(context) {
  return context.electronPlatformName === 'darwin'
}

/**
 * 真的需要 ad-hoc 签名吗：macOS **且** 没有配真实证书。
 * 配了 Developer ID（`mac.identity` 是字符串）时这一步必须跳过——否则会把真签名覆盖成 `-`，
 * 下载下来反而变成「签了但不可信」。
 */
function shouldAdHocSign(context) {
  if (!isDarwinPack(context)) return false
  const identity = context.packager?.platformSpecificBuildOptions?.identity
  return identity === null || identity === undefined
}

/** app bundle 路径按 productName 算（`productName` 在计划里改了也不用改这里）。 */
function appBundlePathFor(context) {
  return join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
}

/**
 * 两条命令，顺序不能反：先签、再验。
 * `--timestamp=none`：ad-hoc 签名没有证书，带时间戳会直接报错。
 * `--deep`：把 Frameworks/Helpers 里嵌套的 Mach-O 一起签，否则外层封印不完整（就是这次的病）。
 */
function adHocSignCommands(appPath) {
  return [
    { command: 'codesign', args: ['--force', '--deep', '--sign', '-', '--timestamp=none', appPath] },
    { command: 'codesign', args: ['--verify', '--deep', '--strict', '--verbose=2', appPath] }
  ]
}

module.exports = async function afterPack(context) {
  if (!shouldAdHocSign(context)) {
    console.log('after-pack-adhoc-sign: skipped (not macOS, or a real identity is configured)')
    return
  }
  const appPath = appBundlePathFor(context)
  for (const { command, args } of adHocSignCommands(appPath)) {
    execFileSync(command, args, { stdio: 'inherit' })
  }
  console.log(`after-pack-adhoc-sign: ad-hoc signed and verified ${appPath}`)
}

module.exports.isDarwinPack = isDarwinPack
module.exports.shouldAdHocSign = shouldAdHocSign
module.exports.appBundlePathFor = appBundlePathFor
module.exports.adHocSignCommands = adHocSignCommands
