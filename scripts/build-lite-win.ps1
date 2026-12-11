$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if ((node -p 'process.arch') -ne 'x64' -or (node -p 'process.versions.node.split(".")[0]') -ne '24') { throw 'Lite requires Node.js 24 x64' }
$root = (Get-Location).Path
$out = Join-Path $root 'dist-lite'
$app = Join-Path $out 'AutoMsg Lite'
$resources = Join-Path $app 'resources'
if (Test-Path $app) { Remove-Item $app -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $resources 'app/scripts') -Force | Out-Null
node scripts/hot-package.cjs prepare lite
if ($LASTEXITCODE -ne 0) { throw 'Compatibility metadata generation failed' }
Copy-Item src (Join-Path $resources 'app/src') -Recurse
Copy-Item scripts/lite-host.cjs (Join-Path $resources 'app/scripts/')
Copy-Item (Get-Command node.exe).Source (Join-Path $resources 'node.exe')
node -e "const fs=require('node:fs'),p=require('./package.json'),d={...p.dependencies};delete d['electron-updater'];fs.writeFileSync(process.argv[1],JSON.stringify({name:'automsg-lite',version:p.version,private:true,dependencies:d}));" (Join-Path $resources 'app/package.json')
if ($LASTEXITCODE -ne 0) { throw 'Package manifest generation failed' }
Push-Location (Join-Path $resources 'app')
try {
  npm install --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Production dependency installation failed' }
} finally { Pop-Location }
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path $csc)) { throw '.NET Framework compiler missing' }
$exe = Join-Path $app 'AutoMsgLite.exe'
& $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Security.dll (Join-Path $root 'lite\windows\Program.cs')
if ($LASTEXITCODE -ne 0) { throw 'Native Windows shell compilation failed' }
$p = Start-Process -FilePath $exe -ArgumentList '--self-test' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'Windows Lite packaged self-test failed' }
node scripts/package-size.cjs $app
if ($LASTEXITCODE -ne 0) { throw 'Size audit failed' }
$version = node -p 'require("./package.json").version'
$archive = Join-Path $out "AutoMsg-Lite-$version-win-x64.zip"
if (Test-Path $archive) { Remove-Item $archive -Force }
Compress-Archive -LiteralPath $app -DestinationPath $archive -CompressionLevel Optimal
Get-Item $archive | Select-Object Name,Length
