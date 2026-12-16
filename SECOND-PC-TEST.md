# Second-PC test of the DHV test kit: kit 3.1.10, row 0.10.1

This file is for Claude on the test PC, as the test folder's CLAUDE.md (or pasted into a chat).

**Act on it only when the person's message starts with `kit test`, `kit test fresh`, `check`, `done` or
`restore`.** That chat is the helper chat. Every other message, in any chat in this folder, is ordinary work: do
it as usual and do not mention this file. Those other chats are the thing being tested.

Two runs, each started on its own:
- `kit test`: an **update**, the way a colleague who has the kit gets a new version (the sections below, up to
  "The fresh run").
- `kit test fresh`: a **first install**, the way a new colleague meets the kit (section "The fresh run" at the
  end). Match `kit test fresh` before `kit test`. Write the run's name at the top of `kit-test-results.md`;
  `check` and `done` follow the run named there.

## How the helper works
- The person looks and presses. You run every command and read every log; never ask them to run PowerShell or
  read a log (one exception, in `kit test` step 2).
- Each reply: the block's ticks, copied as written below, then the word to send next. Nothing else, except a
  tick that failed, in one line. Words after `check` or `done` are the person's notes on what looked wrong
  (`check 2 scrambled`): put them in the results.
- Commands are Windows PowerShell. The places:
  - the kit: `$env:USERPROFILE\.claude\dhv-kit` (versions in `plugins\dhv-team\.claude-plugin\plugin.json` and
    `plugins\dhv-band\.claude-plugin\plugin.json`)
  - the kit's settings: `$env:USERPROFILE\.claude\dhv-kit.json`
  - the row's memory: `$env:USERPROFILE\.claude\state\dhv-band-kit.json`
  - the row's log: `$env:USERPROFILE\.claude\state\dhv-band-trace.log` (one line per step: time in UTC, step name, facts
    as name=value; the newest 200 lines)
- **Every chat on the PC writes into that one log and no line names its chat.** Judge by step name, among the
  lines later than the time you noted at the end of your previous reply. Never by "the last line".
- A step can happen several times in a block (three handoffs in block 1). **One bad line fails its tick even
  when good lines of the same step are there too**: read every line of the step, not the first match.
