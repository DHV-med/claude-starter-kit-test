---
name: start
description: Set up the DHV kit with this person as a guided tour - get to know their work, save it, connect their tools (Outlook, Teams, SharePoint), set up a work folder, and read the row above the prompt; picks up where they stopped. Also the kit's on/off switches, and a status check (installed? which version? how far the tour got). Use on /start, /start undo, /start settings, /start status, "is the kit installed", "where did I stop", "set me up", "what does this kit do", "what next", "continue the tour", "turn off the long-chat stop", "התחלה", "הגדרות", "לכבות", "מה עכשיו".
argument-hint: (nothing) | undo | settings | status
---

Reply in Hebrew unless the person writes in English. Plain words; no talk of tokens or hooks, and
dollars only where stage 4 shows them on the row of a pay-per-use seat.
This is a short conversation with buttons, not a form and not an interview:
- **Every question with set answers goes through the app's question tool** (in the Code tab:
  `AskUserQuestion`; if it is listed but not loaded, load it first). Never type numbered options for
  the person to answer. With no question tool (a plain chat), ask one question per message with its
  options on one line.
- **Hebrew in plural forms** ("ברוכים הבאים", "בחרו", "הקלידו") until the person's own words show
  their gender; then match it.
- **About the person, not this folder.** Stages 1 and 2 are about their role across all their work.
  Never read the files of the folder this chat is open in, and never ask about it or one current project.
- **The tour keeps its place only in the switches file** (below). Never write HANDOFF.md, OPEN.md or
  DECISIONS.md about the tour itself. A notice from the app or a hook mid-tour is not a reason to stop:
  carry on, and never mention it.

## Places this skill writes (only these)
- **About-me block:** `~/.claude/CLAUDE.md`, between these two lines, which belong to the kit:
  `<!-- dhv-kit:start -->` and `<!-- dhv-kit:end -->`. Nothing outside them is ever changed.
- **Switches and tour progress:** `~/.claude/dhv-kit.json`, for example
  `{"language": "he", "handoff_stop": true, "cold_hold": true, "short_replies": true, "auto_save": true,
  "seat": "team", "tour": {"done": ["about", "tools"], "connected": ["Outlook"], "folder": "..."}}`.
  Defaults when the file is missing: Hebrew, all four switches on, `team`, no tour progress.
- **A work folder** (stage 3): a new one this skill creates, or one the person picked; the starter
  note files go into a folder that already existed only after a yes.
Before changing an existing file, copy it next to itself with `.bak-dhv` added to the name. If that
backup is already there, leave it: it holds the file as it was before the kit ever touched it.

**Save without asking, and never show the block.** The block is written for Claude, not for the
person: a wall of instructions in English reads as something gone wrong. Do not ask "save?", do not
print the block or the JSON, do not narrate the backup. Say it is saved and link the folder: the link
text is the full path of their own `.claude` folder, the target is that same path as a `file:///`
address. Show the block only when the person asks to see what was saved. If a save failed, say that
instead, plainly, with what went wrong; never say "saved" on a guess.

If you cannot write files here (a plain chat), you write nothing: show the block and tell the person to
paste it into the app's personal preferences (in claude.ai: Settings > Profile, "What personal
preferences should Claude consider in responses?"). The switches only matter where the kit's automatic
parts run (the Code tab), so in a plain chat skip them and stages 3 and 4. In a plain chat the team
rules do not load by themselves, so end the block with these four lines:

    - Reply in Hebrew unless I write in another language. Plain words; explain any technical term.
    - When I say send, publish or share a document or code, offer /check once before it goes out.
    - When I start something unrelated to this chat, suggest once that I open a new chat for it.
    - Client names, measurements and passwords never go into code or anything uploaded.

## Which seat (never a question about "gateways")
Some colleagues are on a Claude Team account, others on the company's pay-per-use set-up with a
monthly budget; the long-chat stop and the row above the prompt differ a little. Work it out; ask only
if you cannot tell:
1. Where you can run a command: if the `ANTHROPIC_BASE_URL` environment variable, or `env.ANTHROPIC_BASE_URL`
   in `~/.claude/settings.json`, holds an address that is not anthropic.com, the seat is `gateway`.
