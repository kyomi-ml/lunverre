$ErrorActionPreference='Stop'
$env:LUNVERRE_NFA_SCAN='0'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows'){throw 'Hosted Windows only'}
$exe=(Get-Item 'dist/Lunverre-3.2.0-Portable.exe').FullName
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class LunverreTestWindow {
    public delegate bool Callback(IntPtr window,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr handle,StringBuilder text,int max);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr handle,StringBuilder text,int max);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern uint RegisterWindowMessage(string name);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr handle,uint msg,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr handle,int item);
    public static IntPtr Find(int target,bool prompt){
        var result=IntPtr.Zero;
        EnumWindows((h,d)=>{
            uint id; GetWindowThreadProcessId(h,out id);
            if(id!=target || !IsWindowVisible(h)) return true;
            StringBuilder title=new StringBuilder(160),cls=new StringBuilder(160);
            GetWindowText(h,title,160);GetClassName(h,cls,160);
            if(title.ToString()=="Lunverre" && (prompt?cls.ToString()=="#32770":cls.ToString().StartsWith("WindowsForms10."))){result=h;return false;}
            return true;
        },IntPtr.Zero);
        return result;
    }
}
"@
function Wait-LunverreWindow($process,[bool]$prompt) {
  $timer=[Diagnostics.Stopwatch]::StartNew()
  while(!$process.HasExited -and $timer.Elapsed.TotalSeconds -lt 50){
    $handle=[LunverreTestWindow]::Find($process.Id,$prompt)
    if($handle -ne [IntPtr]::Zero){return $handle}
    Start-Sleep -Milliseconds 250
  }
  throw "Application window not found. Expected WebView2 prompt=$prompt"
}
$env:LUNVERRE_DATA=Join-Path $env:RUNNER_TEMP 'Только тест 3.0'
$env:LUNVERRE_PORT='37619'
$health="http://127.0.0.1:$env:LUNVERRE_PORT/api/health"
function Wait-LunverreServer {
  for($n=0;$n -lt 60;$n++){
    try{$x=Invoke-RestMethod $health -NoProxy -TimeoutSec 2; if($x.appVersion -eq '3.2.0'){return $x.instanceId}}catch{}
    Start-Sleep -Milliseconds 400
  }
  throw 'Lunverre health timeout'
}
function Stop-LunverreTest($process) {
  if(!$process.HasExited -and $process.Path -eq $exe){
    Stop-Process -InputObject $process
    [void]$process.WaitForExit(6000)
  }
  Start-Sleep -Seconds 2
}
$p=Start-Process $exe -PassThru -WindowStyle Hidden
try{
  $instance=Wait-LunverreServer
  $window=Wait-LunverreWindow $p $false
  $homeDir=Join-Path $env:LOCALAPPDATA 'Lunverre'
  Start-Sleep -Seconds 18
  if([LunverreTestWindow]::Find($p.Id,$true) -ne [IntPtr]::Zero){throw 'Unexpected modal at regular launch'}
  $renderers=@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue).Count
  Write-Output "WebView2 processes $renderers, shell $([bool](Get-Process explorer -ErrorAction SilentlyContinue))"
  # WM_SYSCOMMAND / SC_CLOSE follows Alt+F4. A bare WM_CLOSE can be classified as TaskManagerClosing by WinForms.
  if(![LunverreTestWindow]::PostMessage($window,0x112,0xF060,0)){throw 'Close notification failed'}
  Start-Sleep -Seconds 10
  if($p.HasExited -or [LunverreTestWindow]::IsWindowVisible($window)){throw "Tray failed. Exit=$($p.HasExited) Visible=$([LunverreTestWindow]::IsWindowVisible($window)) Bounds=$(Test-Path "$homeDir/window.txt") Hint=$(Test-Path "$homeDir/tray-hint") Modal=$([LunverreTestWindow]::Find($p.Id,$true))"}
  $created=[LunverreTestWindow]::RegisterWindowMessage('TaskbarCreated')
  [void][LunverreTestWindow]::PostMessage($window,$created,0,0)
  $next=Start-Process $exe -PassThru -WindowStyle Hidden
  if(!$next.WaitForExit(10000) -or $next.ExitCode){throw 'Duplicate process failed'}
  if((Wait-LunverreWindow $p $false) -ne $window -or (Wait-LunverreServer) -ne $instance){throw 'Lost instance'}
  Write-Output 'Same window and server after ten seconds hidden, simulated TaskbarCreated and second launch'
}finally{Stop-LunverreTest $p}
# The invalid fixed-runtime path applies to this test process tree only.
$env:WEBVIEW2_BROWSER_EXECUTABLE_FOLDER=Join-Path $env:RUNNER_TEMP 'missing-runtime'
foreach($cancel in $true,$false){
  $p=Start-Process $exe -PassThru -WindowStyle Hidden
  try{
    $instance=Wait-LunverreServer
    $dialog=Wait-LunverreWindow $p $true
    $hasCancel=[LunverreTestWindow]::GetDlgItem($dialog,2) -ne [IntPtr]::Zero
    $command=if($hasCancel){if($cancel){2}else{7}}else{if($cancel){7}else{6}}
    if([LunverreTestWindow]::GetDlgItem($dialog,$command) -eq [IntPtr]::Zero){throw 'Expected runtime dialog command'}
    [void][LunverreTestWindow]::PostMessage($dialog,273,$command,0)
    if($cancel){
      if(!$p.WaitForExit(20000) -or $p.ExitCode){throw 'Cancel failed'}
      Write-Output 'Unavailable runtime cancellation passed'
    }else{
      Start-Sleep -Seconds 7
      if($p.HasExited -or (Wait-LunverreServer) -ne $instance -or [LunverreTestWindow]::Find($p.Id,$true) -ne [IntPtr]::Zero){throw 'Browser fallback failed'}
      Write-Output 'Unavailable runtime fallback retained server and dismissed the prompt'
    }
  }finally{Stop-LunverreTest $p}
}
