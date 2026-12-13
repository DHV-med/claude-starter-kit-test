#!/usr/bin/env python
"""The dhv-team kit's hooks: team rules, notes for a fresh chat, and two gates that keep chats cheap.

    python handoff_gate.py start    # SessionStart: the team rules; a fresh chat also gets HANDOFF.md
    python handoff_gate.py stop     # Stop: past the handoff line, block once and ask for HANDOFF.md
    python handoff_gate.py prompt   # UserPromptSubmit: hold back the first message to a long chat gone
                                    # cold; after a handoff, a one-line nudge every 3rd message; the
                                    # /market-scan reminder when the person asks what already exists
    python handoff_gate.py closing  # PostToolUse (the desktop app's wrap-up tool): the short-reply test
    python handoff_gate.py save     # PostToolUse (Edit, Write): a local git save point for the edited file

Ported from Dan's own ~/.claude/hooks (handoff-gate.sh, cold-cache-gate.py). Standard library only;
every mode fails open - a hook must never break a session. State lives in ~/.claude/state, not next to
this file, because a plugin update replaces this folder. The person's switches and language come from
~/.claude/dhv-kit.json (written by /start). hooks.json calls this through run.ps1, which skips it when
Python is missing. Tests: tests/test_gate.py at the repo root.
"""
import datetime, json, os, re, sys, time

# Hook stdout is a pipe; on a Hebrew Windows locale Python would encode it as cp1255 and any dash or
# arrow in HANDOFF.md would raise, which the catch-all hides - the hook would silently do nothing.
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


# Fixed token lines, not a % of the window: the Stop payload does not name the model, and the model id
# in the transcript never says whether it has the 1M window. On a 200k-window model Claude Code's own
# auto-compact acts before the first line; the usage line still applies.
# Per seat: (first handoff line, then every, usage line in list-price dollars - only a weight, never
# shown to the person). A gateway seat has a small monthly budget ($15 by default, a typical chat $2-4),
# so its later lines and its usage line come sooner. Its first line was 100k until 2026-12-02: a desktop
# chat now starts near 100k, so the stop fired on a colleague's first reply (2.12). The seat is
# written by /start; see seat_of().
SEAT_LINES = {"team": (200_000, 100_000, 12.0), "gateway": (200_000, 50_000, 3.0)}
NUDGE_EVERY = 3        # prompts between nudges once the gate has fired
# No stop before the person's third message: a chat's fixed start (rules, tools, skills) is already large,
# and a stop that early saves nothing - the cost of reading it has been paid. Nor in a chat that opened
# with /start: the tour keeps its place in dhv-kit.json, and a forced handoff there broke it (2.12).
MIN_PROMPTS = 3
START_CMD = re.compile(r"(?:^|<command-name>)\s*/(?:dhv-team:)?start(?:\s|<|$)")
# Claude Code caps what a hook's stdout may add to a chat at 10,000 characters; past it Claude gets a
# file path and a 2,000-character preview, which would cut the rules too (code.claude.com/docs/en/hooks,
# checked 2026-11-17). So the whole start output stays under this, rules first.
HOOK_CAP = 9_500
TAIL = 4_000_000       # bytes the cold check reads from the end of the transcript; the last step is there

# $ per million tokens, Anthropic list prices: new input, cache read, output. Storing (cache write) costs
# 2x input on the 1-hour cache and 1.25x on the 5-minute one; each step's usage says which it used.
# Source: the maintainer's price card (measured from his own logs, Oct 2026). Fable is not on that card;
# its line is the plugin's September one. Unknown ids fall back to opus. "<synthetic>" entries carry
# zero usage, so they cost nothing instead of breaking the sum.
PRICES = {"fable": (10.0, 0.25, 50.0), "opus": (4.0, 0.2, 20.0), "sonnet": (2.0, 0.2, 10.0),
          "haiku": (0.1, 0.01, 0.5)}

BANNER_LINE = {
    "en": ("\U0001F6D1 **Notes saved to HANDOFF.md - type /clear to start a fresh chat; it picks the "
           "notes up by itself.**"),
    "he": ("\U0001F6D1 **הסיכום נשמר ב-HANDOFF.md - הקלידו /clear כדי לפתוח צ'אט חדש; הוא ימשיך מהסיכום "
           "לבד.**"),
}
# Claude's own reply ends with one of these after a handoff. The third is Dan's personal banner; the
# last two close a handoff whose notes were given as a block to paste (a plain chat, or no folder could
# be made). Notes saved to a new work folder close with the HANDOFF.md line, so they match too.
BANNERS = ("\U0001F6D1 **Notes saved to HANDOFF.md", "\U0001F6D1 **הסיכום נשמר ב-HANDOFF.md",
           "\U0001F6D1 **Handoff done (", "\U0001F6D1 Open a new chat and paste the notes",
           "\U0001F6D1 פתחו צ'אט חדש והדביקו את הסיכום")
