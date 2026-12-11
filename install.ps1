# DHV team kit for Claude: installer for Windows.
# Run it in Windows PowerShell with this one line, or ask Claude to install the kit from the guide:
#   irm https://raw.githubusercontent.com/DHV-med/claude-starter-kit-test/main/install.ps1 | iex
# Running the same line again updates the kit. It needs no Git and no administrator rights: the kit is
# downloaded as a zip into your own user folder and added to Claude Code from there.
#
# Maintainer notes
# - Keep this file ASCII: Windows PowerShell 5.1 can misread anything else.
# - It runs inside the person's own window (irm | iex), so it never calls `exit` (that would close the
#   window before they read the result); the whole body is one script block that returns early instead.
# - For tests only: DHV_KIT_SOURCE = a local zip to install instead of the GitHub download;
#   DHV_KIT_TEST = 1 skips the Python install and the Claude restart (tests-live/nogit-install-test.ps1).
# - Run from a Claude chat (Claude Code sets CLAUDECODE=1 in its shells), it never restarts Claude: that would
#   close the very chat running it, and Read-Host gets no answer there, so it would have restarted at once.
& {
    $ErrorActionPreference = 'Continue'
    $ProgressPreference = 'SilentlyContinue'      # the progress bar makes downloads far slower in PowerShell 5.1
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
    $zipUrl = 'https://github.com/DHV-med/claude-starter-kit-test/archive/refs/heads/main.zip'
    $kitDir = Join-Path $env:USERPROFILE '.claude\dhv-kit'
    $test = ($env:DHV_KIT_TEST -eq '1')
    $inChat = ($env:CLAUDECODE -eq '1')

    function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }
    function Fail([string]$text) {
        Say ''
        Say "STOPPED: $text" 'Red'
        Say 'If it happens again, send a screenshot of this window to Dan Ofek.' 'Red'
        Say ''
    }
    # Runs claude.exe and returns its exit code and text. Native stderr is turned into plain text here,
    # so nothing red and confusing is printed in the person's window.
    function Claude([string[]]$argv) {
        $lines = & $claude @argv 2>&1 | ForEach-Object { "$_" }
        [pscustomobject]@{ Code = $LASTEXITCODE; Text = ($lines -join "`n") }
    }

    Say ''
    Say 'Installing the DHV team kit for Claude. This takes about a minute.' 'Cyan'
    Say ''

    # 1. Claude Code: the copy the Claude app downloaded for its Code tab, else one on PATH. The app keeps it
    #    in Claude-Data when signed in to claude.ai, and in Claude-3p when it runs through the company gateway
    #    (a gateway-only PC has no Claude-Data folder at all).
    $claude = Get-ChildItem "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe",
                            "$env:LOCALAPPDATA\Claude-3p\claude-code\*\*\claude.exe" -ErrorAction SilentlyContinue |
              Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
    if (-not $claude) {
        $cmd = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { $claude = $cmd.Source }
    }
    if (-not $claude) {
        $p = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
        if (Test-Path $p) { $claude = $p }
    }
    if (-not $claude) {
        Fail 'Claude Code was not found on this computer. Open the Claude app, click the Code tab once and wait until it loads. Then run the same line again.'
        return
    }
    Say '[1/5] Found Claude Code.'

    # Tool builders may have a different plugin source under the same name (the team's private one).
    # The kit replaces only its own: an old GitHub install of this repo, or this folder. Anything else
    # stops here, before anything is changed.
    $known = Join-Path $env:USERPROFILE '.claude\plugins\known_marketplaces.json'
    if (Test-Path $known) {
        try { $entry = (Get-Content -Raw -Encoding UTF8 $known | ConvertFrom-Json).'dhv-med' } catch { $entry = $null }
        if ($entry -and $entry.source) {
            $s = $entry.source
            $where = (@($s.repo, $s.url, $s.path) | Where-Object { $_ }) -join ' '
            $ours = ($where -match 'claude-starter-kit') -or ($s.path -and ($s.path.TrimEnd('\') -ieq $kitDir))
            if (-not $ours) {
                Fail "This computer already has a different DHV plugin source ($where). Nothing was changed. Tell Dan Ofek before installing the kit here."
                return
            }
        }
    }

    # 2. Download the kit as a zip (no Git needed) and unpack it in a temporary folder.
    $work = Join-Path $env:TEMP ('dhv-kit-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Force $work | Out-Null
    $zip = Join-Path $work 'kit.zip'
    try {
        if ($env:DHV_KIT_SOURCE) { Copy-Item $env:DHV_KIT_SOURCE $zip -ErrorAction Stop }
        else { Invoke-WebRequest -UseBasicParsing $zipUrl -OutFile $zip -ErrorAction Stop }
        Expand-Archive $zip -DestinationPath (Join-Path $work 'unz') -Force -ErrorAction Stop
    } catch {
        Fail ('The kit could not be downloaded from GitHub (' + $_.Exception.Message + '). Check that the internet works, then run the same line again.')
        return
    }
    $root = Get-ChildItem (Join-Path $work 'unz') -Directory | Select-Object -First 1 -ExpandProperty FullName
    if (-not $root -or -not (Test-Path (Join-Path $root '.claude-plugin\marketplace.json'))) {
        Fail 'The download does not look like the kit.'
        return
    }
    Say '[2/5] Downloaded the kit.'

    # 3. Put it in a fixed folder (the old copy is swapped out whole), then add it to Claude Code.
    $new = "$kitDir.new"
    $old = "$kitDir.old"
    Remove-Item -Recurse -Force $new, $old -ErrorAction SilentlyContinue
    try {
        New-Item -ItemType Directory -Force (Split-Path $kitDir) | Out-Null
        Copy-Item $root $new -Recurse -ErrorAction Stop
        if (Test-Path $kitDir) { Move-Item $kitDir $old -ErrorAction Stop }
        Move-Item $new $kitDir -ErrorAction Stop
    } catch {
        if (-not (Test-Path $kitDir) -and (Test-Path $old)) { Move-Item $old $kitDir -ErrorAction SilentlyContinue }
        Fail 'The kit folder is in use. Close the Claude app completely, then run the same line again.'
        return
    }
    Remove-Item -Recurse -Force $old, $work -ErrorAction SilentlyContinue

    # Claude Code's settings file is changed below (by Claude Code itself, then by step 4): keep the person's
    # own copy from before the kit's first install, never overwritten.
    $settingsPath = Join-Path $env:USERPROFILE '.claude\settings.json'
    $backup = "$settingsPath.before-dhv-kit"
    if ((Test-Path $settingsPath) -and -not (Test-Path $backup)) { Copy-Item $settingsPath $backup -ErrorAction SilentlyContinue }

    # An earlier install (from GitHub, which needed Git) used the same name; replace it with this folder.
    Claude @('plugin', 'marketplace', 'remove', 'dhv-med') | Out-Null
    $r = Claude @('plugin', 'marketplace', 'add', $kitDir)
    if ($r.Code -ne 0) { Fail ("Claude Code could not add the kit: " + $r.Text); return }
    foreach ($plugin in 'dhv-team', 'dhv-band') {
        $r = Claude @('plugin', 'install', "$plugin@dhv-med")
        if ($r.Code -ne 0) { Fail ("Claude Code could not install ${plugin}: " + $r.Text); return }
    }
    # Done only when Claude Code itself lists both plugins as installed and enabled.
    $list = (Claude @('plugin', 'list')).Text
    $version = ''
    foreach ($plugin in 'dhv-team', 'dhv-band') {
        $block = [regex]::Match($list, "(?s)$plugin@dhv-med.*?(?=\n\s*\n|\z)").Value
        if (-not $block -or $block -notmatch 'enabled') { Fail "$plugin is not showing as installed and enabled in Claude Code."; return }
        if ($plugin -eq 'dhv-team' -and $block -match 'Version:\s*([\d.]+)') { $version = $Matches[1] }
    }
    Say '[3/5] Installed the kit in Claude Code.'

    # 4. The kit's defaults, in Claude Code's own settings file (the Code tab reads it, through the gateway
    #    too). Each is written only where the file has no value of its own, so running the line again never
    #    undoes a choice the person made. Why each one (docs/decisions/2026-12.md in the kit's project):
    #    - model sonnet: new chats opened on Opus, which uses up the limit much faster (session 1, 30.11).
    #      On gateway seats the company's model list may still decide the starting model.
    #    - CLAUDE_CODE_SUBAGENT_MODEL sonnet: Claude's helpers otherwise take the chat's model, Opus included.
    #    - autoCompactWindow 300000: Claude summarises a long chat at about 267k (the window less its 33k
    #      buffer) instead of near 1M. Well above the kit's own stop (200k), so the stop comes first; it matters
    #      where the stop is off (no Python). The row's "chat N%" then counts against 300k, not 1M.
    #    - CLAUDE_CODE_DISABLE_FAST_MODE: fast mode uses up the limit far faster per message.
    #    - cleanupPeriodDays 60: Claude Code deletes a saved chat 30 days after its last activity by default,
    #      so a project that waits a month on a client loses what no summary caught. The extra month costs
    #      little disk (a heavy user's busiest month of chats: about 2 GB, on this PC only).
    # A file this step cannot read is left exactly as it was (the copy from step 3 is there either way).
    try {
        $s = $null
        if (Test-Path $settingsPath) {
            $raw = [IO.File]::ReadAllText($settingsPath)
            if ($raw.Trim()) { $s = $raw | ConvertFrom-Json -ErrorAction Stop }
        }
        if ($null -eq $s) { $s = New-Object psobject }
        if ($s -isnot [Management.Automation.PSCustomObject]) { throw 'the file is not a settings object' }
        $added = @()
        $ownModel = ($null -ne $s.PSObject.Properties['model'])
        if (-not $ownModel) { $s | Add-Member -NotePropertyName model -NotePropertyValue 'sonnet'; $added += 'model' }
        if ($null -eq $s.PSObject.Properties['autoCompactWindow']) {
            $s | Add-Member -NotePropertyName autoCompactWindow -NotePropertyValue 300000; $added += 'autoCompactWindow'
        }
        if ($null -eq $s.PSObject.Properties['cleanupPeriodDays']) {
            $s | Add-Member -NotePropertyName cleanupPeriodDays -NotePropertyValue 60; $added += 'cleanupPeriodDays'
        }
        if ($null -eq $s.PSObject.Properties['env']) { $s | Add-Member -NotePropertyName env -NotePropertyValue (New-Object psobject) }
        if ($s.env -is [Management.Automation.PSCustomObject]) {
            foreach ($pair in @(, @('CLAUDE_CODE_SUBAGENT_MODEL', 'sonnet')) + @(, @('CLAUDE_CODE_DISABLE_FAST_MODE', '1'))) {
                if ($null -eq $s.env.PSObject.Properties[$pair[0]]) {
                    $s.env | Add-Member -NotePropertyName $pair[0] -NotePropertyValue $pair[1]; $added += $pair[0]
                }
            }
        }
        if ($added.Count) {
            New-Item -ItemType Directory -Force (Split-Path $settingsPath) | Out-Null
            # UTF-8 without the byte-order mark Windows PowerShell adds by default.
            [IO.File]::WriteAllText($settingsPath, ($s | ConvertTo-Json -Depth 100), (New-Object Text.UTF8Encoding $false))
        }
        if (-not $added.Count) { Say '[4/5] The kit''s defaults are already set.' }
        elseif ($ownModel) { Say '[4/5] Set the kit''s defaults (your own choice of model is kept).' }
        else { Say '[4/5] Set the kit''s defaults.' }
    } catch {
        Say '[4/5] The kit''s defaults could not be set; your Claude settings were left as they were. The kit works without them.' 'Yellow'
    }

    # 5. Python runs the kit's automatic stop. Without it the kit still works, minus that stop.
    $py = $null
    foreach ($name in 'python', 'py') {
        if (-not (Get-Command $name -CommandType Application -ErrorAction SilentlyContinue)) { continue }
        $v = (& $name --version 2>&1 | ForEach-Object { "$_" }) -join ' '
        if ($LASTEXITCODE -eq 0 -and $v -match 'Python 3') { $py = $v; break }
    }
    if ($py) {
        Say '[5/5] Python is already installed.'
    } elseif ($test) {
        Say '[5/5] Python is missing (test run: not installing it).'
    } elseif (Get-Command winget -ErrorAction SilentlyContinue) {
        Say '[5/5] Installing Python for your user only (the kit needs it for its automatic stop)...'
        & winget install -e --id Python.Python.3.13 --scope user --source winget --silent --accept-package-agreements --accept-source-agreements | Out-Null
        if ($LASTEXITCODE -eq 0) { Say '      Python installed.' }
        else { Say '      Python could not be installed. The kit works, but its automatic stop stays off. Tell Dan Ofek.' 'Yellow' }
    } else {
        Say '[5/5] Python is missing. The kit works, but its automatic stop stays off. Tell Dan Ofek.' 'Yellow'
    }

    Say ''
    Say ("Done. The DHV team kit is installed" + $(if ($version) { " (version $version)." } else { '.' })) 'Green'
    Say ''

    # Claude loads the kit when it starts, so restart it (the app; Code tab chats are kept).
    $appPaths = '*\WindowsApps\Claude_*\Claude.exe', '*\AnthropicClaude\app-*\claude.exe', '*\Claude-Data\*\claude-code\*',
                '*\Claude-3p\claude-code\*'
    $running = @(Get-Process -Name claude -ErrorAction SilentlyContinue | Where-Object {
        $path = $_.Path; $path -and @($appPaths | Where-Object { $path -like $_ }).Count })
    $start = Get-StartApps -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Claude' } | Select-Object -First 1
    if ($test) {
        Say ("(test run: Claude is " + $(if ($running.Count) { 'running' } else { 'not running' }) + "; not restarting it)")
        return
    }
    if ($inChat) {
        Say 'To finish: close Claude completely and open it again (your chats are kept).' 'Cyan'
        Say 'Then open the Code tab and start a new chat: a new row appears above the box where you type.' 'Cyan'
        Say ''
        return
    }
    if ($running.Count) {
        Say 'Claude has to restart to load the kit. Your chats are kept.' 'Cyan'
        $answer = Read-Host 'Press Enter to restart Claude now (or type N and press Enter to do it yourself later)'
        if ($answer -match '^\s*[nN]') {
            Say 'Close Claude completely and open it again before you use the kit.'
            return
        }
        $running | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 3
    }
    if ($start) {
        Start-Process ("shell:AppsFolder\" + $start.AppID)
        Say 'Claude is opening.'
    } else {
        Say 'Open Claude from the Start menu.'
    }
    Say 'In Claude, open the Code tab and start a new chat: a new row appears above the box where you type.' 'Cyan'
    Say 'You can close this window.'
    Say ''
}
