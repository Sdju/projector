import { deviceBase } from "../common/utilities/device-url.ts";
import { createRouter, createWebHistory } from "vue-router";
import GithubProjectPage from "../pages/gh/projects/[...githubPath].vue";
import GitlabProjectPage from "../pages/gl/projects/[...gitlabPath].vue";
import ProjectPage from "../pages/projects/[...projectPath].vue";
import SettingsPage from "../pages/settings.vue";
import LauncherPage from "../pages/index.vue";
import BrowserPage from "../pages/browser.vue";

export const router = createRouter({
  history: createWebHistory(deviceBase() || "/"),
  routes: [
    { path: "/", name: "launcher", component: LauncherPage },
    { path: "/projects", redirect: "/" },
    { path: "/projects/:projectPath(.*)+", name: "project", component: ProjectPage },
    { path: "/gh/projects/:githubPath(.*)+", name: "github-project", component: GithubProjectPage },
    { path: "/gl/projects/:gitlabPath(.*)+", name: "gitlab-project", component: GitlabProjectPage },
    { path: "/settings", name: "settings", component: SettingsPage },
    { path: "/browser", name: "browser", component: BrowserPage },
  ],
});
