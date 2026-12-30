param([switch]$LocalSign,[string]$CertificateId=$env:LUNVERRE_SIGN_CERT)
$ErrorActionPreference='Stop'
if($LocalSign){
  $signer=@(Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Subject -eq 'CN=NFA Hub Local Build' -and $_.HasPrivateKey -and $_.Verify() })
  if ($signer.Count -ne 1) {throw 'Expected one trusted NFA Hub Local Build certificate for this Windows user'}
  $CertificateId=$signer[0].Thumbprint
}
if($CertificateId){
  $signTool=Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
  if(!$signTool -or $CertificateId -notmatch '^[0-9A-Fa-f]{40}$'){throw 'Missing Windows SDK signing tool or invalid certificate selection'}
}
function Set-LunverreSignature([string]$File){
  if(!$CertificateId){return}
  & $signTool.FullName sign /q /fd SHA256 /sha1 $CertificateId $File
  if($LASTEXITCODE){throw "Signing failed for $File"}
  $check=Get-AuthenticodeSignature -LiteralPath $File
  if($check.Status -ne 'Valid' -or $check.SignerCertificate.Thumbprint -ne $CertificateId){throw "Invalid signature on $File"}
}
$ProgressPreference='SilentlyContinue'
Push-Location (Join-Path $PSScriptRoot '..\..')
try {
  function Get-VerifiedTool($Name,$Url,$Digest) {
    $file="build\$Name.zip"
    if(!(Test-Path $file)){Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $file}
    if((Get-FileHash $file).Hash -ne $Digest){throw "Unexpected archive $Name"}
    if(!(Test-Path "build\$Name")){Expand-Archive -LiteralPath $file -DestinationPath "build\$Name"}
  }
  New-Item -ItemType Directory -Force build,dist | Out-Null
  Get-VerifiedTool 'webview' 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg' '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA'
  Get-VerifiedTool 'wix314' 'https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip' '6AC824E1642D6F7277D0ED7EA09411A508F6116BA6FAE0AA5F2C7DAA2FF43D31'
  $bootstrap='build\MicrosoftEdgeWebview2Setup.exe'
  if(!(Test-Path $bootstrap)){Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrap}
  $signature=Get-AuthenticodeSignature $bootstrap
  if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )O=Microsoft Corporation(,|$)'){throw 'Invalid Microsoft signature'}
  $stage=Join-Path $PWD ('build\lun-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force "$stage\src","$stage\lunverre","$stage\licenses" | Out-Null
  Copy-Item src/archive.js,src/secrets.js,src/runtime.js "$stage\src"
  New-Item -ItemType Directory -Force "$stage\lunverre\server","$stage\lunverre\dist\assets" | Out-Null
  Copy-Item lunverre/package.json,lunverre/shared.js "$stage\lunverre"
  foreach($module in @('copies','data','index','library','nfa','nfa-match','nfa-account','profile','storage')){
    Copy-Item -LiteralPath "lunverre/server/$module.js" -Destination "$stage\lunverre\server"
  }
  Copy-Item lunverre/dist/index.html,lunverre/dist/mark.svg "$stage\lunverre\dist"
  $assets=Get-ChildItem -File lunverre/dist/assets
  foreach($asset in $assets){
    if($asset.Name -notmatch '^index-[a-zA-Z0-9_-]+\.(css|js)$'){throw "Unexpected UI file $($asset.Name)"}
    Copy-Item -LiteralPath $asset.FullName -Destination "$stage\lunverre\dist\assets"
  }
  Copy-Item lunverre/windows/TRANSITION.txt $stage
  $node=(Get-Command node.exe).Source
  if((& $node -p "process.versions.node") -ne '24.22.0'){throw 'Expected Node 24.22.0'}
  Copy-Item $node,$bootstrap,LICENSE,THIRD_PARTY_NOTICES.md $stage
  & $node -p "process.version" | Set-Content "$stage\node-version.txt"
  $version=& $node -v
  $licensePath="build\node-$version-LICENSE.txt"
  if(!(Test-Path $licensePath)){
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.github.com/repos/nodejs/node/contents/LICENSE?ref=$version" -Headers @{Accept='application/vnd.github.raw+json'} -OutFile $licensePath
  }
  if((Get-Content $licensePath -TotalCount 1) -notmatch 'Node.js is licensed'){throw 'Node.js license missing'}
  Copy-Item $licensePath "$stage\licenses\Node.txt"
  $wv='build\webview\lib\net462'
  Copy-Item "$wv\Microsoft.Web.WebView2.Core.dll","$wv\Microsoft.Web.WebView2.WinForms.dll",build/webview/runtimes/win-x64/native/WebView2Loader.dll $stage
  Copy-Item build/webview/LICENSE.txt,build/webview/NOTICE.txt "$stage\licenses"
  Copy-Item web/src/components/liquid-glass/LICENSE "$stage\licenses\Liquid-Glass.txt"
  $driver='better-sqlite3-multiple-ciphers'
  $lib=Join-Path $stage "node_modules\$driver"
  New-Item -ItemType Directory -Force "$lib\prebuilds" | Out-Null
  Copy-Item -Recurse -LiteralPath "node_modules\$driver\lib" -Destination $lib
  Copy-Item -LiteralPath "node_modules\$driver\package.json" -Destination $lib
  Copy-Item -LiteralPath "node_modules\$driver\prebuilds\win32-x64.node" -Destination "$lib\prebuilds"
  Copy-Item -LiteralPath "node_modules\$driver\LICENSE" -Destination "$stage\licenses\$driver.txt"
  Copy-Item -LiteralPath "node_modules\node-addon-api\LICENSE.md" -Destination "$stage\licenses\node-addon-api.txt"
  foreach($package in @('react','react-dom','scheduler','@ui-sdk/core','@ui-sdk/react','lucide-react','tailwindcss')){
    $license=Get-ChildItem "node_modules/$package/LICENSE*" | Select-Object -First 1
    if(!$license){throw "Missing license for $package"}
    Copy-Item $license.FullName "$stage\licenses\$($package.Replace('/','-')).txt"
  }
  foreach($bin in Get-ChildItem -LiteralPath $stage -File | Where-Object Extension -in '.dll','.exe'){
    if((Get-AuthenticodeSignature -LiteralPath $bin.FullName).Status -ne 'Valid'){throw "Dependency signature failed $($bin.Name)"}
  }
  $lock=Get-Content package-lock.json -Raw | ConvertFrom-Json -AsHashtable
  $deps=[ordered]@{}
  foreach($dep in @('react','react-dom','scheduler','@ui-sdk/core','@ui-sdk/react','lucide-react','tailwindcss','vite','typescript',$driver,'node-addon-api')){
    $deps[$dep]=$lock.packages["node_modules/$dep"].version
  }
  $manifest="build\lunverre-input.json"
  $sourceFiles=@(Get-ChildItem lunverre/server,lunverre/web,lunverre/windows,web/src/components/liquid-glass -Recurse -File)+@(Get-Item src/archive.js,src/secrets.js,src/runtime.js,lunverre/shared.js,lunverre/vite.config.js,lunverre/qa/browser.mjs,package-lock.json)
  $inputs=[ordered]@{}
  foreach($inputFile in $sourceFiles|Sort-Object FullName){
    $inputs[[IO.Path]::GetRelativePath($PWD.Path,$inputFile.FullName)]=(Get-FileHash -LiteralPath $inputFile.FullName).Hash
  }
  [ordered]@{Version='3.2.0';BaseRevision=(git rev-parse HEAD);Sources=$inputs;Dependencies=$deps;Node=(& $node -v);WebView2='1.0.3537.50';Wix='3.14.1';Compiler=(Get-Item "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe").VersionInfo.FileVersion;Signing=$(if($LocalSign){'local'}elseif($CertificateId){'configured'}else{'unsigned'})}|ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8 -LiteralPath $manifest
  Copy-Item $manifest "$stage\build.json"
  $hashes="$stage.hashes"
  Get-ChildItem -LiteralPath $stage -Recurse -File | Sort-Object FullName | ForEach-Object {
    (Get-FileHash -LiteralPath $_.FullName).Hash+'  '+[IO.Path]::GetRelativePath($stage,$_.FullName)
  } | Set-Content -Encoding utf8 $hashes
  & $node lunverre/windows/icon.mjs
  if($LASTEXITCODE){throw 'Icon generation failed'}
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip="$stage.zip"
  [IO.Compression.ZipFile]::CreateFromDirectory($stage,$zip)
  $exe='dist\Lunverre-3.2.0-Portable.exe'
  $msi='dist\Lunverre-3.2.0-x64.msi'
  $csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  & $csc /utf8output /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$exe" /win32manifest:lunverre\windows\application.manifest /win32icon:build\lunverre.ico "/resource:$zip,Payload" "/resource:$hashes,FileHashes" /r:System.Web.Extensions.dll /r:System.dll /r:System.Core.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "/r:$wv\Microsoft.Web.WebView2.Core.dll" "/r:$wv\Microsoft.Web.WebView2.WinForms.dll" "$PSScriptRoot\Launcher.cs" "$PSScriptRoot\Desktop.cs"
  if($LASTEXITCODE){throw 'Shell build failed'}
  Set-LunverreSignature $exe
  & $csc /utf8output /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:build\Lunverre-Compat.exe /win32manifest:lunverre\windows\application.manifest /win32icon:build\lunverre.ico /r:System.dll /r:System.Windows.Forms.dll "$PSScriptRoot\Compat.cs"
  if($LASTEXITCODE){throw 'Compatibility shortcut build failed'}
  Set-LunverreSignature 'build\Lunverre-Compat.exe'
  & build/wix314/candle.exe -arch x64 -out build/lunverre.wixobj lunverre/windows/installer.wxs
  if($LASTEXITCODE){throw 'WiX compile failed'}
  & build/wix314/light.exe -b $PWD -sice:ICE69 -sice:ICE91 -pdbout build/lunverre.wixpdb -out $msi build/lunverre.wixobj
  if($LASTEXITCODE){throw 'WiX link failed'}
  Set-LunverreSignature $msi
  Get-FileHash $exe,$msi | ForEach-Object {"$($_.Hash.ToLower())  $(Split-Path -Leaf $_.Path)"} | Set-Content dist/Lunverre-SHA256SUMS.txt -Encoding ascii
  Get-Item $exe,$msi | Select-Object Name,Length
} finally {Pop-Location}
