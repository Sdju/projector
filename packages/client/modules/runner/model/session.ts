import {
  fetchProject,
  projectProcesses,
  useProjects,
  type ProcessSnapshot,
} from "../../project/index.ts";
import { pageClientId } from "../../../common/utilities/page-client.ts";
import { connectEvents } from "../lib/events.ts";
import { openProject, startProject, stopProject } from "../api/client.ts";

let connected = false;

export function useRunner() {
  const catalog = useProjects();

  function applyStatus(snapshot: ProcessSnapshot): void {
    catalog.applyRuntime(snapshot);
  }

  const project = (id: string) => catalog.projects.value.find((item) => item.id === id);
  // A status event can replace a secondary scenario without changing the primary runtime.
  const processVersion = (id: string) => {
    const item = project(id);
    return item?.processes ?? item?.runtime;
  };
  const snapshotFor = (id: string, commandId: string | undefined) => {
    const item = project(id);
    if (!item || !commandId) return undefined;
    return projectProcesses(item).find((entry) => entry.commandId === commandId);
  };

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
    const targetId = commandId ?? project(id)?.defaultCommandId;
    const before = snapshotFor(id, targetId);
    const data = await startProject(id, commandId, mode);
    // An SSE update can report the command's exit before the start response arrives.
    const current = snapshotFor(id, data.runtime.commandId ?? targetId);
    if (current === before) applyStatus(data.runtime);
    return data.runtime;
  }

  async function stop(id: string, commandId?: string) {
    if (commandId) {
      const before = snapshotFor(id, commandId);
      const data = await stopProject(id, commandId);
      if (snapshotFor(id, commandId) === before) applyStatus(data.runtime);
      return data.runtime;
    }
    const before = processVersion(id);
    const data = await stopProject(id);
    if (processVersion(id) === before) {
      if (data.processes) catalog.applyProcesses(id, data.processes, data.runtime);
      else applyStatus(data.runtime);
    }
    return data.runtime;
  }

  async function status(id: string) {
    const before = processVersion(id);
    const { project: remote } = await fetchProject(id);
    if (remote.runtime && processVersion(id) === before) {
      if (remote.processes) catalog.applyProcesses(id, remote.processes, remote.runtime);
      else applyStatus(remote.runtime);
    }
    return {
      runtime: remote.runtime,
      processes: remote.processes ?? (remote.runtime ? [remote.runtime] : []),
      defaultCommandId: remote.defaultCommandId,
      commands: remote.commands.map(({ id, name }) => ({ id, name })),
    };
  }

  return { connect, start, stop, status, open: openProject };
}
