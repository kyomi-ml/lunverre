param([ValidateSet('Measure','Starts','Idle','Shell')][string]$Mode='Measure')
$ErrorActionPreference='Stop'
function Get-ProcessTreeSample([int]$Root) {
  $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId
  $ids=@($Root)
  $next=$ids
  do{
    $next=@($all | Where-Object { $_.ParentProcessId -in $next -and $_.ProcessId -notin $ids } | ForEach-Object { $_.ProcessId })
    $ids+=$next
  }while($next.Count)
  $p=@(Get-Process -Id $ids -ErrorAction SilentlyContinue)
  if($p.Count -lt 3){throw 'Missing app process tree'}
  [ordered]@{
    processes=$p.Count
    privateBytes=($p | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
    cpuSeconds=($p | Measure-Object -Property CPU -Sum).Sum
    ids=($ids|Sort-Object) -join ','
  }
}
function Get-Summary([int[]]$Values){
  $sorted=@($Values|Sort-Object)
  $n=$sorted.Count
  [ordered]@{count=$n;medianMs=($sorted[[math]::Floor(($n-1)/2)]+$sorted[[math]::Floor($n/2)])/2;p95Ms=$sorted[[math]::Ceiling($n*.95)-1];maxMs=$sorted[-1];samplesMs=$Values}
}
Push-Location (Join-Path $PSScriptRoot '..\..')
$old=$env:LUNVERRE_QA_ID
try {
  $exe=Get-Item dist/Lunverre-3.2.0-Portable.exe
  $hash=(Get-FileHash $exe).Hash
  $out=New-Item -ItemType Directory -Force build/validation
  $env:LUNVERRE_QA_ID=[guid]::NewGuid().ToString('N')
  $dir=Join-Path $env:TEMP ('Lunverre-QA-'+$env:LUNVERRE_QA_ID)
  $log="$dir/metrics.txt"
  $result=[ordered]@{sha256=$hash;mode=$Mode}
  switch($Mode){
    'Shell'{
      $p=Start-Process -FilePath $exe.FullName -ArgumentList '--verify','--shell' -PassThru -WindowStyle Hidden
      if(!$p.WaitForExit(60000) -or $p.ExitCode){throw "Shell test failed. See $dir"}
      $lines=Get-Content $log
      if($lines -notcontains 'restore ok'){throw 'Window did not return from tray'}
      if(!(($lines -match '^screens ')[0] -match '^screens (\d+) dpi (\d+)$')){throw 'Display metrics missing'}
      $result.screens=[int]$Matches[1]
      $result.dpi=[int]$Matches[2]
      if(!(($lines -match '^notice ')[0] -match '^notice 1 shown (True|False)$')){throw 'Tray notice not submitted'}
      $result.noticeSubmitted=$true
      $result.balloonShown=($Matches[1] -eq 'True')
      $result.restored=$true
    }
    'Idle'{
      $p=Start-Process -FilePath $exe.FullName -ArgumentList '--verify','--idle' -PassThru -WindowStyle Hidden
      $timer=[Diagnostics.Stopwatch]::StartNew()
      while(!(Test-Path $log) -or !(Get-Content $log | Where-Object { $_ -like "idle $($p.Id) *" })){
        if($p.WaitForExit(300) -or $timer.Elapsed.TotalSeconds -gt 75){throw 'Idle start failed'}
      }
      Start-Sleep -Seconds 30
      $first=Get-ProcessTreeSample $p.Id
      $timer=[Diagnostics.Stopwatch]::StartNew()
      Start-Sleep -Seconds 600
      $last=Get-ProcessTreeSample $p.Id
      $result.seconds=$timer.Elapsed.TotalSeconds
      if($first.ids -ne $last.ids){throw 'Process tree changed while idle'}
      $result.processes=$last.processes
      $result.logicalCpus=[Environment]::ProcessorCount
      $result.cpuSeconds=$last.cpuSeconds-$first.cpuSeconds
      $result.percentMachine=100*$result.cpuSeconds/$result.seconds/$result.logicalCpus
      $result.privateBytes=@($first.privateBytes,$last.privateBytes)
      if(!$p.WaitForExit(75000) -or $p.ExitCode -or (Get-Content $log -Tail 1) -notmatch '^complete '){throw 'Idle exit failed'}
    }
    'Starts'{
      $wall=@()
      for($i=0;$i -le 30;$i++){
        $timer=[Diagnostics.Stopwatch]::StartNew()
        $p=Start-Process -FilePath $exe.FullName -ArgumentList '--verify','--probe' -PassThru -WindowStyle Hidden
        if(!$p.WaitForExit(40000) -or $p.ExitCode){throw "Launch $i failed. See $dir"}
        $wall+=$timer.ElapsedMilliseconds
        Start-Sleep -Milliseconds 500
      }
      $times=@(Get-Content $log | Where-Object { $_ -match '^open ' } | ForEach-Object {[int]($_.Split(' ')[1])})
      if($times.Count -ne 31){throw 'Missing startup results'}
      $result.installMs=$times[0]
      $result.open=Get-Summary $times[1..30]
      $result.fullProcess=Get-Summary $wall[1..30]
      $result.extractedBytes=(Get-ChildItem "$dir/app" -Recurse -File | Measure-Object Length -Sum).Sum
    }
    'Measure'{
      $p=Start-Process -FilePath $exe.FullName -ArgumentList '--verify','--measure' -PassThru -WindowStyle Hidden
      $timer=[Diagnostics.Stopwatch]::StartNew()
      $samples=@()
      while(!$p.WaitForExit(180)){
        if($timer.Elapsed.TotalSeconds -gt 140){throw 'Timed out'}
        if(!(Test-Path $log)){continue}
        $line=Get-Content -LiteralPath $log -Tail 1
        if(($samples.Count -eq 0 -and $line -match '^memory-start ') -or ($samples.Count -eq 1 -and $line -match '^memory-end ')){
          $m=Get-ProcessTreeSample $p.Id
          $samples+=@{privateBytes=$m.privateBytes;processes=$m.processes}
        }
      }
      if($p.ExitCode){throw "Measurement failed. See $dir"}
      $lines=Get-Content $log
      $times=@($lines | Where-Object {$_ -match '^tray '} | ForEach-Object {[int]($_.Split(' ')[1])})
      if($times.Count -ne 50 -or $lines -notcontains 'activation ok' -or $samples.Count -ne 2){throw 'Incomplete desktop measurements'}
      $result.tray=Get-Summary $times
      $result.activation=$true
      $result.memory=$samples
      $result.growthPercent=100*($samples[1].privateBytes/$samples[0].privateBytes-1)
    }
  }
  $result | ConvertTo-Json -Depth 6 | Set-Content "$out/$Mode.json"
  $result | ConvertTo-Json -Depth 6 -Compress
}finally{$env:LUNVERRE_QA_ID=$old;Pop-Location}
