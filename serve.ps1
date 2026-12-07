# Serves this folder on http://localhost:<port>/ and opens the deck full screen.
# Windows PowerShell 5.1 or later, nothing to install. Started by "Start presentation.bat".
# Stop it by closing this window (or Ctrl+C).
param(
  [int]$Port = 8770,
  [string]$Page = 'slides/ai4hw-demos.html'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

$types = @{
  '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.csv' = 'text/csv; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'; '.md' = 'text/plain; charset=utf-8'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'; '.avif' = 'image/avif'; '.gif' = 'image/gif'; '.ico' = 'image/x-icon'
  '.mp4' = 'video/mp4'; '.webm' = 'video/webm'; '.vtt' = 'text/vtt; charset=utf-8'
  '.woff2' = 'font/woff2'; '.woff' = 'font/woff'; '.glb' = 'model/gltf-binary'; '.wasm' = 'application/wasm'
}

# find a free port, starting at $Port
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $Port = $p; break } catch { $l.Close() }
}
if (-not $listener) { Write-Host "Could not open a local port ($Port-$($Port + 19))." -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }

$url = "http://localhost:$Port/$Page"
Write-Host ''
Write-Host '  Presentation server running' -ForegroundColor Green
Write-Host "  $url"
Write-Host ''
Write-Host '  Keep this window open while presenting. Close it to stop.'
Write-Host '  F11 toggles full screen; Alt+F4 closes the presentation window.'
Write-Host ''

# open the deck full screen in a window of its own (Edge ships with Windows; Chrome is used if Edge is missing)
$profileDir = Join-Path $env:TEMP 'deck-presentation-browser'
$browserArgs = @('--new-window', '--start-fullscreen', '--no-first-run', '--no-default-browser-check',
                 '--autoplay-policy=no-user-gesture-required', "--user-data-dir=`"$profileDir`"", $url)
$candidates = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$browser = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($browser) { Start-Process -FilePath $browser -ArgumentList $browserArgs }
else { Start-Process $url; Write-Host '  Edge/Chrome not found: opened your default browser. Press F11 for full screen.' }

function Send-File($ctx, $file) {
  $res = $ctx.Response
  $ext = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
  $res.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' })
  $res.Headers.Add('Cache-Control', 'no-cache')
  $res.Headers.Add('Accept-Ranges', 'bytes')
  $fs = [System.IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
  try {
    $len = $fs.Length; $start = [int64]0; $end = $len - 1
    $range = $ctx.Request.Headers['Range']
    if ($range -and $range -match '^bytes=(\d*)-(\d*)$') {
      if ($matches[1] -ne '') {
        $start = [int64]$matches[1]
        if ($matches[2] -ne '') { $end = [Math]::Min([int64]$matches[2], $len - 1) }
        else { $end = [Math]::Min($len - 1, $start + 4MB - 1) }   # open-ended: answer in 4 MB parts, so one video never holds up the rest
      }
      elseif ($matches[2] -ne '') { $start = [Math]::Max([int64]0, $len - [int64]$matches[2]) }
      if ($start -gt $end -or $start -ge $len) {
        $res.StatusCode = 416; $res.Headers.Add('Content-Range', "bytes */$len"); return
      }
      $res.StatusCode = 206
      $res.Headers.Add('Content-Range', "bytes $start-$end/$len")
    }
    $count = $end - $start + 1
    $res.ContentLength64 = $count
    if ($ctx.Request.HttpMethod -eq 'HEAD') { return }
    [void]$fs.Seek($start, 'Begin')
    $buf = New-Object byte[] 262144
    while ($count -gt 0) {
      $n = $fs.Read($buf, 0, [int][Math]::Min($buf.Length, $count))
      if ($n -le 0) { break }
      $res.OutputStream.Write($buf, 0, $n); $count -= $n
    }
  } finally { $fs.Close() }
}

$rootFull = [System.IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  try {
    $rel = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    $full = [System.IO.Path]::GetFullPath((Join-Path $root ($rel -replace '/', '\')))
    if (Test-Path -LiteralPath $full -PathType Container) { $full = Join-Path $full 'index.html' }
    if (-not $full.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
      $ctx.Response.StatusCode = 404
    } else {
      Send-File $ctx $full
    }
  } catch {
    # the browser closed the connection mid-file (seeking in the video, changing slides): carry on
  } finally {
    try { $ctx.Response.Close() } catch {}
  }
}
