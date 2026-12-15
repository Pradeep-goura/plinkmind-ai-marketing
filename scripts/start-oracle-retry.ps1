# Starts the Oracle retry script and keeps Windows awake while it runs.
# The screen may turn off, but the computer will not go to sleep until this window is closed.
# Usage (from the project folder):  .\scripts\start-oracle-retry.ps1
param([string]$StackName = "plinkmind-stack", [int]$Minutes = 3)

Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED (0x80000001): no sleep while this window is open.
# Written as decimal, because PowerShell reads 0x80000001 as a negative Int32.
[Win32.Power]::SetThreadExecutionState([uint32]2147483649) | Out-Null
try {
  node (Join-Path $PSScriptRoot "oracle-retry.mjs") $StackName $Minutes
} finally {
  # ES_CONTINUOUS alone (0x80000000): normal sleep settings again.
  [Win32.Power]::SetThreadExecutionState([uint32]2147483648) | Out-Null
}