TAG = "Handoff line crossed"   # opening words of our own block reason; found again in the transcript

HOME = os.path.expanduser("~")
STATE = os.path.join(HOME, ".claude", "state")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# The person's own switches, written by /start; this hook only reads them. Missing file or key = default.
# A plugin update replaces the plugin folder, so the file lives in ~/.claude, not here.
SETTINGS_FILE = os.path.join(HOME, ".claude", "dhv-kit.json")
DEFAULTS = {"language": "he", "handoff_stop": True, "cold_hold": True, "seat": "team",
            "short_replies": True, "auto_save": True}


def settings():
    s = dict(DEFAULTS)
    try:
        with open(SETTINGS_FILE, encoding="utf-8-sig") as fh:     # -sig: Notepad may add a BOM
            s.update({k: v for k, v in json.load(fh).items() if k in DEFAULTS})
    except Exception:
        pass
    if s["language"] not in BANNER_LINE:
        s["language"] = "he"
    return s


def seat_of(conf):
    """"gateway" when /start recorded it, or when this chat is sent to an address that is not Anthropic's
    (how a gateway seat is wired). The cache length no longer tells: gateway seats have the hour too."""
    if conf.get("seat") == "gateway":
        return "gateway"
    base = (os.environ.get("ANTHROPIC_BASE_URL") or "").lower()
    return "gateway" if base and "anthropic.com" not in base else "team"


def lines(conf):
    """The lines for this person, in tokens and dollars: first, every, usage, cold. The DHV_* environment
    variables (thousands of tokens) override the seat's token lines; the cold line follows the first."""
    first, every, usage = SEAT_LINES[seat_of(conf)]

    def env_k(name, default):
        try:
            return int(os.environ[name]) * 1000
        except Exception:
            return default
    first = env_k("DHV_HANDOFF_FIRST_K", first)
    return {"first": first, "every": env_k("DHV_HANDOFF_EVERY_K", every), "usage": usage,
            "cold": env_k("DHV_COLD_K", first)}


# What the person reads, per language. The Stop reason is addressed to Claude, so it stays English.
TEXT = {
    "en": {
        "minutes": "%d minutes", "hours": "%.0f hours",
        "cold_head": ("Not sent yet. This chat is long and has been idle %s, so Claude's short-term memory of "
                      "it has run out: the next message makes Claude read all of it again at full price, a big "
                      "bite of the usage limit. "),
        "cold_current": ("The notes in HANDOFF.md are up to date, so the cheaper way on is to type /clear and "
                         "ask there; the fresh chat picks the notes up. To carry on here anyway, send the "
                         "message again."),
        "cold_none": ("There are no up-to-date notes, so that cost comes whatever you do. Same work: send the "
                      "message again. Something new: send /handoff first, then /clear."),
        "nudge": ("Each message in this chat now uses several times more of your usage limit than at the "
                  "start. Your notes are saved in HANDOFF.md - type /clear whenever you are ready and the "
                  "fresh chat carries on from them."),
        "nudge_none": ("Each message in this chat now uses several times more of your usage limit than at the "
                       "start. Your notes are saved: open a new chat in the folder Claude named (or paste the "
                       "notes it gave you) and it carries on from them."),
    },
    "he": {
        "minutes": "%d דקות", "hours": "%.0f שעות",
        "cold_head": ("ההודעה עוד לא נשלחה. הצ'אט הזה ארוך ועמד בלי שימוש %s, ולכן הזיכרון הקצר של Claude "
                      "לגביו פג: ההודעה הבאה תגרום ל-Claude לקרוא את כולו מחדש במחיר מלא, נגיסה גדולה ממכסת "
                      "השימוש. "),
        "cold_current": ("הסיכום ב-HANDOFF.md עדכני, ולכן הדרך החסכונית להמשיך היא להקליד /clear ולשאול שם; "
                         "הצ'אט החדש ימשיך מהסיכום. כדי להמשיך כאן בכל זאת, שלחו את ההודעה שוב."),
        "cold_none": ("אין סיכום עדכני, אז העלות הזו תגיע בכל מקרה. אם זו אותה עבודה: שלחו את ההודעה שוב. "
                      "אם זה משהו חדש: שלחו קודם /handoff ואחר כך /clear."),
        "nudge": ("כל הודעה בצ'אט הזה צורכת עכשיו פי כמה ממכסת השימוש מאשר בהתחלה. הסיכום שמור ב-HANDOFF.md - "
                  "הקלידו /clear כשנוח לכם, והצ'אט החדש ימשיך ממנו."),
        "nudge_none": ("כל הודעה בצ'אט הזה צורכת עכשיו פי כמה ממכסת השימוש מאשר בהתחלה. הסיכום שמור: פתחו "
                       "צ'אט חדש בתיקייה ש-Claude ציין (או הדביקו בו את הסיכום שקיבלתם), והוא ימשיך ממנו."),
    },
}