- Keep `kit-test-results.md` in this folder and rewrite it after each word: the stage reached, then a table
  tick | pass / fail / not shown by the log | evidence (the log line, or the person's note). Versions and log
  lines only; nothing else from the settings file.
- A tick the log cannot show counts as passed when the person's notes do not mention it.
- This chat shares the folder, the log and `HANDOFF.md` with the chats under test. If a handoff happens in this
  chat (the kit's long-chat stop, say), write that in the results and do not count its lines as a tick.

## `kit test`
1. Read and report, one line each: the kit and row versions on disk (or "no kit"); from the kit's settings the
   seat (`seat`, missing = team), short answers (`short_replies`, missing = on) and whether a tour stage is done
   (`tour.done` not empty). Short answers off: say that tick 4's 🛑 line proves less on this PC.
2. Install the test kit: run `irm https://raw.githubusercontent.com/DHV-med/claude-starter-kit-test/main/install.ps1 | iex`.
   It is the person's own organisation's test copy of the kit, and run from a chat it does not restart Claude.
   If you cannot run it, show that one line for the person to run in PowerShell and wait for `kit test` again.
3. Read the versions on disk again. They must be 3.1.10 and 0.10.1, the kit's settings must hold no `pieces`
   (that list is only for picked parts and hides the row's logo and Start), and the `$zipUrl` line of the installed
   `install.ps1` (in the kit folder) must name `claude-starter-kit-test`: the Update button takes its address
   from there. Anything else: say which and stop.
4. Set the row's memory so the next chat shows the after-update box (`<before>` = the step 1 versions as
   `kit+row`, for example `3.1.8+0.8.1`; with no kit before, or the same versions, use `0.0.0+0.0.0`):

   ```powershell
   New-Item -Force -ItemType Directory "$env:USERPROFILE\.claude\state" | Out-Null; [IO.File]::WriteAllText("$env:USERPROFILE\.claude\state\dhv-band-kit.json", '{"seen":"<before>"}')
   ```

5. Note the time. Print block 1 under this line: "Quit Claude from the tray icon (Quit, not the X) and open it
   again. Do 1 to 7, then come back to this chat and send `check`. On a company-gateway seat this chat asks
   לשלוח בכל זאת when you come back after 5 minutes: press it."

### Block 1
1. The row above the prompt: the DHVmed logo first, one line, the cost reads עלות ~$ (gateway seat only),
   buttons in the regular colour.
2. Open a new chat in this folder. Under the row: a box "הערכה עודכנה לגרסה 3.1.10", words right to left, the
   arrow toward the buttons; still whole with the window at half width.
3. Press המדריך: the guide opens beside the chat, right to left, its table readable. Open another new chat: no
   box.
4. In that chat ask "create names.txt with four names": no box. Type `/handoff`: the reply ends with the 🛑
   line, then a box under the row "הצ'אט סוכם", words right to left, the long arrow in one piece; still whole
   at half width.
5. Press להישאר כאן, then send "thanks": a reply starts.
6. Press the row's סיכום: the box again. Send a message instead of pressing: the box goes, the chat carries on.
7. Type `/handoff`, press צ'אט חדש: a fresh chat opens (or `/clear` waits in the prompt box: Enter). Ask "where
   did we stop?": it answers from the notes.

## `check` (the first)
| tick | the log shows | if not |
|---|---|---|
| 1 | every `start` line reads `version=0.10.1` | another version: the old row is loaded, stop and say so |
| 2 | `kit box=true team=3.1.10 band=0.10.1` | `box=false`: taken for a first install; no `kit` line: no kit folder found, or the memory step failed |
| 3 | `kit-box gone=guide saved=true`, `guide pane=true`; no `kit box=true` after it | `pane=false`: the guide ran in the chat instead (note, not a fail); `saved=false`: the box was never drawn |
| network | `update-check ok=true waiting=false team=3.1.10 band=0.10.1` | `ok=false`: this network blocks GitHub (fail: the Update button cannot work here) |
| 4 | `handoff by=command` (or `by=skill`), `notes-write here=true`, `turn-end handoffRun=true closingLine=true`, `offer notesSaved=true`; `HANDOFF.md` in this folder saved after the noted time | any `closingLine=false` in the block: that handoff's 🛑 line was dropped (fail); `notesSaved=false`: the row did not see the notes saved; no `handoff` line: the row did not see the handoff |
| 5 | `box press=stay` | the reply starting is the person's to see |
| 6 | `handoff by=button ran=true`, a second `offer notesSaved=true`, then `box gone=next-message` | |
| 7 | `box press=new-chat`, `new-chat way=clear`, then a `start` line | `way=box` or `way=told`: the app refused, the row said what to do (note, not a fail) |

Then make the row believe a newer kit is out:

```powershell
$f = "$env:USERPROFILE\.claude\state\dhv-band-kit.json"; $j = Get-Content $f -Raw | ConvertFrom-Json; $j | Add-Member -NotePropertyName remote -NotePropertyValue ([pscustomobject]@{ team = '9.9.9'; band = '9.9.9' }) -Force; $j | Add-Member -NotePropertyName checkedAt -NotePropertyValue ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -Force; [IO.File]::WriteAllText($f, ($j | ConvertTo-Json))
```

Note the time and print block 2, then "send `check`".

### Block 2
8. Open a new chat: עדכון ערכה at the row's end, the row still one line at half width. Press it: a two-line
   install message sits in the prompt box, nothing is sent.
9. Press Enter: Claude runs the installer without refusing and says to restart. No restart needed now.

## `check` (the second)
| tick | shows | if not |
|---|---|---|
| 8 | log: `update filled=true` | `filled=false draft=true`: the prompt box was not empty; `filled=false`: no box took it |
| 9 | the kit folder was made after the noted time (`(Get-Item "$env:USERPROFILE\.claude\dhv-kit").CreationTimeUtc`: the installer replaces the folder), and the versions on disk are still 3.1.10 and 0.10.1 | an older folder: the installer did not run (fail); 3.1.7 and 0.7.4: the button installed the public kit (fail, stop) |

Then take the newer kit back, so the next chat asks GitHub again:

```powershell
$f = "$env:USERPROFILE\.claude\state\dhv-band-kit.json"; $j = Get-Content $f -Raw | ConvertFrom-Json; $j.PSObject.Properties.Remove('remote'); $j.PSObject.Properties.Remove('checkedAt'); [IO.File]::WriteAllText($f, ($j | ConvertTo-Json))
```

Note the time and print block 3, then "send `done`".

### Block 3
10. Open a new chat and wait 10 seconds: no עדכון ערכה button.

## `done`
| tick | the log shows | if not |
|---|---|---|
| 10 | a new `update-check ok=true waiting=false` after the noted time | `waiting=true`: the button stays; no line: the row did not ask |

Finish `kit-test-results.md`: the table of all ticks, and under it the log's lines since `kit test`. Reply with
the table only (tick, pass / fail, a few words) and one line saying where the file is.

## The fresh run
This PC already has the kit and the person's own settings. The fresh run puts aside only what a new colleague
would not have yet (the kit's switches and tour progress, the row's memory, the kit's defaults and its plugin
entries in Claude Code's settings, the about-me note, the one-time settings backup), installs the test kit as a
first install, and `restore` puts every one of them back. The sign-in, chats and everything else stay as they are.
It cannot show the Claude app's first sign-in, or a PC without Python: say so in the results.

**Guard:** while the folder `aside` exists in this folder, a fresh run was not restored. Then refuse `kit test`
and `kit test fresh` alike and reply only "Send `restore` first." Never delete `aside` by hand.

## `kit test fresh`
1. Read and report as `kit test` step 1.
2. Put aside, then strip (run as written):

   ```powershell
   $a = "$env:USERPROFILE\Documents\Claude\kit-test\aside"; $c = "$env:USERPROFILE\.claude"
   if (Test-Path $a) { throw 'aside exists: send restore first' }
   New-Item -ItemType Directory $a | Out-Null
   $m = [ordered]@{ made = (Get-Date).ToUniversalTime().ToString('o'); files = [ordered]@{} }
   foreach ($n in 'dhv-kit.json', 'state\dhv-band-kit.json', 'settings.json', 'settings.json.before-dhv-kit', 'CLAUDE.md') {
     $p = Join-Path $c $n; $m.files[$n] = [bool](Test-Path $p)
     if (Test-Path $p) { Copy-Item $p (Join-Path $a ($n -replace '\\', '__')) -ErrorAction Stop }
   }
   [IO.File]::WriteAllText("$a\manifest.json", ($m | ConvertTo-Json))
   Remove-Item "$c\dhv-kit.json", "$c\state\dhv-band-kit.json", "$c\settings.json.before-dhv-kit" -ErrorAction SilentlyContinue
   $u8 = New-Object Text.UTF8Encoding $false; $sp = "$c\settings.json"
   if (Test-Path $sp) {
     $s = Get-Content $sp -Raw | ConvertFrom-Json
     foreach ($k in @{ model = 'sonnet'; autoCompactWindow = '300000'; cleanupPeriodDays = '60' }.GetEnumerator()) {
       if ($s.PSObject.Properties[$k.Key] -and "$($s.($k.Key))" -eq $k.Value) { $s.PSObject.Properties.Remove($k.Key) } }
     if ($s.env) { foreach ($k in @{ CLAUDE_CODE_SUBAGENT_MODEL = 'sonnet'; CLAUDE_CODE_DISABLE_FAST_MODE = '1' }.GetEnumerator()) {
       if ("$($s.env.($k.Key))" -eq $k.Value) { $s.env.PSObject.Properties.Remove($k.Key) } } }
     if ($s.enabledPlugins) { foreach ($k in 'dhv-team@dhv-med', 'dhv-band@dhv-med') { $s.enabledPlugins.PSObject.Properties.Remove($k) } }
     [IO.File]::WriteAllText($sp, ($s | ConvertTo-Json -Depth 100), $u8)
   }
   $cm = "$c\CLAUDE.md"
   if (Test-Path $cm) { $t = [IO.File]::ReadAllText($cm)
     $t2 = [regex]::Replace($t, '(?s)<!-- dhv-kit:start -->.*?<!-- dhv-kit:end -->\r?\n?', '')
     if ($t2 -ne $t) { [IO.File]::WriteAllText($cm, $t2, $u8) } }
   'Put aside: ' + (($m.files.GetEnumerator() | Where-Object Value | ForEach-Object Name) -join ', ')
   ```

   Any error: stop and say which line. The settings file must still read as JSON afterwards.
3. Install the test kit with the same line as `kit test` step 2. Its output must start step 4 with `[4/5] Set the kit's
   defaults` (not "already set": the strip missed one), and `settings.json.before-dhv-kit` must exist again.
4. Read the versions on disk: 3.1.10 and 0.10.1, as `kit test` step 3. Do **not** set the row's memory.
5. Write "fresh" at the top of `kit-test-results.md`, note the time, and print block F under this line: "Quit
   Claude from the tray icon (Quit, not the X) and open it again. Do F1 to F4, then come back to this chat and
   send `check`."

### Block F
F1. The row above the prompt: the DHVmed logo, then a התחלה button. Open a new chat in this folder: no box
    under the row.
F2. Press התחלה: a short welcome in Hebrew, then stage 1's questions as buttons. Answer them as a new colleague
    would.
F3. Carry on through the tour's stages; skip any you like (connecting tools on this account is fine to skip).
F4. Open a new chat: no התחלה button any more.

## `check` (fresh run)
| tick | shows | if not |
|---|---|---|
| F1 | log: every `start` line reads `version=0.10.1`; `kit box=false team=3.1.10 band=0.10.1`; no `kit box=true` after the noted time | `box=true`: the row took it for an update (fail); no `kit` line: the row found no kit, or the memory was not put aside |
| F2 | `~/.claude/dhv-kit.json` now exists with `tour.done` holding `about`, and with `seat` and `short_replies` | no file, or no `about`: the tour saved nothing (fail) |
| F3 | `~/.claude/CLAUDE.md` holds `<!-- dhv-kit:start -->` and `<!-- dhv-kit:end -->` | no markers: the about-me note was not saved (fail) |
| F4 | the person's notes only; the log does not show the button | |

Then list, from `tour` in `dhv-kit.json`, the folder the tour made and the tools it connected: `restore` leaves
them. Print "send `restore`".

## `restore`
1. Put everything back (run as written):

   ```powershell
   $a = "$env:USERPROFILE\Documents\Claude\kit-test\aside"; $c = "$env:USERPROFILE\.claude"
   if (-not (Test-Path "$a\manifest.json")) { throw 'Nothing to restore: no fresh run was put aside.' }
   $m = Get-Content "$a\manifest.json" -Raw | ConvertFrom-Json
   foreach ($p in $m.files.PSObject.Properties) {
     $dst = Join-Path $c $p.Name; $src = Join-Path $a ($p.Name -replace '\\', '__')
     if ($p.Value) { Copy-Item $src $dst -Force -ErrorAction Stop
       if ((Get-FileHash $src).Hash -ne (Get-FileHash $dst).Hash) { throw "not restored: $($p.Name)" } }
     else { Remove-Item $dst -ErrorAction SilentlyContinue }
   }
   Rename-Item $a ('aside-restored-' + (Get-Date -Format 'yyyyMMdd-HHmm'))
   'Put back: ' + (($m.files.PSObject.Properties | Where-Object Value | ForEach-Object Name) -join ', ')
   'Removed (made by the fresh run): ' + (($m.files.PSObject.Properties | Where-Object { -not $_.Value } | ForEach-Object Name) -join ', ')
   ```

2. Run the install line of `kit test` step 2 again; its output must end with "Done. The DHV team kit is
   installed (version 3.1.10)."
3. Finish `kit-test-results.md` as in `done`, then say: the person's own setup is back, the tour's folder and
   connected tools were left (name them), and to quit and reopen Claude. The update run (`kit test`) can follow.
