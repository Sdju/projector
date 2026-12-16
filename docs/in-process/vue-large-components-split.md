# План разбиения `7ce808e0` на последовательные коммиты

Большой коммит `7ce808e0` (`refactor: разложить крупные Vue-компоненты и проверять целый SFC`) в ветке
`refactor/large-vue-components` поверх `9e601e10` (`feat(lint): запретить вынос CSS из Vue SFC`).
План — разложить его на логические коммиты, каждый из которых проходит архитектурную проверку.

## Последовательность

1. **`refactor(agent): вынести состояние чата, сессий и заданий в композаблы`**
   - `agent/ui/AgentChat.vue`, `AgentSessions.vue`
   - `agent/model/chat-core.ts`, `chat-view.ts`, `chat-view-handles.ts`, `sessions-state.ts`
   - `agent/modules/jobs/ui/AgentInbox.vue`, `jobs/model/inbox-state.ts`
   - `agent-turns/ui/AgentTurn.vue`, `model/turn-state.ts`
   - `agent-bots/ui/AgentBotRoutines.vue`, `model/routines-state.ts`

2. **`refactor(agent-roles): вынести карточку и настройки ролей в композаблы`**
   - `AgentChatRoleCard.vue`, `model/role-card.ts`, `model/role-draft.ts`
   - `AgentRoleSettings.vue`, `model/settings-state.ts`

3. **`refactor(agent-presets): вынести пресеты и конструктор формы`**
   - `AgentPresetCard.vue`, `AgentPresetChipPreview.vue`, `model/preset-card-state.ts`
   - `PresetFormBuilder.vue`, `lib/form-builder.ts`

4. **`refactor(agent-context): вынести роутеры, траекторию и overview`**
   - `AgentRouterSettings.vue` → `agent-routers/model/editor.ts`
   - `AgentTrajectoryPanel.vue` → `agent-trajectory/model/panel-state.ts`
   - `TrajectoryOverview.vue` → `overview-core.ts`, `overview-derived.ts`, `overview-types.ts`, `overview.ts`

5. **`refactor(workspace): разложить ProjectWorkspace и панели на ядро и связку`**
   - `ProjectWorkspace.vue` → `project-workspace.ts`, `workspace-core.ts`, `workspace-wiring.ts`
   - `HubPanel.vue` / `hub-panel-state.ts`, `RolesPanel.vue` / `roles-panel-state.ts`
   - `SidebarTabs.vue` / `sidebar-tabs-state.ts`, `DockTabs.vue` / `tabs-state.ts`
   - `SidebarSection.vue`, `SidebarSectionPicker.vue`, `UiSectionRefresh.vue` / `section-refresh.ts`
   - `DockElementsMenu.vue` / `sidebar-elements.ts`

6. **`refactor(workspace-git): вынести Git, review и pull request`**
   - `GitPanel.vue` / `git/model/panel-state.ts`
   - `GitWorktrees.vue` / `worktrees-state.ts`
   - `GitBranchBar.vue` / `branch-bar-state.ts`
   - `ReviewTab.vue` / `review-tab-state.ts`
   - `PullRequestView.vue` / `pull-request-state.ts`, `pull-commands.ts`, `pull-readout.ts`

7. **`refactor(workflows): вынести состояние списков, детали и запуска`**
   - `WorkflowsAside.vue` / `aside-state.ts`, `aside.ts`
   - `WorkflowsPanel.vue` / `panel-state.ts`
   - `WorkflowDetailTab.vue` / `detail-tab-state.ts`
   - `WorkflowRunTab.vue` / `run-tab.ts`

8. **`refactor(ui): вынести композаблы браузера, настроек, провайдеров и терминала`**
   - `BrowserPanel.vue` / `browser-panel.ts`, `browser-proxy.ts`
   - `ProviderPanel.vue` / `panel-state.ts`, `ProviderModelsSection.vue` / `models-section-state.ts`, `model/commands.ts`
   - `SettingsWorkbench.vue` / `workbench-state.ts`, `SettingsSectionHeading.vue`, `SettingsSidebar.vue` / `sidebar-state.ts`
   - `TerminalView.vue` / `view-state.ts`, `lib/commands.ts`, `lib/theme.ts`
   - `UiLineChart.vue` / `line-chart-state.ts`
   - `AnalyticsSettings.vue` / `settings-state.ts`, `DockTabs.vue` / `tabs-state.ts`, `pages/index.vue` / `index-page-state.ts`
   - `Palette.vue` / `palette-state.ts`

9. **`feat(lint): проверять размер всего Vue SFC`**
   - `scripts/lint/projector-plugin.mjs` — `vue-large-files`
   - `scripts/lint/large-files.mjs`
   - `scripts/check-feod.mjs`, `vite.config.ts`
   - `tests/lint-rules.test.mjs`
   - `feod.config.mjs` — оставшиеся крупные `.vue` и `view-state.ts` / `palette-state.ts`
   - `VisualMarkdownEditor.vue`, `SidebarSectionPicker.vue` — стили внутри SFC

10. **`docs: описать правило размера Vue и запрет style src`**
    - `docs/large-files.md`, `docs/architecture.md`, `CHANGELOG.md`

## Ограничения

- В коммитах 1–8 правило `vue-large-files` ещё не включено, но FEOD проверяет `.ts` с порогом 400:
  `terminal/model/view-state.ts` (469) и `native/modules/desktop/palette-state.ts` (403) либо сразу
  получают записи в `feod.config.mjs`, либо разбиваются до ≤400 в своих коммитах.
- После включения правила в коммите 9 для оставшихся крупных `.vue` нужны записи с `ceiling` и `plan`.
- Если нужно включить правило сразу, первым шагом регистрируются все исходные крупные `.vue` с
  временными потолками, а последующие рефакторинги опускают потолок или удаляют запись.
- После каждого шага: `node scripts/check-feod.mjs`, `vp run types`, `vp lint`, `vp build`; тесты — по
  затронутой области.
