# DHV team kit for Claude: installer for Windows.
# Run it in Windows PowerShell with this one line, or ask Claude to install the kit from the guide:
#   irm https://raw.githubusercontent.com/DHV-med/claude-starter-kit-test/main/install.ps1 | iex
# Running the same line again updates the kit. It needs no Git and no administrator rights: the kit is
# downloaded as a zip into your own user folder and added to Claude Code from there.
#
# Only some parts (for people outside DHV): set DHV_KIT_PICK first, names separated by commas, e.g.
#   $env:DHV_KIT_PICK = 'row, qa, bulletproof'; irm https://raw.githubusercontent.com/DHV-med/claude-starter-kit-test/main/install.ps1 | iex
# "row" is the row above the prompt (dhv-band); the other names are the kit's commands, as listed in
# .claude-plugin/marketplace.json (dhv-team, the DHV team part, is not a pick). Parts picked before stay
# installed. A pick writes none of the DHV settings defaults and needs no Python. The plain line on a PC
# that has picked parts updates those parts; DHV_KIT_PICK = all installs the full DHV kit there instead.
# DHV_KIT_LANGUAGE = en or he sets the row's language; without it the row speaks Hebrew.
# The public parts repo's copy of this file has $partsOnly = $true (see below): there the plain line on a PC
# with no parts installs nothing and shows the parts beside what the PC already has, DHV_KIT_PICK = look
# shows that again later, and DHV_KIT_PICK = all means every part, never the DHV team part.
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
    # Picked parts (see the top). None given and none picked before: the full DHV install, exactly as before.
    # None given but parts picked before: an update of those parts. "all": the full kit in their place.
    $pick = @()
    if ($env:DHV_KIT_PICK) {
        $pick = @($env:DHV_KIT_PICK -split '[,;\s]+' | ForEach-Object { $_.Trim().TrimStart('/').ToLower() } |
                  Where-Object { $_ } | ForEach-Object { if ($_ -eq 'row') { 'dhv-band' } else { $_ } } | Select-Object -Unique)
    }
    # The parts an earlier pick installed, as it wrote them into dhv-kit.json (none on a full install).
    $listed = @()
    $kitSettings = Join-Path $env:USERPROFILE '.claude\dhv-kit.json'
    if (Test-Path $kitSettings) {
        try { $listed = @((Get-Content -Raw -Encoding UTF8 $kitSettings -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop).pieces | ForEach-Object { "$_".ToLower() } | Where-Object { $_ }) }
        catch { $listed = @() }
    }
    # The parts repo's switch. The publish step sets it to $true in that repo's copy (publish_test.py
    # --parts-only, which refuses unless it finds this line exactly once); never change it by hand.
    $partsOnly = $false
    $full = ($pick.Count -eq 1 -and $pick[0] -eq 'all')
    $look = ($partsOnly -and $pick.Count -eq 1 -and $pick[0] -eq 'look')
    $foreign = $false
    $every = ($partsOnly -and $full)          # the parts repo: "all" is every part, never the DHV team part
    if ($every) { $full = $false }
    $updating = $false
    if ($full -or $look -or $every) { $pick = @() }
    elseif (-not $pick.Count -and $listed.Count) { $pick = $listed; $updating = $true }
    # The parts repo, nothing named and nothing here yet: look and suggest, install nothing.
    if ($partsOnly -and -not $every -and -not $pick.Count) { $look = $true }
    $picking = ($pick.Count -gt 0) -or $every
    $language = "$env:DHV_KIT_LANGUAGE".Trim().ToLower()
    $lineUrl = 'https://raw.githubusercontent.com/DHV-med/claude-starter-kit-test/main/install.ps1'
    $whoToTell = $(if ($partsOnly) { "the kit's page, https://github.com/DHV-med/claude-starter-kit-test/issues" }
                   elseif ($picking) { 'the person who shared the kit with you' } else { 'Dan Ofek' })

    function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }
    function Fail([string]$text) {
        Say ''
        Say "STOPPED: $text" 'Red'
        Say "If it happens again, send a screenshot of this window to $whoToTell." 'Red'
        Say ''
    }
    # Runs claude.exe and returns its exit code and text. Native stderr is turned into plain text here,
    # so nothing red and confusing is printed in the person's window.
    function Claude([string[]]$argv) {
        $lines = & $claude @argv 2>&1 | ForEach-Object { "$_" }
        [pscustomobject]@{ Code = $LASTEXITCODE; Text = ($lines -join "`n") }
    }

    Say ''
    if ($look) { Say 'Looking at the kit''s parts and at what this computer already has. Nothing is installed or changed.' 'Cyan' }
    elseif ($every) { Say 'Installing every part of the kit for Claude. This takes about a minute.' 'Cyan' }
    elseif ($updating) { Say ('Updating the parts of the DHV kit on this computer: ' + ($pick -join ', ') + '. This takes about a minute.') 'Cyan' }
    elseif ($picking) { Say ('Installing parts of the DHV kit for Claude: ' + ($pick -join ', ') + '. This takes about a minute.') 'Cyan' }
    else { Say 'Installing the DHV team kit for Claude. This takes about a minute.' 'Cyan' }
    Say ''
    if ($language -and $language -notin 'en', 'he') { Fail "DHV_KIT_LANGUAGE is '$language'; it can be en or he. Nothing was changed."; return }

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
    if (-not $look) { Say '[1/5] Found Claude Code.' }
    # The parts repo on a PC that has the full DHV kit: every part is already there inside the team part, and a
    # pick would swap the kit's folder for one without it. Stop before anything is read or changed.
    if ($partsOnly) {
        $hasTeam = $false
        try { $hasTeam = ($null -ne ([IO.File]::ReadAllText((Join-Path $env:USERPROFILE '.claude\plugins\installed_plugins.json')) | ConvertFrom-Json -ErrorAction Stop).plugins.PSObject.Properties['dhv-team@dhv-med']) } catch { }
        if ($hasTeam) {
            Say 'This computer already has the full DHV kit, which includes every part. Nothing was changed.' 'Yellow'
            Say ''
            return
        }
    }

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
            # A look changes nothing, so it goes ahead and says at its end that parts cannot be installed here.
            if (-not $ours -and $look) { $foreign = $true }
            elseif (-not $ours) {
                Fail "This computer already has a different DHV plugin source ($where). Nothing was changed. Tell $whoToTell before installing the kit here."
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
    # The look (parts repo only): the parts beside what this PC already has, and a ready line. It reads NAMES
    # only (folder and file names, hook event names, whether a status line is set), never a file's text beyond
    # settings.json's key names, prints no paths or hook commands, and changes nothing on the PC.
    if ($look) {
        try { $parts = @((Get-Content -Raw -Encoding UTF8 (Join-Path $root '.claude-plugin\marketplace.json') | ConvertFrom-Json).plugins | Where-Object { $_.name -ne 'dhv-team' }) }
        catch { $parts = @() }
        Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
        if (-not $parts.Count) { Fail 'The kit''s list of parts could not be read. Nothing was changed.'; return }
        $cdir = Join-Path $env:USERPROFILE '.claude'
        $own = @{}                               # a name -> where the person has it
        function Own([string]$name, [string]$where) {
            $key = $name.ToLower()
            if (-not $own.ContainsKey($key)) { $own[$key] = @() }
            if ($own[$key] -notcontains $where) { $own[$key] += $where }
        }
        Get-ChildItem (Join-Path $cdir 'skills') -Directory -ErrorAction SilentlyContinue | ForEach-Object { Own $_.Name 'a skill of yours' }
        Get-ChildItem (Join-Path $cdir 'commands') -Filter *.md -Recurse -ErrorAction SilentlyContinue | ForEach-Object { Own $_.BaseName 'a command of yours' }
        # Skills, commands and a start hook inside the plugins Claude Code lists as installed (its own list, so a
        # removed plugin's leftover folder is not counted). The kit's own plugins are skipped.
        $pluginStart = @()
        try {
            $installed = ([IO.File]::ReadAllText((Join-Path $cdir 'plugins\installed_plugins.json')) | ConvertFrom-Json -ErrorAction Stop).plugins
            foreach ($prop in $installed.PSObject.Properties) {
                $pluginName, $source = $prop.Name -split '@', 2
                if ($source -eq 'dhv-med') { continue }
                foreach ($entry in @($prop.Value)) {
                    $path = "$($entry.installPath)"
                    if (-not $path -or -not (Test-Path -LiteralPath $path)) { continue }
                    Get-ChildItem -LiteralPath (Join-Path $path 'skills') -Directory -ErrorAction SilentlyContinue | ForEach-Object { Own $_.Name "the plugin $pluginName" }
                    Get-ChildItem -LiteralPath (Join-Path $path 'commands') -Filter *.md -ErrorAction SilentlyContinue | ForEach-Object { Own $_.BaseName "the plugin $pluginName" }
                    try {
                        $hj = [IO.File]::ReadAllText((Join-Path $path 'hooks\hooks.json')) | ConvertFrom-Json -ErrorAction Stop
                        if ($hj.hooks.PSObject.Properties['SessionStart'] -and $pluginStart -notcontains "the plugin $pluginName") { $pluginStart += "the plugin $pluginName" }
                    } catch { }
                }
            }
        } catch { }
        $events = @(); $statusLine = $false; $settingsRead = $true
        $sp = Join-Path $cdir 'settings.json'
        if (Test-Path $sp) {
            try {
                $sj = [IO.File]::ReadAllText($sp) | ConvertFrom-Json -ErrorAction Stop
                if ($sj.hooks) { $events = @($sj.hooks.PSObject.Properties | ForEach-Object { $_.Name }) }
                $statusLine = ($null -ne $sj.PSObject.Properties['statusLine'])
            } catch { $settingsRead = $false }
        }
        function Short([string]$text) {
            $cut = $text.Length
            foreach ($mark in ' - ', ': ', '; ', ' (', '? ', '. ') { $i = $text.IndexOf($mark, 20); if ($i -gt 0 -and $i -lt $cut) { $cut = $i } }
            $t = $text.Substring(0, $cut).TrimEnd('.', ' ')
            if ($t.Length -gt 76) { $t = $t.Substring(0, $t.LastIndexOf(' ', 73)) + '...' }
            return $t
        }
        Say ''
        Say 'The kit comes in parts. Each part is below, with what was found by the same name on this computer.'
        Say '(Only names were read: your skills, commands, plugins, hook events, and whether a status line is set.)'
        Say '(Skills that come from your claude.ai account are not seen here; Claude knows them and can compare.)'
        Say ''
        $free = @(); $taken = @()
        foreach ($part in $parts) {
            $name = $(if ($part.name -eq 'dhv-band') { 'row' } else { $part.name })
            if ($name.Length -gt 14) { Say ('  ' + $name) 'White'; Say ('  ' + ''.PadRight(15) + (Short "$($part.description)")) 'White' }
            else { Say ('  ' + $name.PadRight(15) + (Short "$($part.description)")) 'White' }
            $found = @($own[$name.ToLower()])
            if ($name -ne 'row' -and $found.Count -and $found[0]) {
                $taken += $name
                Say ('  ' + ''.PadRight(15) + '-> you already have "' + $name + '": ' + ($found -join ', ') + '.') 'Yellow'
            } else { $free += $name }
            if ($name -eq 'row' -and $statusLine) { Say ('  ' + ''.PadRight(15) + '-> you have a status line of your own; the row is a separate line above the prompt.') 'Yellow' }
            $starts = @($(if ($events -contains 'SessionStart') { 'your settings' }) ) + $pluginStart | Where-Object { $_ }
            if ($name -eq 'handoff' -and $starts) { Say ('  ' + ''.PadRight(15) + '-> a hook already runs when a chat starts (' + (@($starts) -join ', ') + '); this part adds one more.') 'Yellow' }
        }
        Say ''
        if (-not $settingsRead) { Say 'Your Claude settings file could not be read here, so hooks and the status line were not looked at.' 'Yellow' }
        if ($taken.Count) {
            Say ('Same name as something of yours: ' + ($taken -join ', ') + '.')
            Say ('A kit part never replaces yours: it is added beside it under its own name (/' + $taken[0] + ':' + $taken[0] + ').')
            Say 'Add one of these only if you want both.'
        } else { Say 'Nothing on this computer has the same name as a part.' }
        Say 'A part may also do what a skill of yours does under another name: compare before adding.'
        Say ''
        if ($foreign) {
            Say 'Parts cannot be installed on this computer: it has a different plugin source under the kit''s name (dhv-med).' 'Yellow'
            Say ''
            return
        }
        if ($free.Count) {
            Say $(if ($taken.Count) { 'To install the parts with no match, run:' } else { 'To install every part, run:' }) 'Cyan'
            Say ("  `$env:DHV_KIT_PICK = '" + ($free -join ', ') + "'; irm $lineUrl | iex")
            Say 'Take fewer by removing names from that line.'
            Say 'The row is in Hebrew unless the line starts with: $env:DHV_KIT_LANGUAGE = ''en'';'
        }
        Say "To see this list again later: `$env:DHV_KIT_PICK = 'look'; irm $lineUrl | iex"
        Say ''
        return
    }
    # Every picked name must be one of the kit's parts, checked before anything is changed.
    $plugins = @('dhv-team', 'dhv-band')
    if ($picking) {
        try { $offered = @((Get-Content -Raw -Encoding UTF8 (Join-Path $root '.claude-plugin\marketplace.json') | ConvertFrom-Json).plugins | ForEach-Object { $_.name }) }
        catch { $offered = @() }
        $offered = @($offered | Where-Object { $_ -ne 'dhv-team' })   # the team part comes only with the full kit
        if ($every) { $pick = $offered }
        if ($updating) { $pick = @($pick | Where-Object { $_ -in $offered }) }   # a part the kit no longer has is dropped
        $unknown = @($pick | Where-Object { $_ -notin $offered })
        if (-not $pick.Count) {
            Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
            Fail 'None of the parts installed here are in the kit any more. Nothing was changed.'
            return
        }
        if ($unknown.Count) {
            Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
            Fail ('Not a part of the kit: ' + ($unknown -join ', ') + '. Nothing was changed. The parts are: row, ' +
                  (($offered | Where-Object { $_ -ne 'dhv-band' }) -join ', ') + '.')
            return
        }
        $plugins = $pick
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

    # Parts picked on an earlier run stay: noted before the kit's shelf is swapped, installed again below.
    if ($picking) {
        try {
            $had = @((& $claude plugin list --json 2>$null | Out-String | ConvertFrom-Json) | Where-Object { $_.id -like '*@dhv-med' } |
                     ForEach-Object { $_.id -replace '@dhv-med$', '' })
        } catch { $had = @() }
        $plugins = @(@($had) + @($plugins) | Where-Object { $_ -and $_ -in $offered } | Select-Object -Unique)
    }

    # An earlier install (from GitHub, which needed Git) used the same name; replace it with this folder.
    Claude @('plugin', 'marketplace', 'remove', 'dhv-med') | Out-Null
    $r = Claude @('plugin', 'marketplace', 'add', $kitDir)
    if ($r.Code -ne 0) { Fail ("Claude Code could not add the kit: " + $r.Text); return }
    foreach ($plugin in $plugins) {
        $r = Claude @('plugin', 'install', "$plugin@dhv-med")
        if ($r.Code -ne 0) { Fail ("Claude Code could not install ${plugin}: " + $r.Text); return }
    }
    # Done only when Claude Code itself lists every plugin as installed and enabled.
    $list = (Claude @('plugin', 'list')).Text
    $version = ''
    foreach ($plugin in $plugins) {
        $block = [regex]::Match($list, "(?s)(?<![\w-])$([regex]::Escape($plugin))@dhv-med.*?(?=\n\s*\n|\z)").Value
        if (-not $block -or $block -notmatch 'enabled') { Fail "$plugin is not showing as installed and enabled in Claude Code."; return }
        if ($plugin -eq 'dhv-team' -and $block -match 'Version:\s*([\d.]+)') { $version = $Matches[1] }
    }
    Say $(if ($picking) { '[3/5] Installed in Claude Code: ' + ($plugins -join ', ') + '.' } else { '[3/5] Installed the kit in Claude Code.' })

    # A full install over picked parts: the team part has every command, so the single ones would sit twice.
    if (-not $picking -and $listed.Count) {
        foreach ($part in @($listed | Where-Object { $_ -notin 'dhv-team', 'dhv-band' })) {
            Claude @('plugin', 'uninstall', "$part@dhv-med") | Out-Null
        }
    }

    # The row reads ~/.claude/dhv-kit.json: a pick records which parts are here (the row offers what only the
    # team part makes true, such as the Start button, only with it) and the language asked for. A full install
    # drops a list an earlier pick left, so everything shows again. A file that cannot be read is left alone.
    try {
        $k = $null
        if (Test-Path $kitSettings) {
            $raw = [IO.File]::ReadAllText($kitSettings)
            if ($raw.Trim()) { $k = $raw | ConvertFrom-Json -ErrorAction Stop }
        }
        $hadFile = ($null -ne $k)
        if ($null -eq $k) { $k = New-Object psobject }
        if ($k -isnot [Management.Automation.PSCustomObject]) { throw 'not a settings object' }
        $changed = $false
        if ($picking) {
            $k.PSObject.Properties.Remove('pieces')
            $k | Add-Member -NotePropertyName pieces -NotePropertyValue @($plugins | Sort-Object)
            $changed = $true
            if ($language) {
                $k.PSObject.Properties.Remove('language')
                $k | Add-Member -NotePropertyName language -NotePropertyValue $language
            }
        } elseif ($hadFile -and $null -ne $k.PSObject.Properties['pieces']) {
            $k.PSObject.Properties.Remove('pieces')
            $changed = $true
        }
        if ($changed) {
            New-Item -ItemType Directory -Force (Split-Path $kitSettings) | Out-Null
            [IO.File]::WriteAllText($kitSettings, ($k | ConvertTo-Json -Depth 100), (New-Object Text.UTF8Encoding $false))
        }
    } catch { }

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
    if ($picking) {
        Say '[4/5] Your Claude settings were left as they are (the DHV defaults come only with the full kit).'
    } else { try {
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
    } }

    # 5. Python runs the kit's automatic stop. Without it the kit still works, minus that stop.
    $py = $null
    foreach ($name in 'python', 'py') {
        if (-not (Get-Command $name -CommandType Application -ErrorAction SilentlyContinue)) { continue }
        $v = (& $name --version 2>&1 | ForEach-Object { "$_" }) -join ' '
        if ($LASTEXITCODE -eq 0 -and $v -match 'Python 3') { $py = $v; break }
    }
    if ('dhv-team' -notin $plugins) {
        Say '[5/5] The parts you picked need no Python.'
    } elseif ($py) {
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
    if ($picking) { Say ('Done. Installed from the ' + $(if ($partsOnly) { '' } else { 'DHV ' }) + 'kit: ' + ($plugins -join ', ') + '.') 'Green' }
    else { Say ("Done. The DHV team kit is installed" + $(if ($version) { " (version $version)." } else { '.' })) 'Green' }
    $after = $(if ('dhv-band' -in $plugins) { 'a new row appears above the box where you type.' } else { 'type / to see the commands you installed.' })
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
        Say "Then open the Code tab and start a new chat: $after" 'Cyan'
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
    Say "In Claude, open the Code tab and start a new chat: $after" 'Cyan'
    Say 'You can close this window.'
    Say ''
}
