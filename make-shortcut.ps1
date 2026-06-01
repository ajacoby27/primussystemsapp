$repo = 'C:\Users\alexa\OneDrive\Desktop\Primus Systems'
$exe = Join-Path $repo 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $exe)) {
  Write-Error "Electron not found at $exe -- run 'npm install' first."
  exit 1
}
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut('C:\Users\alexa\OneDrive\Desktop\Primus.lnk')
$lnk.TargetPath = $exe
$lnk.Arguments = "`"$repo`""
$lnk.WorkingDirectory = $repo
$lnk.IconLocation = "$exe,0"
$lnk.WindowStyle = 1
$lnk.Description = 'Primus Systems'
$lnk.Save()
Write-Output 'Created Primus.lnk on Desktop -> electron.exe direct'
