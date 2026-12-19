# briefing（卯兔 · 日报社）

每日简报（日报）能力的归宿：日报的版次内容、AI 开关与设置、六行读数与结论的组织、生成与发布链路，
以及卯兔（`zodiac-rabbit`）的角色声明与技能。

## 管什么 / 不管什么

- **管**：日报域本体与它的契约/形状——日报 AI 设置（编辑开关、联网搜索授权、默认值与补丁归一化）、
  生成策略与期次契约、版次生成、六行读数与结论、日报设置屏（期次增删改 / 生成设置 / AI 设置）、
  日报相关编排与输出形状（随整包搬迁逐批进入）。
- **不管**：源站目录、凭据、限额、源健康（`capabilities/data-sources`）；模型运行时、定时调度与通知
  基础设施（`platform`）；产品页面挂载、看板布局、产品文案表、IPC/装配与角色名册（C3 前仍在产品）；
  其它能力包的域。

## 入口与现状

- 运行时公开入口：`index.ts`。转出 `schema/dailyBriefingAiSettings.ts` 的类型与四个纯函数，
  日报域契约（`contracts/dailyBriefingLocale.ts`、`contracts/dailyBriefingPolicy.ts`、
  `contracts/dailyBriefingPeriod.ts`，产品 `contracts/dailyBriefing*` 只做转发壳），以及能力包声明
  （`capability.manifest.ts` 与 `agents/roles.ts`）。
- 渲染层公开入口：`ui/index.ts`（`@capabilities/briefing/ui`）。转出日报设置屏
  `DailyBriefingSettingsPanel`（**S8**）与配套 `useBriefingSettingsFacts`，不导出 `.tsx`/CSS 到运行时入口。
- **已搬（S8 / 2026-12-19）**：
  - `capability.manifest.ts`（`agents`：卯兔 lead；`settings: [{ id: 'daily-briefing', title, component: './settings/DailyBriefingSettingsPanel.tsx' }]`，无 `sources`）；
  - `agents/roles.ts`（卯兔身份行，双轨期与产品 `agentRoles.ts` 一致，漂移由产品 `briefingPackageManifest.test.ts` 钉住）；
  - `skills/daily-briefing/SKILL.md`（产品 `agentSkills` 已改指本包模块路径）；
  - `contracts/` 三件（语言闭集、生成策略/预算、期次契约）与 `schema/dailyBriefingAiSettings.ts`；
  - `i18n/briefingSettingsText.ts`（日报设置面自己的两语文案与解析器）；
  - `settings/`：`DailyBriefingSettingsPanel`、`BriefingPeriodDialog`、`BriefingPeriodList`、
    `useDailyBriefingAiSettings`、`useBriefingSettingsFacts`、`briefingSettingsScreen.css`、
    `dailyBriefingSettingsClient.ts`（设置与期次读写，走平台 `invokeRegisteredMethod`，不写产品 id）、
    就近用例；
  - 旧产品抽屉「日报」屏原地改挂 `@capabilities/briefing/ui`，入口不切、旧屏可见面零变化（S10 才切）。
- **尚未搬（W5 余下整包批次）**：日报页面（多期）、生成/发布链路、六行读数与结论、其余 `schema/`、
  `contracts/dailyBriefing*` 文档形状、产品侧 `dailyBriefingClient` 其余读口；
  `productText` 里日报设置的同句副本按 S9 由文案表 owner 清理（共享表，本批不改）。

维护者：殿开发。
