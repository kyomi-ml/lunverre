# Local Windows Installer exercise. Build two private per-user packages, never register a release product.
param([Parameter(Mandatory)][string]$PreviousMsi)
$ErrorActionPreference='Stop'
$previous=(Get-Item -LiteralPath $PreviousMsi).FullName
if ((Get-FileHash -LiteralPath $previous).Hash -ne '9F11F41DF98A4EC9B00E4DD7A304C2C95F9E551B758956FA0D36CA9FEFC658F1') {throw 'Expected the original 3.1.0 MSI'}
Push-Location (Join-Path $PSScriptRoot '..\..')
$original=$env:LUNVERRE_QA_ID
$instance=[guid]::NewGuid().ToString('N')
$name="Lunverre-QA-$instance"
$work=Join-Path $PWD "build/$name"
$base=Join-Path $env:LOCALAPPDATA "$name\App"
$menu=Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk"
$profile=Join-Path $env:TEMP $name
$installer=New-Object -ComObject WindowsInstaller.Installer
$family=[guid]::NewGuid().ToString('B')
$codes=@{}
$components=@{}
function Invoke-PrivateInstaller([string]$verb,[string]$version) {
  $id=$codes[$version]
  if(!$id -or $verb -notin '/i','/x'){throw 'Invalid QA package'}
  $target=if($verb -eq '/i'){"$work\$version.msi"}else{$id}
  $log=Join-Path $work ($verb.Substring(1)+"-$version.log")
  $argsList="$verb `"$target`" /qn /norestart /l*v `"$log`""
  $process=Start-Process -FilePath "$env:WINDIR\System32\msiexec.exe" -ArgumentList $argsList -PassThru -WindowStyle Hidden
  if(!$process.WaitForExit(120000) -or $process.ExitCode){throw "Installer $verb $version failed $($process.ExitCode) at $log"}
}
function Test-PrivateProduct([string]$version){
  if($installer.ProductState($codes[$version]) -ne 5){throw 'QA registration missing'}
  $shell=New-Object -ComObject WScript.Shell
  if(!(Test-Path -LiteralPath $menu) -or $shell.CreateShortcut($menu).TargetPath -ne "$base\Lunverre.exe"){throw 'QA shortcut mismatch'}
  foreach($exe in 'Lunverre.exe','NFA-Hub.exe','NFA-Hub-App.exe','NFA-Hub-tray.exe'){
    $src=if($exe -eq 'Lunverre.exe'){'Exe'}else{'Compat'}
    if((Get-FileHash -LiteralPath "$base/$exe").Hash -ne (Get-FileHash -LiteralPath "$work/$version/File/$src").Hash){throw "QA $exe mismatch"}
  }
}
function Invoke-InstalledProbe([string]$file){
  $process=Start-Process -FilePath "$base/$file" -ArgumentList '--verify --probe' -PassThru -WindowStyle Hidden
  if(!$process.WaitForExit(80000) -or $process.ExitCode){throw "Probe $file failed"}
}
try {
  foreach($path in $work,(Split-Path -Parent $base),$profile,$menu,"HKCU:\Software\$name-Lunverre","HKCU:\Software\$name-NFAHub"){if(Test-Path -LiteralPath $path){throw 'Expected empty QA target'}}
  New-Item -ItemType Directory -Path $work,"$profile/data" | Out-Null
  $env:LUNVERRE_QA_ID=$instance
  foreach($version in '3.1.0','3.2.0'){
    $source=if($version -eq '3.1.0'){$previous}else{(Get-Item 'dist/Lunverre-3.2.0-x64.msi').FullName}
    & build/wix314/dark.exe -nologo -x "$work/$version" -o "$work/$version-original.wxs" $source
    if($LASTEXITCODE){throw 'Payload extraction failed'}
    $exe=Get-Item -LiteralPath "$work/$version/File/Exe"
    if($exe.VersionInfo.FileVersion -ne "$version.0"){throw 'Incorrect input version'}
    if($version -eq '3.2.0' -and (Get-FileHash $exe.FullName).Hash -ne (Get-FileHash dist/Lunverre-3.2.0-Portable.exe).Hash){throw 'Current portable mismatch'}
    [xml]$xml=Get-Content 'lunverre/windows/installer.wxs' -Raw
    $product=$xml.Wix.Product
    $codes[$version]=[guid]::NewGuid().ToString('B').ToUpperInvariant()
    if($installer.ProductState($codes[$version]) -gt 0){throw 'QA product already registered'}
    $product.Id=$codes[$version]
    $product.UpgradeCode=$family
    $product.Name=$name
    $product.Version=$version
    $product.SelectSingleNode(".//*[@Id='UserPrograms']").Name=$name
    $product.SelectSingleNode(".//*[@Id='INSTALLDIR']").Name='App'
    $product.SelectSingleNode(".//*[@Id='Launch']").Name=$name
    $product.SelectSingleNode(".//*[@Id='Exe']").Source=$exe.FullName
    $product.SelectSingleNode(".//*[@Id='Compat']").Source="$work\$version\File\Compat"
    foreach($component in $product.SelectNodes(".//*[local-name()='Component']")){
      if(!$components[$component.Id]){$components[$component.Id]=[guid]::NewGuid().ToString('B')}
      $component.Guid=$components[$component.Id]
    }
    foreach($reg in $product.SelectNodes(".//*[local-name()='RegistryValue']")){
      $reg.Key="Software\$name-"+$reg.Key.Split('\')[-1]
    }
    if($product.Package.InstallScope -ne 'perUser' -or $product.OuterXml.Contains('Software\NFAHub') -or $product.OuterXml.Contains('Name="NFAHub"')){throw 'Isolation failed'}
    $xml.Save("$work\$version.wxs")
    & build/wix314/candle.exe -nologo -arch x64 -out "$work/$version.wixobj" "$work/$version.wxs"
    if($LASTEXITCODE){throw 'QA compile failed'}
    & build/wix314/light.exe -nologo -b $PWD -sice:ICE69 -sice:ICE91 -out "$work/$version.msi" "$work/$version.wixobj"
    if($LASTEXITCODE){throw 'QA link failed'}
  }
  Invoke-PrivateInstaller /i '3.2.0'
  Test-PrivateProduct '3.2.0'
  Invoke-InstalledProbe 'Lunverre.exe'
  $db=Join-Path $profile 'data/lunverre.sqlite'
  $key=Join-Path $profile 'data/lunverre.key'
  $before=(Get-FileHash $key).Hash
  Invoke-PrivateInstaller /x '3.2.0'
  if((Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath "$base/Lunverre.exe") -or !(Test-Path -LiteralPath $db)){throw 'Clean uninstall failed'}
  Invoke-PrivateInstaller /i '3.1.0'
  Test-PrivateProduct '3.1.0'
  # A separate, synthetic plaintext 3.1 profile. Never start the older network client.
  $env:LUNVERRE_QA_ID=[guid]::NewGuid().ToString('N')
  $upgrade=Join-Path $env:TEMP ('Lunverre-QA-'+$env:LUNVERRE_QA_ID)
  if(Test-Path -LiteralPath $upgrade){throw 'Upgrade target already exists'}
  New-Item -ItemType Directory -Path "$upgrade/data" | Out-Null
  $oldDb=Join-Path $upgrade 'data/lunverre.sqlite'
  @'
import {DatabaseSync} from 'node:sqlite';
import {schema,nfaSchema} from './lunverre/server/profile.js';
import {defaults} from './lunverre/shared.js';
const db=new DatabaseSync(process.argv[2]);
db.exec(schema+nfaSchema);
db.prepare('INSERT INTO settings VALUES(1,1,?)').run(JSON.stringify({...defaults,welcome:false,autoBackup:false,lang:'en'}));
db.exec("INSERT INTO entries(title,folded,ts,note) VALUES('QA','qa',1,'retained'); INSERT INTO files(ref,name,mime,bytes) VALUES('fixture','sample.png','image/png',x'012345'); INSERT INTO nfa_bonus_log(amount,ts) VALUES(7,1)");
db.close();
'@ | node --input-type=module - $oldDb
  if($LASTEXITCODE){throw 'Upgrade fixture failed'}
  $oldHash=(Get-FileHash $oldDb).Hash
  Invoke-PrivateInstaller /i '3.2.0'
  if($installer.ProductState($codes['3.1.0']) -eq 5){throw 'Previous product retained'}
  Test-PrivateProduct '3.2.0'
  if((Get-FileHash $oldDb).Hash -ne $oldHash){throw 'MSI modified profile before launch'}
  Invoke-InstalledProbe 'NFA-Hub-App.exe'
  @'
import {profileDatabase,isPlain} from './lunverre/server/storage.js';
import assert from 'node:assert/strict';
const file=process.argv[2];
assert.equal(isPlain(file),false);
const db=profileDatabase(file);
assert.equal(db.prepare('SELECT note FROM entries').get().note,'retained');
assert.equal(JSON.parse(db.prepare('SELECT payload FROM settings').get().payload).lang,'en');
assert.equal(db.prepare('SELECT hex(bytes) b FROM files').get().b,'012345');
assert.equal(db.prepare('SELECT amount FROM nfa_bonus_log').get().amount,7);
db.close();
'@ | node --input-type=module - $oldDb
  if($LASTEXITCODE){throw 'Installed upgrade did not retain the 3.1 profile'}
  $upgradedHash=(Get-FileHash $oldDb).Hash
  Invoke-PrivateInstaller /x '3.2.0'
  if((Get-FileHash $oldDb).Hash -ne $upgradedHash -or !(Test-Path -LiteralPath "$upgrade/data/lunverre.key")){throw 'Upgraded profile lost'}
  if((Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath "$base/Lunverre.exe") -or !(Test-Path -LiteralPath $db) -or (Get-FileHash $key).Hash -ne $before){throw 'Upgrade cleanup failed'}
  $results=[ordered]@{isolated=$true;from='3.1.0';to='3.2.0';clean=$true;upgraded=$true;aliases=3;uninstalled=$true;keyRetained=$true;settingsAndAttachment=$true;nfaHistory=$true;sha256=(Get-FileHash $source).Hash}
  New-Item -ItemType Directory -Force build/validation | Out-Null
  $results | ConvertTo-Json | Set-Content 'build/validation/isolated-msi.json'
  $results | ConvertTo-Json -Compress
} finally {
  $env:LUNVERRE_QA_ID=$original
  try {
    foreach($version in $codes.Keys){if($installer.ProductState($codes[$version]) -eq 5){Invoke-PrivateInstaller /x $version}}
  } finally {Pop-Location}
}