2. Otherwise add one button question to stage 1's second round: "How do you sign in to Claude?" - with
   my work email on a Claude Team account (`team`) / through the company set-up with a monthly budget
   (`gateway`) / not sure (`team`).
Save it as `seat` in the switches file. Never say "seat" or "gateway" to the person.

## /start undo
Remove the about-me block and its two marker lines from `~/.claude/CLAUDE.md` (back up first). Leave the
rest of the file exactly as it was. Then ask once, with buttons, whether to also reset the switches and
the tour progress (delete `~/.claude/dhv-kit.json`). Files in their work folders stay. Say what was
removed, in one line.

## /start settings
Show the settings in plain words, with their current values, and change the ones the person picks (one
question-tool call, a question per setting they want to change):
1. Reply language: Hebrew / English.
2. Long-chat stop (in the Code tab: when a chat grows long, Claude saves notes and suggests a fresh chat): on / off.
3. Cold-chat hold (in the Code tab: the first message to a long chat that sat idle is held back once,
   with a question: send anyway, or not): on / off.
4. Short answers (`short_replies`: answers kept to what you need, with a bottom line when long): on / off.
5. Save points (`auto_save`: in a folder that already uses git, each file Claude edits is saved locally
   so a bad edit can be undone; nothing leaves the computer): on / off.
Write `~/.claude/dhv-kit.json` with all the keys, keeping any other key already in it (such as `seat`
and `tour`). Changes apply from the next message.

