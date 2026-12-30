# Run only on a fresh, disposable GitHub-hosted Windows runner.
$ErrorActionPreference='Stop'
$env:LUNVERRE_NFA_SCAN='0'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows'){throw 'Use the hosted Windows acceptance workflow'}
$installer=New-Object -ComObject WindowsInstaller.Installer
$old='{1F7ECD1B-72D0-4118-BBC8-573B540AF8BC}'
$msi=(Get-Item dist/Lunverre-3.2.0-x64.msi).FullName
$portable=(Get-Item dist/Lunverre-3.2.0-Portable.exe).FullName
$legacy=Join-Path $env:RUNNER_TEMP '3.1.0.msi'
$base=Join-Path $env:LOCALAPPDATA 'Programs\NFAHub'
$runKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$menu=Join-Path ([Environment]::GetFolderPath('Programs')) 'Lunverre.lnk'
$db=$installer.OpenDatabase($msi,0)
$query=$db.OpenView("SELECT Value FROM Property WHERE Property='ProductCode'")
$query.Execute()
$product=$query.Fetch().StringData(1)
$query.Close()
if(!$product -or $old -eq $product -or (Test-Path $base) -or $installer.ProductState($old) -gt 0 -or $installer.ProductState($product) -gt 0){throw 'Expected clean machine'}
function Invoke-MsiStep([string]$action,[string]$file){
  $p=Start-Process -FilePath "$env:WINDIR\system32\msiexec.exe" -ArgumentList "$action ""$file"" /qn /norestart" -PassThru -WindowStyle Hidden
  if(!$p.WaitForExit(90000) -or $p.ExitCode){throw "MSI $action failed $($p.ExitCode)"}
}
function Test-Installation{
  if($installer.ProductState($product) -ne 5 -or $installer.ProductState($old) -eq 5){throw 'Registration state'}
  $exe=Join-Path $base 'Lunverre.exe'
  if((Get-FileHash $exe).Hash -ne (Get-FileHash $portable).Hash){throw 'Installed application mismatch'}
  $shell=New-Object -ComObject WScript.Shell
  if(!(Test-Path $menu) -or $shell.CreateShortcut($menu).TargetPath -ne $exe){throw 'Start menu shortcut'}
  foreach($name in 'NFA-Hub-App.exe','NFA-Hub.exe','NFA-Hub-tray.exe'){
    $shim=Join-Path $base $name
    if((Get-Item $shim).VersionInfo.FileVersion -ne '3.2.0.0'){throw "Missing alias $name"}
    if((Get-FileHash $shim).Hash -ne (Get-FileHash "$base/NFA-Hub-App.exe").Hash){throw 'Wrong alias'}
  }
  Write-Output 'Verified installed EXE, version, three aliases and Start menu shortcut.'
}
function Invoke-Probe([string]$target){
  $env:LUNVERRE_QA_ID=[guid]::NewGuid().ToString('N')
  $test=Join-Path $env:TEMP ('Lunverre-QA-'+$env:LUNVERRE_QA_ID)
  $env:QA_PATH=Join-Path $test 'data'
  New-Item -ItemType Directory -Path $env:QA_PATH | Out-Null
  node --input-type=module -e "import {previous} from './lunverre/qa/fixture.mjs';previous(process.env.QA_PATH)"
  if($LASTEXITCODE){throw 'Fixture failure'}
  $source=Get-FileHash "$env:QA_PATH/nfa-hub.sqlite"
  $p=Start-Process -FilePath $target -ArgumentList '--verify --probe' -PassThru -WindowStyle Hidden
  if(!$p.WaitForExit(80000) -or $p.ExitCode){if(Test-Path "$test/launch.log"){Get-Content "$test/launch.log"};throw 'Installed launch failed'}
  if((Get-Content "$test/metrics.txt" -First 1) -notmatch '^open \d+$'){throw 'Application never opened'}
  if((Get-FileHash $source.Path).Hash -ne $source.Hash){throw 'Source changed'}
  node --input-type=module -e "import {profileDatabase,isPlain} from './lunverre/server/storage.js'; const file=process.env.QA_PATH+'/lunverre.sqlite'; if(isPlain(file))throw Error('Unprotected profile'); const d=profileDatabase(file); if(d.prepare('SELECT count(*) n FROM entries').get().n!==1 || d.prepare('SELECT hex(bytes) b FROM files').get().b!=='012345')throw Error('Data mismatch');d.close()"
  if($LASTEXITCODE){throw 'Migration failed'}
  Write-Output 'Launched signed bytes and verified synthetic migration with attachment.'
}
# No legacy program is started. Only its per-user Windows Installer registration is exercised.
Invoke-WebRequest -Uri 'https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-x64.msi' -OutFile $legacy
if((Get-FileHash $legacy).Hash -ne '9F11F41DF98A4EC9B00E4DD7A304C2C95F9E551B758956FA0D36CA9FEFC658F1'){throw '3.1.0 MSI mismatch'}
Invoke-MsiStep /i $msi
Test-Installation
Invoke-Probe "$base/Lunverre.exe"
Invoke-MsiStep /x $product
if((Test-Path "$base/Lunverre.exe") -or (Test-Path $menu)){throw 'Uninstall left the application registered'}
function Test-LunverreUpgrade([string]$version,[string]$legacy,[string]$old) {
if($installer.ProductState($old) -gt 0){throw 'Expected clean upgrade target'}
foreach($startup in $false,$true){
  Invoke-MsiStep /i $legacy
  if($installer.ProductState($old) -ne 5){throw 'Old client registration missing'}
  if($startup){
    if(!(Test-Path $runKey)){New-Item $runKey | Out-Null}
    Set-ItemProperty -Path $runKey -Name NFAHub -Value ('"'+$base+'\NFA-Hub-App.exe"')
  }
  Invoke-MsiStep /i $msi
  Test-Installation
  $value=Get-ItemPropertyValue $runKey NFAHub -ErrorAction SilentlyContinue
  if([bool]$value -ne $startup -or ($startup -and $value.Trim('"') -ne "$base\NFA-Hub-App.exe")){throw 'Startup setting mismatch'}
  Invoke-Probe "$base/NFA-Hub-App.exe"
  if($startup){Remove-ItemProperty $runKey NFAHub}
  Invoke-MsiStep /x $product
  if(!(Test-Path "$env:QA_PATH/lunverre.sqlite")){throw 'Profile lost'}
  Write-Output "$version upgrade passed with startup=$startup"
}
}
Test-LunverreUpgrade '3.1.0' $legacy $old
# The 2.5 data migration is exercised in every probe, independently of MSI availability.
$archive=Join-Path $env:RUNNER_TEMP '2.5.0.msi'
$response=Invoke-WebRequest -Uri 'https://github.com/kyomi-ml/nfa-hub/releases/download/v2.5.0/NFA-Hub-2.5.0.msi' -OutFile $archive -PassThru -SkipHttpErrorCheck
if($response.StatusCode -eq 404){
  Write-Warning 'Archived 2.5.0 installer unavailable (404). Only data migration was verified for 2.5.0.'
}else{
  if($response.StatusCode -ne 200 -or (Get-FileHash $archive).Hash -ne 'AB69F66637743A4E148D30B5E089EE9E347FCFA7963445B1296B35DC8607D1D8'){throw 'Legacy MSI mismatch'}
  Test-LunverreUpgrade '2.5.0' $archive '{7C3C5A65-6E26-4A7A-9C44-7A9F472C1E71}'
}
