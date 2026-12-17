param([switch]$After)

# Best-effort counters. A missing CIM provider must not prevent the desktop tests.
$ErrorActionPreference = 'Continue'
$file = Join-Path $env:PROJECTOR_WINDOWS_TRACE $(if ($After) { 'end.log' } else { 'start.log' })
@{
  utc = [DateTime]::UtcNow.ToString('o')
  image = $env:ImageVersion
  session = (Get-Process -Id $PID).SessionId
  interactive = [Environment]::UserInteractive
  tempEntries = (Get-ChildItem -Force -LiteralPath $env:TEMP | Measure-Object).Count
  freeMB = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024
  cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
  diskQueue = (Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'").CurrentDiskQueueLength
} | ConvertTo-Json | Add-Content -LiteralPath $file
Get-Process | Where-Object Name -in 'node','explorer','powershell','conhost','MsMpEng','csc' |
  Select-Object Name, Id, SessionId, Handles, CPU, WorkingSet64 |
  ConvertTo-Json | Add-Content -LiteralPath $file

# Compile only after the test so the initial sample doesn't warm up Add-Type.
if ($After) {
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class ProjectorDesktopProbe {
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern bool GetUserObjectInformation(IntPtr handle, int index, StringBuilder buffer, uint length, out uint needed);
  static string Name(IntPtr desktop) {
    uint needed;
    var buffer = new StringBuilder(256);
    if (!GetUserObjectInformation(desktop, 2, buffer, 512, out needed)) throw new Exception("Desktop name unavailable");
    return buffer.ToString();
  }
  public static bool MatchesInput() {
    var input = OpenInputDesktop(0, false, 1);
    if (input == IntPtr.Zero) throw new Exception("Input desktop unavailable");
    try { return Name(input) == Name(GetThreadDesktop(GetCurrentThreadId())); }
    finally { CloseDesktop(input); }
  }
}
'@
  "matchesInputDesktop=$([ProjectorDesktopProbe]::MatchesInput())" | Add-Content -LiteralPath $file
}