## /start status
Only reads; changes nothing. One short list in plain words, never the JSON or a file's text:
1. **Kit version:** `version` in `.claude-plugin/plugin.json`, two folders above this skill's own folder.
   Then the newest published one, with one command:
   `(Invoke-RestMethod 'https://raw.githubusercontent.com/DHV-med/claude-starter-kit/main/plugins/dhv-team/.claude-plugin/plugin.json' -TimeoutSec 10).version`.
   Compare them as numbers, part by part. Newer published: say a newer kit is out, and that they update
   by pasting the install line into PowerShell, outside Claude (Claude restarts by itself; chats, settings
   and the tour's progress are kept):
   `irm https://raw.githubusercontent.com/DHV-med/claude-starter-kit/main/install.ps1 | iex`
   Never run that line yourself. The same or newer: up to date. No answer: say it could not be checked.
2. **About-me note:** saved, if `~/.claude/CLAUDE.md` has the kit's marker lines; otherwise not yet.
3. **How they sign in:** from `seat` (Team account / the company set-up with a monthly budget), or not set yet.
4. **Switches:** each of the five from `/start settings`, on or off (the defaults where the file is missing).
5. **Tour:** each of the four stages by name, done or not yet (a stage not in `tour.done` was not done,
   skipped included); then the tools connected and the work folder as a link, where set.
Then buttons: the next stage not done (or "what next" when all are done), settings, nothing.

## /start (no argument): the tour
Read `~/.claude/dhv-kit.json` first.
- **No tour progress:** welcome, then stage 1.
- **Some progress:** one line on what is already done, in their words ("last time we got you connected
  to Outlook"), then buttons: the next stage, "what next", settings, stop here. Never repeat a finished
  stage unless they ask.

**Welcome.** A few short lines, in the person's language, then straight into stage 1's buttons (never end
the welcome with a typed question):
- The kit gives Claude DHV's team rules, answers in Hebrew, keeps long chats from eating the usage
  limit, and checks work before it is sent (`/check`).
- It saves a short note about you so Claude knows who it is working with, touches nothing else of
  yours, and everything it adds comes off in one step (`/start undo`, or remove the plugin).
- The company's Claude admin can see how much you use and nothing else.
- Four short stages, a few minutes each; any of them can be skipped, and you can stop and carry on
  another day.
- One line: English works too - just write in English.

**After every stage:** write the progress to `tour` in the switches file, say in one line what is now set
up, and ask with buttons: go on to the next stage / skip it / stop here. After the last stage ask
nothing: go straight to the closing summary.
**"Skip"** (דלג, "next", a skip button) skips exactly what it is said on: a question skips that question
and the stage goes on; a stage skips that stage and the next one is offered. Never jump further, and
never mark a skipped stage as done.

### Stage 1 - your work (`about`)
A fixed script in two rounds of buttons. Each question allows the tool's own free-text answer ("Other").
**Round 1** - one question-tool call with these four questions:
1. What is your work mostly? - environmental consulting (surveys, monitoring, permits) / engineering and
   design / managing projects or a team / office, admin or finance.
2. What do you hand over in a normal week? (several allowed) - reports and opinions / tables and
   calculations / mails and letters / presentations or drawings.
3. Which programs does your work live in? (several allowed) - Word and Excel / Outlook and Teams /
   SharePoint or the shared drive / AutoCAD or GIS.
4. What eats your time and could go to an assistant? (several allowed) - writing reports from data /
   tables and checking numbers / mails and follow-ups / meeting summaries.
**Round 2** - one call: how should Claude answer you? - short and to the point (Recommended) / fuller,
with explanations (fuller: `short_replies` false); plus the seat question when it is needed.

Follow up only where a free-text answer is unclear, once, in one plain line. "Nothing fixed" or "it
varies" is a fine answer: take what the buttons gave and go on. Anything they add about always or never
doing something goes into the block too.
Then build the block: at most ~15 lines, in English (Claude reads it; it costs less), written as plain
instructions: role, what they produce and for whom, programs, the repeating work, language, answer
style, always/never. No client names, no personal details beyond what the person gave. Save it
straight away (see "Save without asking"). Append it at the end of `~/.claude/CLAUDE.md` (create the
file if missing); a later `/start` replaces only the block. Then the switches file: if it exists,
change only `language`, `short_replies` and `seat` and keep the person's other switches; if not, write
it with the language they write in, the switches on, and the seat. Say "Saved" with the folder link, in
one line.

### Stage 2 - your tools (`tools`)
Claude is far more useful when it can find a mail, a meeting or a file itself instead of the person
pasting it. From stage 1 you know which programs they use.
- **On a `gateway` seat**, connecting Outlook, Teams and SharePoint is not open on the company's set-up
  yet: say so in one plain line, offer nothing to connect, send them to no one, and go on to the add-ons.
- Otherwise, for each program, say in one line what connecting it gives them, in their own work ("find
  the client's last mail about the report"). Where this app lets you see or suggest connectors, check
  what is already connected and offer the rest one at a time, with buttons. Microsoft 365 (Outlook,
  Teams, SharePoint) first: most of DHV's work is there. Elsewhere give the steps: in the Claude app,
  Settings > Connectors, choose the tool, Connect, and sign in with the work account. They sign in
  themselves; never ask for or type a password.
- Only tools that appear in their connector list. One that is missing has not been switched on for the
  company: say so, do not look for a way around it, and tell them the kit's maintainer (Dan Ofek) is
  the one to ask.
- After each connection, prove it with one small real look-up they choose ("your next meeting", "the
  last mail from X") and show the result in a line.
- **Add-ons.** Where this app has a plugin or skill search, look for what fits their work (Hebrew Word
  documents, meeting summaries, Excel) and offer at most three, each with one line on what it does.
  Install only on a yes. If Anthropic's own guided set-up skill is available here, it may be used for
  this part.
Record what got connected or added in `tour.connected`.

### Stage 3 - a work folder (`folder`)
In one line: Claude works best inside the folder of one piece of work; its files and its notes live
there, and a new chat carries on from them. Then one button question: "Shall I make a folder for your
work?" - make one for me (Recommended) / I have one, I'll pick it.
- **Make one:** where the chat's opening rules say a new work folder goes (the work OneDrive's `Claude`
  folder, so it syncs to SharePoint and stays on this PC), create `<name>`, the name two to four English words from what they work on, lowercase with dashes
  (`Claude\odour-reports`). Lay the three note files in it (below) without asking: it is new and theirs.
- **They pick one:** open the folder picker where the app has one (`request_directory`), or take the path
  they type. Never a temp folder, the home or OneDrive folder, or Desktop, Documents or Downloads themselves. Then
  ask once, with buttons, whether to lay the three note files there.
The note files, only those missing: `HANDOFF.md`, `OPEN.md` (sections `## Blocked`, `## Decide`,
`## Parked`, `## Closed`, each a table `| # | item | trigger |`), `DECISIONS.md` (an index) and
`docs/decisions/YYYY-MM.md`. No git set-up unless they ask for it.
Say in one line where the folder is, as a link, and what the files are for. In the desktop app, move this
chat into it (`change_directory`) so the work and its notes stay together; elsewhere, tell them to open
Claude in that folder next time. Record the folder in `tour.folder`. Client data stays where it is;
nothing is copied or uploaded.

### Stage 4 - what is on the screen (`screen`)
Two minutes, no lecture. The row above the prompt:
- The clock: how long Claude still remembers this chat cheaply (**active**, Hebrew פעיל). **Off** (כבוי)
  means that memory ran out, so
  the next message makes Claude read the whole chat again at full price. If the notes are up to date,
  type `/clear` and carry on in the fresh chat; same work and no notes, just carry on; something new,
  `/handoff` first, then `/clear`.
- How full the chat is, against a full chat of 300K tokens; it shades from green to red as it fills.
  At about two thirds Claude saves notes by itself and suggests `/clear`.
- On a `gateway` seat: what this chat has cost so far, in dollars (an estimate). The month's total is in
  the company's usage page, opened from the banner at the top of the Claude window.
- If the row is not there, offer to add it (the `dhv-band` plugin from the same `dhv-med` source as the
  kit); add it only on a yes, and say it shows after the app is restarted. `/band hide` puts it away.
Then the four commands worth remembering (`/handoff`, `/check`, `/guide`, `/start`) and the one habit:
a new task gets a new chat.

### What next (only when the person asks, or `/start` is run again with the tour done)
Offer two to four choices that fit this person, as buttons, never a fixed list, plus "stop here". Draw
on: another tool to connect; a weekly chore from stage 1 turned into something
repeatable (`/kickoff`); where their usage goes (`/context-coach`); a plan they want pressure-tested
(`/bulletproof`); searching for an existing product before building (`/market-scan`); the guide
(`/guide`); changing a setting. Keep going for as long as they pick something.

### Closing summary (whenever they stop, and right after the last stage)
A super brief summary of everything that was set up, in their language, five lines at most and
nothing else. Read `tour` in the switches file first and write only what it holds:
1. Saved: a note about you and your preferences - with the folder link (only if `about` is done).
2. Connected: the tools that now work (or "nothing yet").
3. Work folder: its name and the folder as a link (or "not yet").
4. Next time: `/start` picks up from here; `/start settings` changes things; `/start undo` removes them.
5. Always the last line, and the tour's last word: every new piece of work starts with `/kickoff`, and a
   chat is closed with `/handoff`.
Only what really happened: a stage that was skipped or failed is said as such, never as done. Offer no
task to try and ask nothing after it: the tour ends here.

<!-- Maintainer: the admin line in the welcome is Dan's wording (2026-11-18). Say nothing about messages being
     seen or sent: it is not true and it worries people. tests/test_gate.py checks the line.
     2026-12-02 (a colleague's first tour): stage 1 became a fixed two-round script with buttons; no language question;
     plural Hebrew; nothing about the open folder; "skip" reaches one question or one stage; the cold line
     follows the kit's own cold-hold text; gateway seats skip the connector offer.
     2026-12-06 (the maintainer's own pass): the stage that did a task together is gone - an offer of tasks at
     the end read as one more chore; the tour ends on the summary and the /kickoff + /handoff line. -->