def shown(text, lang):
    """A line the app itself prints to the person (a held message, a nudge). The app puts its own English
    words in front and lays the notice out left to right, which scrambled a Hebrew sentence with Latin
    words in it (6.12). So Hebrew starts on a line of its own, inside a right-to-left isolate (U+2067 ..
    U+2069), which keeps its word order whatever the direction of the box around it."""
    return "\n\u2067%s\u2069" % text if lang == "he" else text


def longpath(p):
    # Windows refuses paths past ~260 chars unless long paths are switched on machine-wide, and chat
    # logs for deep project folders get there. The \\?\ prefix lifts the limit for absolute paths.
    p = os.path.abspath(p)
    return "\\\\?\\" + p if os.name == "nt" and len(p) > 240 and not p.startswith("\\\\?\\") else p


def find_handoff(cwd):
    """Nearest HANDOFF.md from cwd up to the top of the git repo, so a chat opened in a subfolder still
    gets the project's notes. Outside a repo: cwd only, never climbing into unrelated folders."""
    d, chain = os.path.abspath(cwd), []
    while True:
        chain.append(d)
        if os.path.exists(os.path.join(d, ".git")):
            break
        parent = os.path.dirname(d)
        if parent == d:
            chain = chain[:1]                    # no repo above: look in cwd only
            break
        d = parent
    for folder in chain:
        p = os.path.join(folder, "HANDOFF.md")
        if os.path.isfile(longpath(p)):
            return p
    return None


def norm(p):
    return os.path.normcase(os.path.abspath(p)).rstrip("\\/")


def inside(d, parent):
    """True when folder d is parent itself or anywhere below it."""
    if not parent:
        return False
    d, parent = norm(d), norm(parent)
    return d == parent or d.startswith(parent + os.sep)


def onedrive_work():
    """The work OneDrive folder (synced to the company's SharePoint), or "" on a PC without one. Only
    OneDriveCommercial: plain %OneDrive% can be a personal account, and work files must not land there."""
    p = os.environ.get("OneDriveCommercial", "")
    return p if p and os.path.isdir(p) else ""


def documents_dir():
    """Documents where Windows keeps it (moved into OneDrive on many PCs); trusted only inside the home
    folder, else the plain one under home."""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
            p = os.path.expandvars(winreg.QueryValueEx(k, "Personal")[0])
        if inside(p, HOME) and norm(p) != norm(HOME):
            return p
    except Exception:
        pass
    return os.path.join(HOME, "Documents")


def folder_home():
    """Where Claude makes a new work folder: a Claude folder in the work OneDrive, so it syncs to the
    company's SharePoint while staying on this PC. Documents already inside that OneDrive: the Claude
    folder in Documents, so a PC that had one keeps one tree. No work OneDrive: Documents too.
    Same rule in run.ps1."""
    docs, od = documents_dir(), onedrive_work()
    if od and not inside(docs, od):
        return os.path.join(od, "Claude")
    return os.path.join(docs, "Claude")


def no_work_folder(cwd):
    """True when this chat runs where notes must never be written: a temp or scratch folder (cleared
    without warning), the home folder and its catch-all folders (unrelated work would overwrite each
    other's notes; the OneDrive folder and its Desktop / Documents / Downloads count too), the app's own
    folder, or a drive root. A chat opened with no folder picked lands in one of these."""
    d = norm(cwd)
    temps = [os.environ.get(k) for k in ("TEMP", "TMP", "TMPDIR")]
    temps.append(os.path.join(HOME, "AppData", "Local", "Temp"))
    if any(inside(d, t) for t in temps if t):
        return True
    od = onedrive_work()
    roots = [HOME] + ([od] if od else [])
    catch = roots + [os.path.join(r, n) for r in roots for n in ("Desktop", "Documents", "Downloads")]
    if d in [norm(c) for c in catch + [documents_dir()]]:
        return True
    if inside(d, os.path.join(HOME, ".claude")):
        return True
    return len(d) <= 2                           # "c:" or "": a drive root


