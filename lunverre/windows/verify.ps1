param([switch]$RequireSignature,[switch]$TestShortcut)
$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..\..')
try {
  $qaDir=Join-Path $PWD ('build\msi-qa-'+[guid]::NewGuid().ToString('N'))
  $exe=Get-Item 'dist\Lunverre-3.2.0-Portable.exe'
  $msi=Get-Item 'dist\Lunverre-3.2.0-x64.msi'
  if ($msi.Length -gt 300MB) {throw 'MSI size'}
  foreach ($package in @($exe,$msi)) {
    $expected=(Get-FileHash -LiteralPath $package.FullName).Hash.ToLower()+'  '+$package.Name
    if ((Get-Content 'dist\Lunverre-SHA256SUMS.txt') -cnotcontains $expected) {throw 'Checksum mismatch'}
    if ($RequireSignature) {
      $signature=Get-AuthenticodeSignature -LiteralPath $package.FullName
      if($signature.Status -ne 'Valid'){throw 'Invalid signature'}
      if($signer -and $signer -ne $signature.SignerCertificate.Thumbprint){throw 'Signer mismatch'}
      $signer=$signature.SignerCertificate.Thumbprint
    }
  }
  New-Item -ItemType Directory -Path $qaDir | Out-Null
  & build/wix314/dark.exe -x "$qaDir\payload" -o "$qaDir\package.wxs" $msi.FullName
  if ($LASTEXITCODE) {throw 'MSI extraction failed'}
  $installed=Get-ChildItem "$qaDir\payload\File" -File | Where-Object Length -eq $exe.Length
  if (!$installed -or (Get-FileHash $installed.FullName).Hash -ne (Get-FileHash $exe.FullName).Hash){throw 'Executable mismatch'}
  [xml]$xml=Get-Content "$qaDir\package.wxs" -Raw
  if ($xml.Wix.Product.Version -ne '3.2.0' -or $xml.Wix.Product.Name -ne 'Lunverre'){throw 'MSI metadata'}
  if ($exe.VersionInfo.FileVersion -ne '3.2.0.0'){throw 'EXE metadata'}
  $product=$xml.Wix.Product
  if($product.UpgradeCode -ne '{0F6BD6A9-AB12-4A8B-8F8C-3B4F9E3C3D21}' -or $product.Id -eq '{7C3C5A65-6E26-4A7A-9C44-7A9F472C1E71}' -or !$product.MajorUpgrade){throw 'Upgrade identity mismatch'}
  $aliases=$xml.SelectNodes("//*[local-name()='CopyFile' and @FileId='Compat' and @DestinationDirectory='INSTALLDIR']")
  if ($aliases.Count -ne 2 -or $aliases.DestinationName -notcontains 'NFA-Hub.exe' -or $aliases.DestinationName -notcontains 'NFA-Hub-tray.exe'){throw 'Missing aliases'}
  # Verify the actual MSI sequence. WiX Dark may infer a different schedule.
  $wi=New-Object -ComObject WindowsInstaller.Installer
  $db=$wi.OpenDatabase($msi.FullName,0)
  $view=$db.OpenView('SELECT Action,Sequence FROM InstallExecuteSequence')
  $view.Execute()
  $seq=@{}
  while($row=$view.Fetch()){$seq[$row.StringData(1)]=$row.IntegerData(2)}
  $view.Close()
  if(!($seq.InstallInitialize -lt $seq.RemoveExistingProducts -and $seq.RemoveExistingProducts -lt $seq.InstallFiles -and $seq.InstallFiles -lt $seq.DuplicateFiles)){throw 'Invalid replacement sequence'}
  Copy-Item "$qaDir\payload\File\Exe" "$qaDir\Lunverre.exe"
  Copy-Item "$qaDir\payload\File\Compat" "$qaDir\NFA-Hub-App.exe"
  $shim=Get-Item "$qaDir\NFA-Hub-App.exe"
  if($shim.VersionInfo.FileVersion -ne '3.2.0.0'){throw 'Compatibility version'}
  if($RequireSignature){
    $sig=Get-AuthenticodeSignature -LiteralPath $shim.FullName
    if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $signer){throw 'Shortcut signature mismatch'}
    Write-Output 'All three signatures valid on this machine'
  }
  if($TestShortcut){
    $prev=$env:LUNVERRE_QA_ID
    try {
      $env:LUNVERRE_QA_ID=[guid]::NewGuid().ToString('N')
      $profileDir=Join-Path $env:TEMP ('Lunverre-QA-'+$env:LUNVERRE_QA_ID)
      $p=Start-Process -FilePath $shim.FullName -ArgumentList '--verify' -WindowStyle Hidden -PassThru
      if(!$p.WaitForExit(35000) -or $p.ExitCode -or (Get-Content "$profileDir\metrics.txt" -First 1) -notmatch '^open \d+$'){throw 'Shortcut launch failed'}
      $app=Get-ChildItem "$profileDir\app" -Directory | Select-Object -First 1
      foreach($file in 'build.json','LICENSE','THIRD_PARTY_NOTICES.md','licenses/Node.txt','licenses/LICENSE.txt','licenses/better-sqlite3-multiple-ciphers.txt','licenses/node-addon-api.txt','node_modules/better-sqlite3-multiple-ciphers/prebuilds/win32-x64.node','TRANSITION.txt','lunverre/dist/index.html','lunverre/server/index.js','lunverre/server/storage.js'){
        if(!(Test-Path -LiteralPath "$app\$file" -PathType Leaf)){throw "Missing $file"}
      }
      if((Get-Content "$app\build.json" -Raw|ConvertFrom-Json).Version -ne '3.2.0'){throw 'Wrong embedded build manifest'}
      if((Get-FileHash "$app\build.json").Hash -ne (Get-FileHash build/lunverre-input.json).Hash){throw 'Manifest mismatch'}
      Write-Output 'Extracted shortcut launched packaged WebView2 and manifest matched'
    } finally { $env:LUNVERRE_QA_ID=$prev }
  }
  Write-Output 'MSI and portable match. Product Lunverre 3.2.0'
} finally {Pop-Location}
