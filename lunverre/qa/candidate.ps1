# Verify the signed release without changing the packages or publishing them.
$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..\..')
try {
  $info=Get-Content build/lunverre-input.json -Raw | ConvertFrom-Json -AsHashtable
  if ($info.Version -ne '3.0.0' -or $info.Signing -eq 'unsigned'){throw 'Signed production package required'}
  foreach($source in $info.Sources.GetEnumerator()){
    if ((Get-FileHash -LiteralPath $source.Key).Hash -ne $source.Value){throw "Source changed after packaging: $($source.Key)"}
  }
  & "$PSScriptRoot/../windows/verify.ps1" -RequireSignature -TestShortcut
  node lunverre/qa/packaged.mjs
  if($LASTEXITCODE){throw 'Migration or repair failed'}
  $qa=Get-Content build/validation/migration.json -Raw|ConvertFrom-Json
  if(!$qa.sourceUnchanged -or !$qa.retainedEdit -or !$qa.matchedUiBundle -or !$qa.attachmentVerified){throw 'Missing migration evidence'}
  if($qa.sha256 -ne (Get-FileHash dist/Lunverre-3.0.0-Portable.exe).Hash){throw 'Different package'}
  Get-Content dist/Lunverre-SHA256SUMS.txt
}finally{Pop-Location}
