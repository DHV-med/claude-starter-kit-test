# Second-PC test of the DHV test kit: kit 3.1.9, row 0.10.0

This file is for Claude on the test PC, as the test folder's CLAUDE.md (or pasted into a chat).

**Act on it only when the person's message starts with `kit test`, `check` or `done`.** That chat is the helper
chat. Every other message, in any chat in this folder, is ordinary work: do it as usual and do not mention this
file. Those other chats are the thing being tested.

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
3. Read the versions on disk again. They must be 3.1.9 and 0.10.0, and the `$zipUrl` line of the installed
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
2. Open a new chat in this folder. Under the row: a box "הערכה עודכנה לגרסה 3.1.9", words right to left, the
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
| 1 | every `start` line reads `version=0.10.0` | another version: the old row is loaded, stop and say so |
| 2 | `kit box=true team=3.1.9 band=0.10.0` | `box=false`: taken for a first install; no `kit` line: no kit folder found, or the memory step failed |
| 3 | `kit-box gone=guide saved=true`, `guide pane=true`; no `kit box=true` after it | `pane=false`: the guide ran in the chat instead (note, not a fail); `saved=false`: the box was never drawn |
| network | `update-check ok=true waiting=false team=3.1.9 band=0.10.0` | `ok=false`: this network blocks GitHub (fail: the Update button cannot work here) |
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
| 9 | the kit folder was made after the noted time (`(Get-Item "$env:USERPROFILE\.claude\dhv-kit").CreationTimeUtc`: the installer replaces the folder), and the versions on disk are still 3.1.9 and 0.10.0 | an older folder: the installer did not run (fail); 3.1.7 and 0.7.4: the button installed the public kit (fail, stop) |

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
