# Copies the page into src-tauri/web so the desktop app embeds only the app's own files.
$root = Split-Path $PSScriptRoot -Parent
$web = Join-Path $root 'src-tauri/web'
if (Test-Path $web) { Remove-Item -Recurse -Force $web }
New-Item -ItemType Directory $web | Out-Null
Copy-Item (Join-Path $root 'index.html'), (Join-Path $root 'womier.html') $web
Copy-Item (Join-Path $root 'src') (Join-Path $web 'src') -Recurse
