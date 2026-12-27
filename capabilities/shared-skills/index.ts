/**
 * 跨能力共享技能清单（**纯数据，不 import 任何代码**）。
 *
 * 技能本体是各自目录里的 `SKILL.md` 文本与资产；这里只给构建期解析与守卫一份唯一登记。
 * 新增共享技能：在本目录建 `<id>/SKILL.md` + `README.md`，并把它登记到这里。
 */
export const sharedSkills = [
  {
    id: 'plain-speech-skill-v1',
    dir: 'plain-speech',
    title: '说人话',
    description: '所有角色共用的说话规则：八条基本要求、AI 味式1–式9、观点评论要避免的雷。'
  }
] as const

export const sharedSkillDirs = sharedSkills.map((skill) => skill.dir)
