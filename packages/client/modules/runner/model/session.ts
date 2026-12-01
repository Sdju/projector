import { fetchProject, useProjects, type ProcessSnapshot } from "../../project/index.ts";
import { pageClientId } from "../../../common/utilities/page-client.ts";
import { connectEvents } from "../lib/events.ts";
import { openProject, startProject, stopProject } from "../api/client.ts";

let connected = false;

export function useRunner() {
  const catalog = useProjects();

  function applyStatus(snapshot: ProcessSnapshot): void {
    catalog.applyRuntime(snapshot);
  }

  const currentRuntime = (id: string) =>
    catalog.projects.value.find((project) => project.id === id)?.runtime;

  function connect(): void {
    if (connected) return;
    connected = true;
    connectEvents(pageClientId, (name, data) => {
      if (name === "launcher-show") window.dispatchEvent(new Event("projector:show"));
      else if (name === "status") applyStatus(JSON.parse(data) as ProcessSnapshot);
      else if (name === "open") window.dispatchEvent(new Event("projector:events-open"));
      else window.dispatchEvent(new CustomEvent(`projector:${name}`, { detail: JSON.parse(data) }));
    });
  }

  async function start(id: string, commandId?: string, mode?: "server" | "window") {
    const before = currentRuntime(id);
    const { runtime } = await startProject(id, commandId, mode);
    // An SSE update can report the command's exit before the start response arrives.
    if (currentRuntime(id) === before) applyStatus(runtime);
    return runtime;
  }

  async function stop(id: string) {
    const before = currentRuntime(id);
    const { runtime } = await stopProject(id);
    if (currentRuntime(id) === before) applyStatus(runtime);
    return runtime;
  }

  async function status(id: string) {
    const before = currentRuntime(id);
    const { project } = await fetchProject(id);
    if (project.runtime && currentRuntime(id) === before) applyStatus(project.runtime);
    return {
      runtime: project.runtime,
      defaultCommandId: project.defaultCommandId,
      commands: project.commands.map(({ id, name }) => ({ id, name })),
    };
  }

  return { connect, start, stop, status, open: openProject };
}