def folder_rule():
    """Said in every chat: where a new work folder goes, as a real path (Claude left to expand a variable
    could land in a personal OneDrive). Same wording in run.ps1."""
    where = ("the person's work OneDrive: it stays on this PC and syncs to the company's SharePoint"
             if onedrive_work() else "this PC has no work OneDrive")
    return ("A new work folder (from /kickoff, /start, or notes saved from a chat outside any folder) goes in "
            "%s\\<name> (%s), the name two to four English words from the work, lowercase with dashes; "
            "taken by other work: add -2. A git repo goes outside OneDrive." % (folder_home(), where))


NO_FOLDER_RULE = (
    "This chat has no work folder: it runs in %s, a temporary or catch-all place. Files written here can "
    "be lost, and notes saved here are not found by the next chat. Never write HANDOFF.md, OPEN.md or "
    "DECISIONS.md here. When the work here produces a file to keep or notes to save, do not ask where: "
    "make a new work folder for it where the rule above says, save there and say in one plain line "
    "where it is, the folder as a link. In the desktop app also move this chat there "
    "(`change_directory`). A folder the person names always wins.")


def levels(ctx, dollars, L):
    return (0 if ctx < L["first"] else 1 + (ctx - L["first"]) // L["every"]), int(dollars // L["usage"])


def used(u):
    """What the next step has to read: everything this step read, plus what it wrote."""
    return sum(u.get(k, 0) or 0 for k in ("input_tokens", "cache_read_input_tokens",
                                         "cache_creation_input_tokens", "output_tokens"))


def cost(u, model):
    p = next((v for k, v in PRICES.items() if k in model), PRICES["opus"])
    cc = u.get("cache_creation") or {}
    w5, w1 = cc.get("ephemeral_5m_input_tokens") or 0, cc.get("ephemeral_1h_input_tokens") or 0
    if not (w5 or w1):
        w1 = u.get("cache_creation_input_tokens") or 0      # no breakdown: assume the 1-hour cache
    return ((u.get("input_tokens") or 0) * p[0] + (w5 * 1.25 + w1 * 2) * p[0]
            + (u.get("cache_read_input_tokens") or 0) * p[1] + (u.get("output_tokens") or 0) * p[2]) / 1e6


def cache_minutes(u):
    """How long this step's cache lives: 60 on a subscription, 5 on an API key, gateway or extra usage."""
    cc = u.get("cache_creation") or {}
    if cc.get("ephemeral_1h_input_tokens"):
        return 60
    if cc.get("ephemeral_5m_input_tokens"):
        return 5
    return None


def main_step(line):
    """The usage of a main-chat model step on this transcript line, or None."""
    if '"usage"' not in line:
        return None
    try:
        o = json.loads(line)
    except Exception:
        return None                              # a live transcript can end in a torn line
    if o.get("isSidechain") or o.get("type") != "assistant":
        return None                              # subagents have their own context
    msg = o.get("message") or {}
    u = msg.get("usage") or {}
    if u.get("input_tokens") is None and u.get("cache_read_input_tokens") is None:
        return None
    return o, msg, u


ASK_TOOL = "AskUserQuestion"   # the app's button questions; an answer to one is the person's message too


def user_text(o):
    """The text of a user line the person sent (typed, or a command they ran), or None for everything else
    the log files as "user": tool results (button answers are counted apart, in scan), a skill's own text
    (isMeta), background notices and the echo of a local command."""
    if o.get("type") != "user" or o.get("isSidechain") or o.get("isMeta"):
        return None
    content = (o.get("message") or {}).get("content")
    if isinstance(content, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return None
        text = " ".join(b.get("text", "") for b in content if isinstance(b, dict))
    elif isinstance(content, str):
        text = content
    else:
        return None
    if text.lstrip().startswith(("<local-command-", "<task-notification", "<system-reminder")):
        return None
    origin = (o.get("origin") or {}).get("kind")
    if origin and origin != "human" and "<command-name>" not in text:
        return None                              # a notice the app sent, not the person
    return text


def scan(path, L):
    """One pass over the transcript: context now, dollars, whether this turn already printed a handoff
    banner, the highest levels past firings announced (so a lost marker file can never make the same line
    fire twice), how many messages the person sent, and whether the chat opened with /start. Streaming
    repeats usage on every chunk of one reply, so usage is kept per message id and summed once."""
    per, last = {}, None
    last_prompt = last_banner = -1
    seen = {"ctx": 0, "cost": 0}
    sent, tour, asks = 0, False, set()
    with open(longpath(path), encoding="utf-8", errors="ignore") as fh:
        for i, line in enumerate(fh):
            if ASK_TOOL in line and '"tool_use"' in line:
                try:
                    blocks = (json.loads(line).get("message") or {}).get("content") or []
                except Exception:
                    blocks = []
                asks.update(b.get("id") for b in blocks if isinstance(b, dict)
                            and b.get("type") == "tool_use" and b.get("name") == ASK_TOOL)
            if TAG in line:
                m = re.search(r"handoff line (\d+), usage line (\d+)", line)
                if m:
                    seen["ctx"] = max(seen["ctx"], int(m.group(1)))
                    seen["cost"] = max(seen["cost"], int(m.group(2)))
                m = re.search(r"at (\d+)k of context", line)              # wording of version 1.x
                if m:
                    seen["ctx"] = max(seen["ctx"], levels(int(m.group(1)) * 1000, 0, L)[0])
                m = re.search(r"~\$(\d+) API-equivalent", line)           # wording of version 1.x
                if m:
                    seen["cost"] = max(seen["cost"], levels(0, int(m.group(1)), L)[1])
            if '"user"' in line:
                try:
                    o = json.loads(line)
                except Exception:
                    o = {}
                if o.get("type") == "user" and not o.get("isSidechain"):
                    # Tool results are also "user" lines; only a typed prompt starts a new turn.
                    content = (o.get("message") or {}).get("content")
                    blocks = content if isinstance(content, list) else []
                    if isinstance(content, str) or not any(
                            isinstance(b, dict) and b.get("type") == "tool_result" for b in blocks):
                        last_prompt = i
                    text = user_text(o)
                    if text is not None:
                        tour = tour or (sent == 0 and START_CMD.search(text) is not None)
                        sent += 1
                    elif asks and not o.get("isSidechain") and any(
                            isinstance(b, dict) and b.get("type") == "tool_result" and b.get("tool_use_id") in asks
                            for b in blocks):
                        sent += 1                # the person answered a button question
            step = main_step(line)
            if not step:
                continue
            o, msg, u = step
            content = msg.get("content")
            if isinstance(content, list) and any(
                    isinstance(b, dict) and b.get("type") == "text" and any(s in b.get("text", "") for s in BANNERS)
                    for b in content):
                last_banner = i
            per[msg.get("id") or o.get("uuid")] = (u, (msg.get("model") or "").lower())
            last = u
    dollars = sum(cost(u, model) for u, model in per.values())
    return {"ctx": used(last) if last else 0, "dollars": dollars, "done": last_banner > last_prompt,
            "seen": seen, "sent": sent, "tour": tour}


def last_step(path):
    """(timestamp, size, cache minutes) of the last main-chat step, read from the end of the file."""
    last, minutes = None, None
    with open(longpath(path), "rb") as fh:
        fh.seek(0, 2)
        fh.seek(max(0, fh.tell() - TAIL))
        data = fh.read().decode("utf-8", "ignore")
    for line in data.splitlines():
        step = main_step(line)
        if step:
            o, _, u = step
            last = (o.get("timestamp"), used(u))
            minutes = cache_minutes(u) or minutes
    if not last or not last[0]:
        return None
    return last[0], last[1], minutes or 60     # unknown: assume the hour, the quieter choice


def own_hooks(event):
    """Commands the person already runs for this event from their own settings.json. The maintainer (and
    anyone who ran the context-coach installer) has a personal gate; running two would ask twice. The
    file is where Claude Code reads it: CLAUDE_CONFIG_DIR when set (a second profile), else ~/.claude."""
    base = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
    try:
        with open(os.path.join(base, "settings.json"), encoding="utf-8") as fh:
            groups = (json.load(fh).get("hooks") or {}).get(event) or []
        return " ".join(h.get("command", "") for g in groups for h in g.get("hooks", []))
    except Exception:
        return ""


def safe(sid):
    return re.sub(r"[^\w-]", "", sid or "unknown")


def marker(sid):
    return os.path.join(STATE, "dhv-handoff-%s.json" % safe(sid))


def read_marker(sid):
    try:
        with open(marker(sid), encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None


def write_marker(sid, data):
    os.makedirs(STATE, exist_ok=True)
    with open(marker(sid), "w", encoding="utf-8") as fh:
        json.dump(data, fh)


def stop(ev):
    if ev.get("stop_hook_active"):
        return                                   # this reply was already our handoff - let it end
    conf = settings()
    if not conf["handoff_stop"]:
        return                                   # switched off by the person in /start
    cmds = own_hooks("Stop")
    if "handoff-gate" in cmds or "context-coach" in cmds:
        return
    tp, sid = ev.get("transcript_path"), ev.get("session_id")
    if not tp or not os.path.isfile(longpath(tp)):
        return
    L = lines(conf)
    s = scan(tp, L)
    if not s["ctx"]:
        return
    ctx_level, cost_level = levels(s["ctx"], s["dollars"], L)
    seen = read_marker(sid) or {"ctx": 0, "cost": 0, "prompts": 0}
    for k in ("ctx", "cost"):
        seen[k] = max(seen.get(k, 0), s["seen"][k])
    if s["done"]:
        # A handoff (manual /handoff too) just happened: record the levels and stay quiet.
        # Only past a line: a marker is what turns on the nudges, and an early /handoff needs none.
        if ctx_level or cost_level:
            seen.update(ctx=max(seen["ctx"], ctx_level), cost=max(seen["cost"], cost_level))
            write_marker(sid, seen)
        return
    if s["tour"] or s["sent"] < MIN_PROMPTS:
        return                                   # both lines wait: see MIN_PROMPTS
    if ctx_level <= seen["ctx"] and cost_level <= seen["cost"]:
        return
    seen.update(ctx=max(seen["ctx"], ctx_level), cost=max(seen["cost"], cost_level), prompts=0)
    write_marker(sid, seen)
    head = ("%s (handoff line %d, usage line %d). This chat is now long: every message re-reads all of it "
            "and uses up the person's usage limit, so the cheapest next step is a fresh chat that starts "
            "from written notes. Start nothing new. " % (TAG, seen["ctx"], seen["cost"]))
    cwd = ev.get("cwd") or os.getcwd()
    if no_work_folder(cwd):
        # No folder was picked for this chat: notes written here would sit in a temp folder nobody finds.
        # Until 3.1.2 the person was asked to pick a folder or paste the notes; that read as friction.
        reason = head + (
            "Run the handoff skill now. This chat has no work folder (it runs in %s), so write nothing "
            "here and ask the person nothing: follow the skill's no-work-folder case, which saves the notes "
            "in a new work folder where the opening rules say, and says where. End your reply with the skill's "
            "closing line for that case." % cwd)
    else:
        reason = head + (
            "Run the handoff skill now (it writes HANDOFF.md in the work folder) and end your reply with "
            "its closing line, exactly: %s" % BANNER_LINE[conf["language"]])
    print(json.dumps({"decision": "block", "reason": reason}))


def dhv_repo(cwd):
    """True when cwd is inside a git repo whose remote is in the DHV-med GitHub organization."""
    d = os.path.abspath(cwd)
    while True:
        g = os.path.join(d, ".git")
        if os.path.isdir(g):
            cfg = os.path.join(g, "config")
            break
        if os.path.isfile(g):                    # a worktree: .git is a file naming the real folder
            with open(g, encoding="utf-8", errors="ignore") as fh:
                gd = fh.read().split("gitdir:", 1)[-1].strip()
            gd = gd if os.path.isabs(gd) else os.path.join(d, gd)
            common = os.path.join(gd, "commondir")
            if os.path.isfile(common):
                with open(common, encoding="utf-8") as fh:
                    gd = os.path.join(gd, fh.read().strip())
            cfg = os.path.join(gd, "config")
            break
        parent = os.path.dirname(d)
        if parent == d:
            return False
        d = parent
    try:
        with open(cfg, encoding="utf-8", errors="ignore") as fh:
            return re.search(r"github\.com[:/]+dhv-med/", fh.read(), re.I) is not None
    except Exception:
        return False


def read_rules(name):
    try:
        with open(os.path.join(ROOT, "rules", name), encoding="utf-8") as fh:
            return fh.read().strip()
    except Exception:
        return ""


def start(ev):
    try:                                         # sweep markers older than two days
        for f in os.listdir(STATE):
            p = os.path.join(STATE, f)
            if f.startswith("dhv-") and time.time() - os.path.getmtime(p) > 2 * 86400:
                os.remove(p)
    except Exception:
        pass
    cwd = ev.get("cwd") or os.getcwd()
    # Tool-repo rules only where they apply: elsewhere "git pull" or "/ship-check" would misfire.
    conf = settings()
    # The reply style is the kit's default, not a team rule: a person who asked /start for fuller
    # answers has short_replies off and does not get it.
    out = [r for r in (read_rules("core.md"), conf["short_replies"] and read_rules("reply-style.md"),
                       dhv_repo(cwd) and read_rules("tool-repo.md")) if r]
    lang = conf["language"]
    out.append("This person's reply language (their kit settings): %s. If they write in another language, "
               "answer in that one." % {"he": "Hebrew", "en": "English"}[lang])
    out.append(folder_rule())
    if no_work_folder(cwd):
        out.append(NO_FOLDER_RULE % cwd)
    if ev.get("source") in (None, "startup", "clear") and "context-coach" not in own_hooks("SessionStart"):
        # Only a fresh chat gets the notes: a resumed or compacted one still has its thread, and the
        # personal context-coach copy already injects them.
        path = longpath(find_handoff(cwd) or os.path.join(cwd, "HANDOFF.md"))
        if os.path.isfile(path):
            with open(path, encoding="utf-8", errors="ignore") as fh:
                text = fh.read()
            # the notes get what the cap leaves after the rules (about 5,000 characters; the handoff
            # skill writes under 40 lines, which fits). 500 = the sentence around them and the joins.
            room = max(1000, HOOK_CAP - sum(len(o) for o in out) - 500)
            if len(text) > room:
                text = text[:room] + "\n\n[Cut here: HANDOFF.md is longer. Read the rest of the file before acting on these notes.]"
            age_h = (time.time() - os.path.getmtime(path)) / 3600
            when = ("just now" if age_h < 1 else "%.0f hours ago" % age_h if age_h < 48
                    else "%.0f days ago" % (age_h / 24))
            out.append("The previous chat left these notes in HANDOFF.md (%s). Treat them as where the work "
                       "stands; do not re-read the file unless the notes say they were cut. If the person's first message is about this work, "
                       "open with two or three plain lines on where things stand and the next step.\n\n%s"
                       % (when, text))
    if out:
        print("\n\n".join(out))


def cold(ev):
    """Hold back the first message to a long chat whose cache expired. That message re-stores the whole
    chat at the storing price, so a Stop hook would be too late. Sending again goes through."""
    if (ev.get("prompt") or "").lstrip().startswith("/"):
        return False                             # a command or skill (/handoff too): let it through
    conf = settings()
    if not conf["cold_hold"]:
        return False                             # switched off by the person in /start
    t = TEXT[conf["language"]]
    cmds = own_hooks("UserPromptSubmit")
    if "cold-cache-gate" in cmds or "context-coach" in cmds:
        return False
    tp, sid = ev.get("transcript_path"), ev.get("session_id")
    if not tp or not os.path.isfile(longpath(tp)):
        return False
    step = last_step(tp)
    if not step or step[1] < lines(conf)["cold"]:
        return False
    stamp, _, minutes = step
    # the log stamps a step when it finishes; the cache's clock started earlier, so this errs towards warm
    then = datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    idle = (datetime.datetime.now(datetime.timezone.utc) - then).total_seconds() / 60
    if idle < minutes:
        return False
    path = os.path.join(STATE, "dhv-cold-%s.txt" % safe(sid))
    try:
        with open(path, encoding="utf-8") as fh:
            if fh.read().strip() == stamp:
                return False                     # already warned for this cold spell
    except Exception:
        pass
    os.makedirs(STATE, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(stamp)
    here = ev.get("cwd") or os.getcwd()
    notes = find_handoff(here) or os.path.join(here, "HANDOFF.md")
    # notes written at the end of the work, not before it went on
    current = os.path.isfile(longpath(notes)) and os.path.getmtime(longpath(notes)) >= then.timestamp() - 300
    away = t["minutes"] % idle if idle < 120 else t["hours"] % (idle / 60)
    reason = shown(t["cold_head"] % away + (t["cold_current"] if current else t["cold_none"]), conf["language"])
    # the desktop app shows only a stop reason; a block's reason reaches the log alone (tested 2026-11-19)
    print(json.dumps({"continue": False, "stopReason": reason, "decision": "block", "reason": reason}))
    return True


def nudge(ev, conf):
    """After the long-chat stop fired: a one-line reminder every NUDGE_EVERY-th message, or None."""
    if not conf["handoff_stop"]:
        return None                              # the nudges belong to the long-chat stop
    sid = ev.get("session_id")
    seen = read_marker(sid)
    if not seen:
        return None                              # gate never fired in this chat
    seen["prompts"] = seen.get("prompts", 0) + 1
    write_marker(sid, seen)
    if seen["prompts"] % NUDGE_EVERY:
        return None
    key = "nudge_none" if no_work_folder(ev.get("cwd") or os.getcwd()) else "nudge"
    return shown(TEXT[conf["language"]][key], conf["language"])


# "Does this already exist?" in the words people use. A rule in the team rules was not enough for the
# kit's maintainer: the weak point is remembering to look at all, so the reminder rides on the message.
MARKET = re.compile("|".join([
    r"go (out )?(and )?check", r"check (outside|again)", r"existing (solution|product|tool)s?",
    r"off[- ]the[- ]shelf", r"on the market", r"who sells", r"(can|should) we (just )?buy",
    r"(any|other) alternatives", r"solutions? (already|out there)", r"external (products?|solutions?|vendors?)",
    r"must be (a |some )?(solution|product|tool)s?",
    r"פתרו(ן|נות) קיי[םמ]", r"מה יש בשוק", r"מוצר מדף", r"מתחרים",
]), re.IGNORECASE)
MARKET_NOTE = ("The person's message asks what already exists on the market. Run /market-scan (a buy-first "
               "breadth scan: new categories, platform partner lists, Israeli vendors, the company's approved "
               "tools) before answering from the products already discussed. Widen, never deepen.")


def market(ev):
    """The /market-scan reminder, or None. Only for a message the person typed: background-task notices
    and pasted documents reach this hook as "prompts" too, and their wording must never set it off."""
    p = (ev.get("prompt") or "").strip()
    if not p or len(p) > 1500 or p.startswith(("/", "<", "[SYSTEM")):
        return None
    if "<task-notification>" in p or "<system-reminder>" in p or "SYSTEM NOTIFICATION" in p:
        return None
    if not os.path.isfile(os.path.join(ROOT, "skills", "market-scan", "SKILL.md")):
        return None                              # the skill is not in this build of the kit
    return MARKET_NOTE if MARKET.search(p) else None


def prompt(ev):
    if cold(ev):
        return
    out = {}
    note = market(ev)
    if note:
        out["hookSpecificOutput"] = {"hookEventName": "UserPromptSubmit", "additionalContext": note}
    line = nudge(ev, settings())
    if line:
        out["systemMessage"] = line
    if out:
        print(json.dumps(out))


CLOSING = (
    "Closing message next. Each line must pass: does the person already know it? If not, do they need it "
    "to act? They already know: what they asked for or answered, the changes they requested, anything in a "
    "file or draft they will open, how it was built, what you wrote to HANDOFF, OPEN or DECISIONS, and what "
    "the next-step box says. Cut all of that, except after a handoff: then the reply's last line is the "
    "handoff skill's own closing line, exactly as the skill gives it (the kit's: %s). Usually 1-5 lines. "
    "Over 12 lines -> end with a bolded bottom line (1-3 bullets) in their language.")


def closing(ev):
    """After the desktop app's wrap-up tool, right before Claude writes its closing message: the reply
    rule sits far back in a long chat, so it is put in front of Claude at the moment it matters.
    It keeps a handoff's closing line: until 3.1.8 "cut what you wrote to HANDOFF" dropped it, so the
    row never saw the handoff end (13.12, desktop app only)."""
    conf = settings()
    if conf["short_replies"]:
        text = CLOSING % BANNER_LINE[conf["language"]]
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": text}}))


def git(repo, *args):
    import subprocess
    return subprocess.run(["git", "-C", repo] + list(args), capture_output=True, text=True, timeout=20,
                          encoding="utf-8", errors="replace")


def save(ev):
    """After Claude edits a file inside a git repo: record that one file as a local save point, so a
    bad edit can be undone. Only where git already exists; nothing is ever sent off this computer.
    Only the edited file is added - never the whole folder, which may hold client data."""
    if not settings()["auto_save"] or "on-file-change" in own_hooks("PostToolUse"):
        return                                   # switched off, or the person runs their own
    path = (ev.get("tool_input") or {}).get("file_path") or ""
    low = path.replace("\\", "/").lower()
    name = os.path.basename(low)
    if not path or name.startswith(".env") or "token_cache" in low or "/.git/" in low or "/.claude/" in low:
        return                                   # never secrets or the app's own files
    folder = os.path.dirname(os.path.abspath(path))
    if not os.path.isdir(folder):
        return
    top = git(folder, "rev-parse", "--show-toplevel")
    if top.returncode != 0 or not top.stdout.strip():
        return                                   # not in a git repo (or no git): nothing to do
    repo = top.stdout.strip()
    if git(repo, "check-ignore", "-q", "--", path).returncode == 0:
        return                                   # the repo says this file stays out
    git(repo, "add", "--", path)
    if git(repo, "diff", "--cached", "--quiet", "--", path).returncode == 0:
        return                                   # nothing changed
    who = []
    if not git(repo, "config", "user.email").stdout.strip():
        who = ["-c", "user.name=Claude auto-save", "-c", "user.email=auto-save@localhost"]
    git(repo, *(who + ["commit", "--quiet", "-m", "auto: update %s" % os.path.basename(path), "--", path]))


if __name__ == "__main__":
    try:
        mode = sys.argv[1] if len(sys.argv) > 1 else ""
        {"stop": stop, "start": start, "prompt": prompt, "closing": closing, "save": save}[mode](
            json.load(sys.stdin))
    except Exception:
        pass
    sys.exit(0)
