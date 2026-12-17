import { appendFileSync } from "node:fs";
import { join } from "node:path";

// One file per process, outside Vitest teardown. Never log script bodies, arguments or replies.
export function trace(stage: string) {
  const dir = process.env.PROJECTOR_WINDOWS_TRACE;
  if (dir)
    appendFileSync(
      join(dir, `node-${process.pid}.log`),
      `${process.hrtime.bigint()} ${Date.now()} ${stage}\n`,
    );
}

export const tracePrelude = `
function TraceNative([string]$stage) {
  $ticks = [Diagnostics.Stopwatch]::GetTimestamp()
  $ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [IO.File]::AppendAllText([IO.Path]::Combine($env:PROJECTOR_WINDOWS_TRACE, "ps-$PID.log"), "$ticks $ms $stage" + [Environment]::NewLine)
}
TraceNative "script frequency=$([Diagnostics.Stopwatch]::Frequency) sta=$([Threading.Thread]::CurrentThread.GetApartmentState()) interactive=$([Environment]::UserInteractive)"
`;

export function psMark(stage: string) {
  return process.env.PROJECTOR_WINDOWS_TRACE ? `TraceNative '${stage}'` : "";
}
