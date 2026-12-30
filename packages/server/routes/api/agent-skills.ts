import { listSkills, skillFolders } from "../../modules/agents/projector/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";

/** Skills and prompt commands of the Projector agent: the user's, plus the project's when `projectId` is given. */
export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/agent/skills",
    project: "optional-input",
    handler: async ({ project }) => {
      const skills = await listSkills(project?.path);
      return {
        skills: skills.map(({ name, description, hint, source, kind }) => ({
          name,
          description,
          hint,
          source,
          kind,
        })),
        folders: skillFolders(project?.path),
      };
    },
  }),
];
