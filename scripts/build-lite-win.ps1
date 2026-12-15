$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if ((node -p 'process.arch') -ne 'x64' -or (node -p 'process.versions.node.split(".")[0]') -ne '26') { throw 'Lite requires Node.js 26 x64' }
$root = (Get-Location).Path
$out = Join-Path $root 'dist-lite'
$app = Join-Path $out 'AutoMsg Lite'
$resources = Join-Path $app 'resources'
if (Test-Path $app) { Remove-Item $app -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $resources 'app/scripts') -Force | Out-Null
if (!(Test-Path package-lock.json)) {
  npm install --package-lock-only --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Dependency lock generation failed' }
}
node scripts/hot-package.cjs prepare lite
if ($LASTEXITCODE -ne 0) { throw 'Compatibility metadata generation failed' }
Copy-Item src (Join-Path $resources 'app/src') -Recurse
Copy-Item scripts/lite-host.cjs (Join-Path $resources 'app/scripts/')
node scripts/xray-release.cjs
if ($LASTEXITCODE -ne 0) { throw 'Xray installation failed' }
node scripts/lite-dependencies.cjs (Join-Path $resources 'app')
if ($LASTEXITCODE -ne 0) { throw 'Package manifest generation failed' }
Push-Location (Join-Path $resources 'app')
try {
  npm ci --omit=dev --no-audit --no-fund --prefer-offline
  if ($LASTEXITCODE -ne 0) { throw 'Production dependency installation failed' }
} finally { Pop-Location }
node scripts/trim-lite.cjs (Join-Path $resources 'app')
if ($LASTEXITCODE -ne 0) { throw 'Dependency resource trimming failed' }
$logo = Join-Path $resources 'AutoMsg.png'
node -e 'require("fs").writeFileSync(process.argv[1],require("./src/brand.cjs"))' $logo
if ($LASTEXITCODE -ne 0) { throw 'Logo generation failed' }
Add-Type -AssemblyName System.Drawing
$iconFile = Join-Path $resources 'AutoMsg.ico'
$bitmap = New-Object System.Drawing.Bitmap($logo)
$small = New-Object System.Drawing.Bitmap($bitmap, 32, 32)
$icon = [System.Drawing.Icon]::FromHandle($small.GetHicon())
$stream = [System.IO.File]::Create($iconFile)
try { $icon.Save($stream) } finally { $stream.Dispose(); $icon.Dispose(); $small.Dispose(); $bitmap.Dispose() }
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path $csc)) { throw '.NET Framework compiler missing' }
$exe = Join-Path $app 'AutoMsgLite.exe'
& $csc /nologo /target:winexe /platform:x64 /optimize+ "/win32icon:$iconFile" "/out:$exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Security.dll (Join-Path $root 'lite\windows\Program.cs')
if ($LASTEXITCODE -ne 0) { throw 'Native Windows shell compilation failed' }
$signed = $false
if ($env:WIN_CSC_LINK) {
  $pfx = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString() + '.pfx')
  $cert = $null
  try {
    [IO.File]::WriteAllBytes($pfx,[Convert]::FromBase64String($env:WIN_CSC_LINK))
    $password = if ($env:WIN_CSC_KEY_PASSWORD) { ConvertTo-SecureString $env:WIN_CSC_KEY_PASSWORD -AsPlainText -Force } else { New-Object Security.SecureString }
    $cert = Get-PfxCertificate -FilePath $pfx -Password $password
    if (!$cert.HasPrivateKey) { throw 'Windows signing certificate has no private key' }
    $signature = Set-AuthenticodeSignature -FilePath $exe -Certificate $cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
    if ($signature.Status -ne 'Valid') { throw 'Windows signature validation failed' }
    $signed = $true
  } finally {
    if ($cert) { $cert.Dispose() }
    Remove-Item $pfx -Force -ErrorAction SilentlyContinue
  }
}
if (Test-Path (Join-Path $resources 'node.exe')) { throw 'Unexpected bundled Node.js runtime' }
$p = Start-Process -FilePath $exe -ArgumentList '--self-test' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'Windows Lite packaged self-test failed' }
node scripts/package-size.cjs $app
if ($LASTEXITCODE -ne 0) { throw 'Size audit failed' }
$version = node -p 'require("./package.json").version'
$archive = Join-Path $out "AutoMsg-Lite-$version-win-x64.zip"
if (Test-Path $archive) { Remove-Item $archive -Force }
Compress-Archive -LiteralPath $app -DestinationPath $archive -CompressionLevel Optimal
$temp = Join-Path ([IO.Path]::GetTempPath()) ('automsg-lite-' + [guid]::NewGuid().ToString())
try {
  Expand-Archive -LiteralPath $archive -DestinationPath $temp
  $unpacked = Join-Path $temp 'AutoMsg Lite/AutoMsgLite.exe'
  if (Test-Path (Join-Path $temp 'AutoMsg Lite/resources/node.exe')) { throw 'Unexpected bundled Node.js in ZIP' }
  if (Test-Path (Join-Path $temp 'AutoMsg Lite/resources/xray.exe')) { throw 'Unexpected bundled Xray in ZIP' }
  if ($signed -and (Get-AuthenticodeSignature $unpacked).Status -ne 'Valid') { throw 'Extracted Windows signature invalid' }
  $p = Start-Process -FilePath $unpacked -ArgumentList '--verify-node-major 26' -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw 'Launcher did not select Node.js 26' }
  $p = Start-Process -FilePath $unpacked -ArgumentList '--self-test' -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw 'Extracted Windows ZIP startup failed' }
} finally { Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue }
if ($env:GITHUB_OUTPUT) { "signed=$($signed.ToString().ToLowerInvariant())" >> $env:GITHUB_OUTPUT }
Get-Item $archive | Select-Object Name,Length
