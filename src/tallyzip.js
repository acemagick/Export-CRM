// The zip that is given to the person who looks after Tally.
const TALLY_PS = String.raw`# Tally link: carries messages between the CRM (internet) and Tally (this computer).
# It connects outwards only. Nothing on this computer is opened to the internet.
param([switch]$Check, [string]$Folder = '')
$ErrorActionPreference = 'Stop'
if (-not $Folder) { $Folder = Split-Path -Parent $MyInvocation.MyCommand.Path }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
[Net.ServicePointManager]::Expect100Continue = $false
[xml]$conf = Get-Content (Join-Path $Folder 'crm-connection.xml')
$crm = $conf.CRMCONNECTION.ADDRESS.Trim().TrimEnd('/'); $key = $conf.CRMCONNECTION.KEY.Trim(); $tally = $conf.CRMCONNECTION.TALLY.Trim()
$logFile = Join-Path $Folder 'tally-link.log'; $stopFile = Join-Path $Folder 'stop'

function Write-Log([string]$text) {
  if ($Check) { Write-Host $text; return }
  try { if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 1000000) { Move-Item $logFile ($logFile + '.old') -Force }
    Add-Content -Path $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $text) } catch { }
}
function Send-Data([string]$url, [byte[]]$body, [hashtable]$headers, [int]$seconds, [bool]$local) {
  $r = [Net.HttpWebRequest]::Create($url); $r.Method = 'POST'; $r.ContentType = 'text/xml; charset=utf-8'; $r.Timeout = $seconds * 1000; $r.ReadWriteTimeout = $seconds * 1000
  if ($local) { $r.Proxy = $null; $r.KeepAlive = $false }
  foreach ($h in $headers.Keys) { $r.Headers.Add($h, [string]$headers[$h]) }
  $r.ContentLength = $body.Length; $s = $r.GetRequestStream(); $s.Write($body, 0, $body.Length); $s.Close()
  try { $a = $r.GetResponse() } catch { $w = $_.Exception; while ($w -and -not ($w -is [Net.WebException])) { $w = $w.InnerException }; if ($w -and $w.Response) { $a = $w.Response } else { throw } }
  $m = New-Object IO.MemoryStream; $in = $a.GetResponseStream(); $in.CopyTo($m); $out = @{ Code = [int]$a.StatusCode; Bytes = $m.ToArray(); Job = $a.Headers['x-crm-job']; Wait = $a.Headers['x-crm-wait'] }
  $a.Close(); return $out
}
$empty = New-Object byte[] 0

if ($Check) {
  $good = $true
  try { $x = Send-Data ($crm + '/tally/next?check=1') $empty @{ 'x-crm-key' = $key } 30 $false
    if ($x.Code -eq 401) { Write-Host '[X] CRM: this key is no longer valid. Download the zip again from the CRM.'; $good = $false } elseif ($x.Code -ge 400) { Write-Host ('[X] CRM: ' + [Text.Encoding]::UTF8.GetString($x.Bytes)); $good = $false } else { Write-Host '[OK] CRM is reachable and the key is valid.' }
  } catch { Write-Host ('[X] CRM cannot be reached. Check the internet or the firewall. ' + $_.Exception.Message); $good = $false }
  try { $x = Send-Data $tally ([Text.Encoding]::ASCII.GetBytes('<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>CRM Companies</ID></HEADER><BODY><DESC><TDL><TDLMESSAGE><COLLECTION NAME="CRM Companies"><TYPE>Company</TYPE><FETCH>Name</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>')) @{} 20 $true; Write-Host ('[OK] Tally answers at ' + $tally) }
  catch { Write-Host ('[X] Tally does not answer at ' + $tally + '. Open Tally, open the company, and turn on the setting in step 1 of READ-ME-FIRST.txt.'); $good = $false }
  if ($good) { exit 0 } else { exit 1 }
}

$made = $false; $lock = New-Object Threading.Mutex($true, 'CrmTallyLink', [ref]$made)
if (-not $made) { exit 0 }
if (Test-Path $stopFile) { Remove-Item $stopFile -Force }
Write-Log 'Link started'; $lastError = ''
while (-not (Test-Path $stopFile)) {
  $wait = 1
  try {
    $next = Send-Data ($crm + '/tally/next') $empty @{ 'x-crm-key' = $key } 60 $false
    if ($next.Code -eq 401) { Write-Log 'The CRM says this key is no longer valid. Download the zip again from the CRM.'; $wait = 600 }
    elseif ($next.Code -ge 400) { $wait = 30 }
    elseif (-not $next.Job) { $wait = [int]('0' + $next.Wait) }
    else {
      $answer = $null
      try { $answer = Send-Data $tally $next.Bytes @{} 110 $true } catch { }
      $h = @{ 'x-crm-key' = $key; 'x-crm-job' = $next.Job }
      if ($answer) { [void](Send-Data ($crm + '/tally/done') $answer.Bytes $h 60 $false) }
      else { $h['x-tally'] = 'offline'; [void](Send-Data ($crm + '/tally/done') $empty $h 60 $false); $wait = 20; if ($lastError -ne 'tally') { Write-Log 'Tally does not answer. Trying again until it is open.' }; $lastError = 'tally' }
      if ($answer -and $lastError) { Write-Log 'Working again'; $lastError = '' }
    }
  } catch { if ($lastError -ne $_.Exception.Message) { $lastError = $_.Exception.Message; Write-Log ('Trying again: ' + $lastError) }; $wait = 20 }
  if ($wait -gt 0) { for ($i = 0; $i -lt $wait -and -not (Test-Path $stopFile); $i++) { Start-Sleep -Seconds 1 } }
}
Write-Log 'Link stopped'; $lock.ReleaseMutex()
`;
const TALLY_START = `@echo off
title CRM - Tally link
cd /d "%~dp0"
if not exist "tally-link.ps1" goto unzip
if not exist "crm-connection.xml" goto unzip
echo.
echo  Checking the CRM and Tally...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tally-link.ps1" -Check -Folder "%~dp0."
if errorlevel 1 goto failed
set "HOME_DIR=%LOCALAPPDATA%\\CrmTallyLink"
if not exist "%HOME_DIR%" mkdir "%HOME_DIR%"
echo stop> "%HOME_DIR%\\stop"
timeout /t 4 /nobreak >nul
copy /y "tally-link.ps1" "%HOME_DIR%\\" >nul
copy /y "crm-connection.xml" "%HOME_DIR%\\" >nul
del "%HOME_DIR%\\stop" >nul 2>nul
set "AUTO=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\CRM-Tally-Link.cmd"
> "%AUTO%" echo @start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%%LOCALAPPDATA%%\\CrmTallyLink\\tally-link.ps1"
call "%AUTO%"
echo.
echo  Done. The link is running, and starts by itself when this user signs in to Windows.
echo  Now go back to the CRM: Integrations, Tally.
echo.
pause
exit /b 0
:failed
echo.
echo  Not connected yet. Correct the line marked [X] and open this file again.
echo.
pause
exit /b 1
:unzip
echo.
echo  Please extract the zip first: right-click the zip, choose "Extract All", then open this file again.
echo.
pause
exit /b 1
`;
const TALLY_STOP = `@echo off
title CRM - Tally link
del "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\CRM-Tally-Link.cmd" >nul 2>nul
if exist "%LOCALAPPDATA%\\CrmTallyLink" echo stop> "%LOCALAPPDATA%\\CrmTallyLink\\stop"
timeout /t 5 /nobreak >nul
del "%LOCALAPPDATA%\\CrmTallyLink\\crm-connection.xml" >nul 2>nul
echo.
echo  The link is stopped and removed. Nothing in Tally was changed.
echo.
pause
`;
const tallyReadMe = (site, demo) => `CRM - TALLY LINK${demo ? '   (DEMO FILE: it does not connect to a real CRM)' : ''}
${'='.repeat(60)}
For the person who looks after Tally. It takes about 5 minutes.
Do the first test on a COPY of the company, not on the real accounts.

This link sends paid invoices, PIs, purchases and expenses from the CRM to Tally,
and brings new entries from Tally to the CRM. It uses Tally's own XML
connection on this computer.

STEP 1 - In TallyPrime, turn on the connection
  F1 (Help) > Settings > Connectivity > Client/Server configuration
    TallyPrime acts as : Both
    Port               : 9000
  Save, restart Tally, and open the company.
  In some versions this is under F1 (Help) > Settings > Advanced
  Configuration, or Exchange > Data Synchronization > Configure.

STEP 2 - Extract this zip
  Right-click the zip > Extract All.

STEP 3 - Open "1-Start-Tally-Link.cmd"
  If Windows shows "Windows protected your PC", choose More info > Run anyway.
  It checks the CRM and Tally first. Every line must show [OK].
  No program is installed and no administrator password is needed.

STEP 4 - In the CRM (${site}), open Integrations > Tally
  Choose the company and the ledgers, then press "Start syncing".

GOOD TO KNOW
  - The link works while this computer is on, this Windows user is signed
    in, and Tally is open with the company. Otherwise entries wait safely
    in the CRM and are sent later.
  - Port 9000 must NOT be opened to the internet. It is not needed.
  - "crm-connection.xml" holds the secret key. Do not share it. If it is
    lost, press "New key" in the CRM; the old key stops working at once.
  - To remove the link, open "2-Stop-Tally-Link.cmd".
  - Messages are written in %LOCALAPPDATA%\\CrmTallyLink\\tally-link.log
`;
const tallyFiles = (address, key, demo) => [
  ['READ-ME-FIRST.txt', tallyReadMe(address, demo)], ['1-Start-Tally-Link.cmd', TALLY_START], ['2-Stop-Tally-Link.cmd', TALLY_STOP], ['tally-link.ps1', TALLY_PS],
  ['crm-connection.xml', `<?xml version="1.0" encoding="utf-8"?>\n<!-- The connection between the CRM and Tally. Keep this file private: it holds the key. -->\n<CRMCONNECTION>\n  <ADDRESS>${tx(address)}</ADDRESS>\n  <KEY>${key}</KEY>\n  <TALLY>http://localhost:9000</TALLY>\n</CRMCONNECTION>\n`]
].map(([name, text]) => [name, text.replace(/\r?\n/g, '\r\n')]);

// A plain zip file, without compression
function makeZip(files, when = new Date()) {
  const enc = new TextEncoder(), table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = b => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(), parts = [], list = []; let at = 0;
  const pack = nums => { const v = new DataView(new ArrayBuffer(nums.reduce((s, n) => s + n[1], 0))); let p = 0; nums.forEach(([x, size]) => { if (size === 2) v.setUint16(p, x, true); else v.setUint32(p, x, true); p += size; }); return new Uint8Array(v.buffer); };
  files.forEach(([name, text]) => { const n = enc.encode(name), d = enc.encode(text), same = [[20, 2], [0x800, 2], [0, 2], [time, 2], [date, 2], [crc(d), 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]], head = pack([[0x04034b50, 4], ...same]); parts.push(head, n, d); list.push(pack([[0x02014b50, 4], [20, 2], ...same, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), n); at += head.length + n.length + d.length; });
  const size = list.reduce((s, p) => s + p.length, 0); return new Blob([...parts, ...list, pack([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2]])], { type: 'application/zip' });
}
