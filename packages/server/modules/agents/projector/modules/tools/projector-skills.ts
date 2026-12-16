/** The shared skill catalog lives in its own module: external agents read it too. */
export {
  expandSlash,
  findSkill,
  listSkills,
  parseFrontmatter,
  sharedSkillsText,
  sharedSkillsTextFor,
  skillFolders,
  skillsForRole,
  skillsSection,
  type Skill,
  type SkillSource,
} from "../../../../agent-skills/index.ts";
