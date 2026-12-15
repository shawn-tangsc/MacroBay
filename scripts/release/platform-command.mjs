/**
 * 外调命令的平台计划（纯函数，不执行任何东西）。
 *
 * Windows 上的几个坑都属于「命令存在，但入口不是 .exe」或「POSIX 工具不存在」：
 * - `npm` / `pnpm` / `npx` 在 Windows 只有 `.cmd` / `.ps1`。`execFileSync` 不走 PATHEXT，直接调会
 *   `ENOENT`（0.5.0 的 `spawn pnpm ENOENT` 就是这一类），必须经一层 shell 才解析到 `.cmd`；
 * - `curl` 与 `tar` 在 Windows 10 1803+ 的 `System32` 里是 `.exe`（tar 是 bsdtar），不经过 shell
 *   反而更稳：参数里的路径不会被 cmd 再解析一次；
 * - `chmod` 在 Windows 上对权限位没有意义，跳过；没有 `du`，所以体积改用 Node 自己走目录算。
 */
export function needsShellForCommand(command, platform = process.platform) {
  if (platform !== 'win32') return false
  return command === 'npm' || command === 'pnpm' || command === 'npx'
}

/** 给 `execFileSync` / `spawn` 用的计划：保持参数原样，只在 Windows 上为 npm 系命令打开 shell。 */
export function commandPlan(command, args, platform = process.platform) {
  return { command, args: [...args], shell: needsShellForCommand(command, platform) }
}

/** POSIX 上才设可执行位；Windows 跳过 chmod（它不理解 0o755）。 */
export function executableMode(platform = process.platform) {
  return platform === 'win32' ? null : 0o755
}
