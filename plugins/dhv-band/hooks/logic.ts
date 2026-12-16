// Pure helpers for dhv-band: no `$`, so the tests can call them directly.
import type { Lang, Warm } from '../types'

export const MINUTE = 60_000
export const DEFAULT_TTL_MIN = 60
/** Refresh this long before the cache would run out. */
export const REFRESH_LEAD_MS = 45_000
/** Wait this long between two refresh tries. */
export const RETRY_GAP_MS = 10_000
export const MAX_REFRESHES = 12
export const MAX_FAILURES = 3
export const MAX_ON_MS = 2 * 60 * MINUTE

export const WORDS = {
  en: {
    warm: 'Active',
    warmEnd: ' left',
    cold: 'Off',
    min: 'min',
    chat: 'Chat',
    chatEnd: ' full',
    keepWarm: 'Keep active',
    keepWarmOn: 'Keeping active',
    handoff: 'Handoff',
    qa: 'Check work',
    noQa: 'The /qa command is not set up on this computer.',
    bulletproof: 'Test the idea',
    noBulletproof: 'The /bulletproof command is not set up on this computer.',
    noHandoff: 'The /handoff command is not set up on this computer.',
    start: 'Start',
    noStart: 'The /start command is not set up on this computer.',
    hidden: 'The band is hidden. Type /band show to bring it back.',
    shown: 'The band is shown.',
    usage: 'Use /band hide or /band show.',
    budget: 'budget',
    cost: 'Cost',
  },
  he: {
    warm: 'פעיל',
    warmEnd: '',
    cold: 'כבוי',
    min: "דק'",
    chat: "צ'אט",
    chatEnd: '',
    keepWarm: 'השאר פעיל',
    keepWarmOn: 'משאיר פעיל',
    handoff: 'סיכום',
    qa: 'בדיקת תוצר',
    noQa: 'הפקודה /qa לא מותקנת במחשב הזה.',
    bulletproof: 'בדיקת רעיון',
    noBulletproof: 'הפקודה /bulletproof לא מותקנת במחשב הזה.',
    noHandoff: 'הפקודה /handoff לא מותקנת במחשב הזה.',
    start: 'התחלה',
    noStart: 'הפקודה /start לא מותקנת במחשב הזה.',
    hidden: 'השורה מוסתרת. כדי להחזיר אותה: /band show',
    shown: 'השורה מוצגת.',
    usage: 'אפשר /band hide או /band show.',
    budget: 'תקציב',
    cost: 'עלות',
  },
} as const

export type Tone = 'calm' | 'warning' | 'cold'

export const WARM_OFF: Warm = {
  isOn: false,
  startedAt: 0,
  refreshes: 0,
  failures: 0,
  lastTryAt: 0,
}

/**
 * The cache lifetime a reply's `cache_creation` breakdown shows: 60 when it
 * wrote one-hour entries, 5 when it wrote five-minute ones, null when it
 * shows neither.
 */
export function lifetimeFromBreakdown(breakdown: unknown): 5 | 60 | null {
  if (typeof breakdown !== 'object' || breakdown === null) return null
  const b = breakdown as Record<string, unknown>
  const long = Number(b.ephemeral_1h_input_tokens ?? 0)
  const short = Number(b.ephemeral_5m_input_tokens ?? 0)
  if (long > 0) return 60
  if (short > 0) return 5
  return null
}

/**
 * Reads the lifetime from a session transcript (JSON lines): the newest
 * main-thread assistant reply whose breakdown shows one. Lines that do not
 * parse are skipped. A reply that wrote nothing to the cache (all of it read)
 * says nothing, so the scan goes on to the one before it, up to 50 replies.
 */
export function lifetimeFromTranscript(text: string): 5 | 60 | null {
  const lines = text.split('\n')
  let looked = 0
  for (let i = lines.length - 1; i >= 0 && looked < 50; i--) {
    const line = lines[i]
    if (line === undefined || !line.includes('ephemeral_')) continue
    let row: unknown
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
    if (r.type !== 'assistant' || r.isSidechain === true) continue
    looked += 1
    const message = r.message as Record<string, unknown> | undefined
    const usage = message?.usage as Record<string, unknown> | undefined
    const found = lifetimeFromBreakdown(usage?.cache_creation)
    if (found !== null) return found
  }
  return null
}

/**
 * JSON text with any leading byte-order mark taken off: Windows PowerShell 5.1
 * and Notepad add one when they save a file, and JSON.parse refuses it, which
 * left the whole row empty on a PC where the settings file had been edited.
 */
export function parseSettings(text: string): unknown {
  return JSON.parse(text.replace(/^﻿/, ''))
}

/** The language a dhv-kit.json text names; Hebrew unless it says "en". Throws on bad JSON. */
export function langFromSettings(text: string): Lang {
  const parsed: unknown = parseSettings(text)
  if (typeof parsed !== 'object' || parsed === null) return 'he'
  return (parsed as Record<string, unknown>).language === 'en' ? 'en' : 'he'
}

/**
 * True while the person has not finished a single /start stage: no
 * tour.done entries in dhv-kit.json. Throws on bad JSON (the caller then
 * keeps the button away rather than nag on a broken file).
 */
export function needsStartFromSettings(text: string): boolean {
  const parsed: unknown = parseSettings(text)
  if (typeof parsed !== 'object' || parsed === null) return true
  const tour = (parsed as Record<string, unknown>).tour
  if (typeof tour !== 'object' || tour === null) return true
  const done = (tour as Record<string, unknown>).done
  return !Array.isArray(done) || done.length === 0
}

/**
 * Whether any of these parts is on this PC, from the `pieces` list the installer
 * writes when someone picks parts. No list, as on every full install: true.
 * Throws on bad JSON.
 */
function hasPieceFromSettings(text: string, names: ReadonlyArray<string>): boolean {
  const parsed: unknown = parseSettings(text)
  if (typeof parsed !== 'object' || parsed === null) return true
  const pieces = (parsed as Record<string, unknown>).pieces
  // a list of one may have been written bare
  if (typeof pieces === 'string') return names.includes(pieces)
  return !Array.isArray(pieces) || pieces.some(p => typeof p === 'string' && names.includes(p))
}

/**
 * Whether parts were picked (a `pieces` list is there). Only the public parts
 * repo installs that way, for people outside DHV, so the row then leaves the
 * DHVmed logo out. Throws on bad JSON.
 */
export function isPickedFromSettings(text: string): boolean {
  const parsed: unknown = parseSettings(text)
  if (typeof parsed !== 'object' || parsed === null) return false
  const pieces = (parsed as Record<string, unknown>).pieces
  return typeof pieces === 'string' || Array.isArray(pieces)
}

/**
 * Whether the kit's team part (dhv-team, with /start) is on this PC. Without it
 * the row keeps the Start button away. Throws on bad JSON.
 */
export function hasTeamFromSettings(text: string): boolean {
  return hasPieceFromSettings(text, ['dhv-team'])
}

/**
 * Whether a hook hands a fresh chat its HANDOFF.md on this PC: the team part's,
 * or the handoff part's when parts were picked. Without one the row keeps away
 * the cold-chat question and the new-chat box, which both promise that the
 * fresh chat picks the notes up. Throws on bad JSON.
 */
export function hasNotesFromSettings(text: string): boolean {
  return hasPieceFromSettings(text, ['dhv-team', 'handoff'])
}

/** The seat a dhv-kit.json text records ("gateway", "team"), or null. Throws on bad JSON. */
export function seatFromSettings(text: string): string | null {
  const parsed: unknown = parseSettings(text)
  if (typeof parsed !== 'object' || parsed === null) return null
  const seat = (parsed as Record<string, unknown>).seat
  return typeof seat === 'string' ? seat : null
}

/**
 * True when this chat is paid for in dollars (the company's pay-per-use set-up
 * with a monthly budget): then its cost means something to the person. A
 * subscription (Claude Team) reports five-hour or weekly windows and is not
 * charged per chat, so it never shows dollars. Otherwise: a gateway's spend
 * limit, the seat /start recorded, or a chat sent to an address that is not
 * Anthropic's (how a gateway seat is wired; also the kit's hooks' test).
 */
export function isPaidSeat(
  seat: string | null,
  baseUrl: string | undefined,
  windows: ReadonlyArray<string>,
): boolean {
  if (windows.includes('five_hour') || windows.includes('seven_day')) return false
  if (windows.includes('spend_limit')) return true
  if (seat === 'gateway') return true
  const url = (baseUrl ?? '').trim().toLowerCase()
  return url !== '' && !url.includes('anthropic.com')
}

/**
 * "~$0.84": what this chat has cost so far, as the app's own /cost totals it.
 * An estimate, hence the "~"; it starts over with /clear. Null under a cent.
 */
export function costText(usd: number): string | null {
  if (!Number.isFinite(usd) || usd < 0.005) return null
  return `~$${usd.toFixed(2)}`
}

/** "budget 42%": how much of the monthly budget is used, when the gateway reports it. */
export function budgetText(lang: Lang, percent: number): string {
  return `${WORDS[lang].budget} ${Math.max(0, Math.round(percent))}%`
}

/**
 * The registered name of a command: plain ("start") or with its plugin in
 * front ("dhv-team:start"), depending on how the app lists plugin skills.
 */
export function commandName(names: ReadonlyArray<string>, want: string): string | null {
  return names.find(n => n === want) ?? names.find(n => n.endsWith(':' + want)) ?? null
}

/**
 * What a check button leaves in the prompt box: the command, then whatever the
 * person had typed, so they can say what to check before pressing Enter
 * (Dan, 13.12). A draft that already starts with the command stays as it is.
 */
export function filledDraft(command: string, draft: string): string {
  const head = `/${command}`
  const rest = draft.trimStart()
  if (rest === head || rest.startsWith(head + ' ') || rest.startsWith(head + '\n')) return draft
  return rest === '' ? head + ' ' : `${head} ${rest}`
}

/** Milliseconds of warmth left (negative once cold). */
export function remainingMs(now: number, replyAt: number, ttlMin: number | null): number {
  const ttl = ttlMin ?? DEFAULT_TTL_MIN
  return replyAt + ttl * MINUTE - now
}

/** The clock's words and tone: "Active 42:10 left" while warm, "Off 12 min" after. */
export function clockText(
  lang: Lang,
  now: number,
  replyAt: number,
  ttlMin: number | null,
): { text: string; tone: Tone } {
  const w = WORDS[lang]
  const ttl = ttlMin ?? DEFAULT_TTL_MIN
  const left = remainingMs(now, replyAt, ttl)
  if (left > 0) {
    const secs = Math.ceil(left / 1000)
    const mm = Math.floor(secs / 60)
    const ss = String(secs % 60).padStart(2, '0')
    // the last fifth of the lifetime gets the warning tone
    const tone: Tone = left <= (ttl * MINUTE) / 5 ? 'warning' : 'calm'
    return { text: `${w.warm} ${mm}:${ss}${w.warmEnd}`, tone }
  }
  const mins = Math.max(1, Math.ceil(-left / MINUTE))
  return { text: `${w.cold} ${mins} ${w.min}`, tone: 'cold' }
}

/**
 * A chat counts as full at 300K tokens, whatever the model's window (Dan, 10.12): the long-chat stop
 * fires at 200K, which then reads 66%, and a 1M-token window no longer shows a reassuring 20%.
 */
export const FULL_CHAT_TOKENS = 300_000

/** How full the chat is against FULL_CHAT_TOKENS, 0-100. */
export function chatPercent(tokens: number): number {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0
  // floor, so 200K reads 66% as Dan put it, and 100% only once the chat is truly full
  return Math.min(100, Math.floor((tokens / FULL_CHAT_TOKENS) * 100))
}

/** "Chat 31% full". */
export function chatText(lang: Lang, percent: number): string {
  const p = Math.min(100, Math.max(0, Math.round(percent)))
  return `${WORDS[lang].chat} ${p}%${WORDS[lang].chatEnd}`
}

// green at empty, yellow at half, red when full; mid-tone so it reads on a light and a dark theme
const FILL_STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [0x2e, 0x9e, 0x4f],
  [0xd4, 0xa0, 0x17],
  [0xd1, 0x34, 0x2f],
]

/** The chat fill's colour, shading from green through yellow to red as the percent rises. */
export function chatColor(percent: number): string {
  const p = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0)) / 100
  const half = p < 0.5 ? 0 : 1
  const t = half === 0 ? p * 2 : (p - 0.5) * 2
  const a = FILL_STOPS[half] as readonly [number, number, number]
  const b = FILL_STOPS[half + 1] as readonly [number, number, number]
  const hex = (i: number) =>
    Math.round(a[i]! + (b[i]! - a[i]!) * t)
      .toString(16)
      .padStart(2, '0')
  return `#${hex(0)}${hex(1)}${hex(2)}`
}

/** Why keep-warm should switch itself off now, or null to keep going. */
export function warmStopReason(warm: Warm, now: number, left: number): string | null {
  if (!warm.isOn) return null
  if (warm.refreshes >= MAX_REFRESHES) return 'refreshes'
  if (warm.failures >= MAX_FAILURES) return 'failures'
  if (now - warm.startedAt >= MAX_ON_MS) return 'time'
  if (left <= 0) return 'cold'
  return null
}

/** Whether a refresh is due: inside the lead window and not tried too recently. */
export function isRefreshDue(warm: Warm, now: number, left: number): boolean {
  return (
    warm.isOn &&
    left > 0 &&
    left <= REFRESH_LEAD_MS &&
    now - warm.lastTryAt >= RETRY_GAP_MS
  )
}

// ---- the cold-chat hold ------------------------------------------------------
// The dhv-team hook (handoff_gate.py, `cold`) holds back the first message to a
// long chat whose cache ran out, as text with "send it again". The band asks the
// same question first, as a dialog with a button. These helpers mirror that hook
// line for line, so both reach the same verdict on the same transcript line; on
// "send anyway" the band writes the hook's marker and the hook lets it through.

/** Bytes read from the end of the transcript, as the hook's TAIL. */
export const COLD_TAIL_BYTES = 4_000_000
/** The hook's first handoff line, the same on both seats (SEAT_LINES). */
export const COLD_LINE = 200_000

export const COLD_WORDS = {
  en: {
    header: 'Chat off',
    send: 'Send anyway',
    hold: "Don't send",
    head: (away: string) =>
      `This chat is long and has been idle ${away}, so Claude's short-term memory of it has run out: a message here makes Claude read all of it again at full price, a big bite of the usage limit. `,
    current:
      'The notes in HANDOFF.md are up to date, so it costs less to type /clear and ask there; the fresh chat picks the notes up. Send it here anyway?',
    none: 'There are no up-to-date notes, so that cost comes whatever you do: for the same work, carry on here; for something new, send /handoff first, then /clear. Send it here anyway?',
    heldCurrent: 'Not sent. Type /clear and ask there; the fresh chat picks the notes up.',
    heldNone:
      'Not sent. Something new: send /handoff first, then /clear. Same work: send it again and pick Send anyway.',
  },
  he: {
    header: "צ'אט כבוי",
    send: 'לשלוח בכל זאת',
    hold: 'לא לשלוח',
    head: (away: string) =>
      `הצ'אט הזה ארוך ועמד בלי שימוש ${away}, ולכן הזיכרון הקצר של Claude לגביו פג: הודעה כאן תגרום ל-Claude לקרוא את כולו מחדש במחיר מלא, נגיסה גדולה ממכסת השימוש. `,
    current:
      "הסיכום ב-HANDOFF.md עדכני, ולכן זול יותר להקליד /clear ולשאול שם; הצ'אט החדש ימשיך מהסיכום. לשלוח כאן בכל זאת?",
    none: 'אין סיכום עדכני, אז העלות הזו תגיע בכל מקרה: אם זו אותה עבודה, ממשיכים כאן; אם זה משהו חדש, שולחים קודם /handoff ואחר כך /clear. לשלוח כאן בכל זאת?',
    heldCurrent: "ההודעה לא נשלחה. הקלידו /clear ושאלו שם; הצ'אט החדש ימשיך מהסיכום.",
    heldNone:
      "ההודעה לא נשלחה. משהו חדש? שלחו קודם /handoff ואחר כך /clear. אותה עבודה? שלחו שוב ובחרו 'לשלוח בכל זאת'.",
  },
} as const

/** The newest main-chat step: its log time, what the next step reads, and its cache lifetime. */
export type ColdStep = { stamp: string; size: number; minutes: number }

/** Python's truthiness for a JSON value (the hook tests `not x` and `x or {}`). */
function isTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object') return Object.keys(v as object).length > 0
  return true
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

/**
 * The hook's last_step. Python's splitlines splits on more than \n (U+2028 and
 * others, which a reply's text may hold raw), so this splits on the same set:
 * a line Python cannot parse is skipped here too.
 */
export function lastColdStep(text: string): ColdStep | null {
  let last: { stamp: unknown; size: number } | null = null
  let minutes: number | null = null
  for (const line of text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/)) {
    if (!line.includes('"usage"')) continue
    let row: unknown
    try {
      row = JSON.parse(line)
    } catch {
      continue // a live transcript can end in a torn line
    }
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue
    const o = row as Record<string, unknown>
    if (isTruthy(o.isSidechain) || o.type !== 'assistant') continue
    const msg = (isTruthy(o.message) ? o.message : {}) as Record<string, unknown>
    const u = (isTruthy(msg.usage) ? msg.usage : {}) as Record<string, unknown>
    const absent = (k: string) => u[k] === undefined || u[k] === null
    if (absent('input_tokens') && absent('cache_read_input_tokens')) continue
    const size =
      num(u.input_tokens) +
      num(u.cache_read_input_tokens) +
      num(u.cache_creation_input_tokens) +
      num(u.output_tokens)
    last = { stamp: o.timestamp, size }
    const cc = (isTruthy(u.cache_creation) ? u.cache_creation : {}) as Record<string, unknown>
    if (isTruthy(cc.ephemeral_1h_input_tokens)) minutes = 60
    else if (isTruthy(cc.ephemeral_5m_input_tokens)) minutes = 5
  }
  if (last === null || typeof last.stamp !== 'string' || last.stamp === '') return null
  return { stamp: last.stamp, size: last.size, minutes: minutes ?? 60 }
}

/** A DHV_*_K variable in tokens, or null when unset or not a whole number (the hook's env_k). */
function envTokens(v: string | undefined): number | null {
  if (v === undefined || !/^\s*[+-]?\d+\s*$/.test(v)) return null
  return Number(v.trim()) * 1000
}

/** The chat size from which the hold applies: DHV_COLD_K, else DHV_HANDOFF_FIRST_K, else 200k. */
export function coldLine(coldK: string | undefined, firstK: string | undefined): number {
  return envTokens(coldK) ?? envTokens(firstK) ?? COLD_LINE
}

/** Whether the person left the cold hold on in /start (dhv-kit.json `cold_hold`, on by default). Throws on bad JSON. */
export function coldHoldFromSettings(text: string): boolean {
  const parsed: unknown = JSON.parse(text.replace(/^﻿/, ''))
  if (typeof parsed !== 'object' || parsed === null) return true
  const p = parsed as Record<string, unknown>
  return 'cold_hold' in p ? isTruthy(p.cold_hold) : true
}

/**
 * True when the person's own settings.json already runs a cold gate on
 * UserPromptSubmit (a personal one, or the context-coach installer's): the
 * hook stands down then, and so does the band, or they would be asked twice.
 */
export function hasOwnColdGate(settingsText: string): boolean {
  try {
    const parsed = JSON.parse(settingsText.replace(/^﻿/, '')) as Record<string, unknown>
    const hooks = (parsed?.hooks ?? {}) as Record<string, unknown>
    const groups: unknown[] = Array.isArray(hooks.UserPromptSubmit) ? hooks.UserPromptSubmit : []
    const cmds = groups
      .flatMap(g => {
        const list = (g as Record<string, unknown> | null)?.hooks
        return Array.isArray(list) ? list : []
      })
      .map(h => String((h as Record<string, unknown> | null)?.command ?? ''))
      .join(' ')
    return cmds.includes('cold-cache-gate') || cmds.includes('context-coach')
  } catch {
    return false
  }
}

/** The hook's safe(): the session id as it appears in the marker's file name. */
export function safeId(sid: string): string {
  return (sid || 'unknown').replace(/[^\w-]/g, '')
}

/** "75 minutes" / "3 hours", as the hook words how long the chat stood. */
export function awayText(lang: Lang, idleMin: number): string {
  if (idleMin < 120) {
    const m = Math.trunc(idleMin)
    return lang === 'he' ? `${m} דקות` : `${m} minutes`
  }
  const h = (idleMin / 60).toFixed(0)
  return lang === 'he' ? `${h} שעות` : `${h} hours`
}

/** The dialog's question: what happened, the cheaper way on, then "send anyway?". */
export function coldQuestion(lang: Lang, idleMin: number, isNotesCurrent: boolean): string {
  const w = COLD_WORDS[lang]
  return w.head(awayText(lang, idleMin)) + (isNotesCurrent ? w.current : w.none)
}

/**
 * Once a handoff has saved the notes, a question card offers the fresh chat:
 * "then type /clear" was a step people had to remember (10.12). In 0.7.5 the
 * Handoff button turned into New chat instead; Dan (14.12): a card people see
 * clearly, the button always reads Handoff / סיכום.
 */
export const NEW_CHAT_WORDS = {
  en: {
    // the box's line; an arrow drawn beside it points at the buttons (inside the text it can land on the wrong side)
    text: 'Chat summarised. For a new chat', // shorter than the Hebrew (Dan, 14.12)
    // a long arrow, head at the buttons (Dan, 14.12: 'much longer')
    arrow: '────────────→',
    yes: 'New chat',
    no: 'Stay here',
    typeClear: 'To open the new chat, type /clear.',
  },
  he: {
    text: "הצ'אט סוכם. לפתיחת צ'אט חדש שממשיך מאיפה שעצרנו",
    arrow: '←────────────',
    yes: "צ'אט חדש",
    no: 'להישאר כאן',
    typeClear: "כדי לפתוח צ'אט חדש הקלידו /clear.",
  },
} as const

/**
 * How a reply that saved notes to HANDOFF.md ends: the handoff skill's closing
 * line in each language (the dhv-team hook's BANNERS), and the maintainer's own.
 * The file alone is not enough: /start and /kickoff create HANDOFF.md too, and
 * a new chat offered in the middle of the tour would throw the tour away.
 */
const NOTES_BANNERS = [
  '\u{1F6D1} **Notes saved to HANDOFF.md',
  '\u{1F6D1} **הסיכום נשמר ב-HANDOFF.md',
  '\u{1F6D1} **Handoff done (',
] as const

/**
 * The skill or typed command is a handoff: the kit's (`dhv-team:handoff`) or a
 * person's own `handoff`. Counted however it started, because Claude does not
 * always end the reply with the closing line: on 13.12 "The handoff is saved in
 * HANDOFF.md." asked nothing. A typed /handoff raises no skill event, only the
 * prompt's command (seen 13.12 on engine 2.1.345), so both are checked.
 */
export function isHandoffSkill(skill: string): boolean {
  return /(^|:)handoff$/.test(skill)
}

/** The turn's answer closes a handoff whose notes went to a file. */
export function isHandoffAnswer(answer: string): boolean {
  return NOTES_BANNERS.some(b => answer.includes(b))
}

/** How long after a turn ends the row looks for fresh notes: the turn itself must not wait on it. */
export const NEW_CHAT_DELAY_MS = 500

/** The file is a notes file: HANDOFF.md, in any case (Windows does not tell them apart). */
export function isNotesFile(path: string): boolean {
  return /(^|[\\/])handoff\.md$/i.test(path)
}

/** The folder holding `path`, written the way `sameFolder` compares. */
export function folderOf(path: string): string {
  return parentDir(path) ?? path
}

/** Two folders are the same one: slashes either way, case ignored, no trailing slash. */
export function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

/** This row's version, written into the trace: bump it with .claude-plugin/plugin.json. */
export const ROW_VERSION = '0.10.1'

// ---- the kit's own updates -------------------------------------------------
// After an update, the first chat shows a box under the row with the guide (Dan, 15.12:
// "every time it is updated"); a first install shows none, the Start button and tour own
// that moment. Once a day the row asks GitHub for the kit's versions, and only when a newer
// kit is out does an Update kit button appear (Dan, 15.12: the row is full, a button should
// mean action). Its press puts the guide's install message in the box: colleagues update
// only by sending Claude that message, which keeps a picked-parts choice too.

/** The kit's two versions: dhv-team's (the number people see) and the row's own. */
export type KitVersions = { team: string; band: string }

/** What the row remembers about the kit, in ~/.claude/state (a store may not survive a reinstall). */
export type KitMemory = {
  /** The versions the after-update box was last shown or remembered for (kitKey). */
  seen?: string
  /** When GitHub last answered (ms); asked again a day later. */
  checkedAt?: number
  /** The versions GitHub had then. */
  remote?: KitVersions
}

export const CHECK_EVERY_MS = 24 * 60 * MINUTE
/** How long after a chat starts the row asks GitHub: never on the start path itself. */
export const CHECK_DELAY_MS = 5_000

export const KIT_WORDS = {
  en: {
    updated: (v: string) => `The kit was updated to version ${v}. What's in it and how to use it`,
    // a long arrow, head at the buttons, as in the new-chat box
    arrow: '────────────→',
    guide: 'Guide',
    close: 'Close',
    guideTitle: 'The kit guide',
    noGuide: 'The /guide command is not set up on this computer.',
    update: 'Update kit',
    emptyBox: 'Empty the prompt box, then press Update kit again.',
    sendThis: 'To update the kit, send Claude this message: ',
  },
  he: {
    updated: (v: string) => `הערכה עודכנה לגרסה ${v}. מה יש בה ואיך עובדים איתה`,
    arrow: '←────────────',
    guide: 'המדריך',
    close: 'סגירה',
    guideTitle: 'מדריך הערכה',
    noGuide: 'הפקודה /guide לא מותקנת במחשב הזה.',
    update: 'עדכון ערכה',
    emptyBox: 'רוקנו את תיבת ההקלדה ולחצו שוב על עדכון ערכה.',
    sendThis: 'כדי לעדכן את הערכה, שלחו ל-Claude את ההודעה הזו: ',
  },
} as const

/**
 * The guide's install message, word for word (ASK_HE / ASK_EN in the project's
 * docs/tutorial-samples/gen.py, which refuses to build when these differ): that wording passed Auto mode.
 */
export const ASK_WORDS = {
  he: 'תתקין לי את ערכת הצוות של DHV. קובץ ההתקנה:',
  en: 'Install the DHV team kit for me. The install file:',
} as const

/** The message the Update kit button puts in the box, for the repository the kit came from. */
export function installMessage(lang: Lang, repo: string): string {
  return `${ASK_WORDS[lang]}\n${installUrl(repo)}`
}

/** The installer's address in a repository ("owner/name"). */
export function installUrl(repo: string): string {
  return `https://raw.githubusercontent.com/${repo}/main/install.ps1`
}

/** Where GitHub keeps a plugin's manifest in that repository. */
export function manifestUrl(repo: string, plugin: 'dhv-team' | 'dhv-band'): string {
  return `https://raw.githubusercontent.com/${repo}/main/plugins/${plugin}/.claude-plugin/plugin.json`
}

/**
 * The repository the kit was installed from, as its own install.ps1 names it ("owner/name").
 * The test publish rewrites that file alone, so a test PC asks and updates from the test repo.
 */
export function repoFromInstaller(text: string): string | null {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/archive\/refs\/heads\/main\.zip/.exec(text)
  return m?.[1] ?? null
}

/** A manifest's version ("3.1.8"), or null when the text is not one. */
export function versionFromManifest(text: string): string | null {
  try {
    const v = (parseSettings(text) as Record<string, unknown> | null)?.version
    return typeof v === 'string' && /^\d+(\.\d+)*$/.test(v.trim()) ? v.trim() : null
  } catch {
    return null
  }
}

/** Compares two versions part by part as numbers, so 0.10.0 comes after 0.9.1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

/** One string for the pair, what the row remembers as seen. */
export function kitKey(v: KitVersions): string {
  return `${v.team}+${v.band}`
}

/** The version people see (dhv-team's) in a kitKey. */
export function teamVersionOf(key: string): string {
  return key.split('+')[0] ?? key
}

/** GitHub has a newer kit: either part newer than what is on this PC. */
export function isNewerKit(remote: KitVersions, local: KitVersions): boolean {
  return compareVersions(remote.team, local.team) > 0 || compareVersions(remote.band, local.band) > 0
}

/**
 * At a chat's start: show the after-update box, only remember the versions, or nothing.
 * Nothing while the kit on disk is not the row that is running (installed, Claude not yet
 * restarted); remember only on a first install (no versions seen and no /start stage done).
 */
export function updatedVerdict(
  seen: string | undefined,
  local: KitVersions,
  rowVersion: string,
  isNewPerson: boolean,
): 'show' | 'remember' | 'none' {
  if (local.band !== rowVersion) return 'none'
  if (seen === kitKey(local)) return 'none'
  if (seen === undefined && isNewPerson) return 'remember'
  return 'show'
}

/** The Update kit button shows: GitHub is newer, and the kit on disk is the row that runs. */
export function isUpdateWaiting(remote: KitVersions | undefined, local: KitVersions, rowVersion: string): boolean {
  return remote !== undefined && local.band === rowVersion && isNewerKit(remote, local)
}

/** The row's kit memory from its file; an unreadable file is an empty memory. */
export function parseKitMemory(text: string): KitMemory {
  try {
    const p = parseSettings(text) as Record<string, unknown> | null
    if (typeof p !== 'object' || p === null) return {}
    const out: KitMemory = {}
    if (typeof p.seen === 'string') out.seen = p.seen
    if (typeof p.checkedAt === 'number' && Number.isFinite(p.checkedAt)) out.checkedAt = p.checkedAt
    const r = p.remote as Record<string, unknown> | undefined
    if (typeof r?.team === 'string' && typeof r?.band === 'string') out.remote = { team: r.team, band: r.band }
    return out
  } catch {
    return {}
  }
}

/** A line the app prints to a Hebrew reader (a toast) sits in a right-to-left isolate: an English lead-in once scrambled one (6.12). */
export function rtlLine(lang: Lang, text: string): string {
  return lang === 'he' ? `⁧${text}⁩` : text
}

/** GitHub is asked again once a day; never asked yet counts as due. */
export function isCheckDue(memory: KitMemory, now: number): boolean {
  return memory.checkedAt === undefined || now - memory.checkedAt >= CHECK_EVERY_MS || now < memory.checkedAt
}

/** Lines kept in the trace file: the newest, so one failed run is always there to read. */
export const TRACE_MAX_LINES = 200

/**
 * One trace line: the time, the step and plain facts (true/false, numbers, names),
 * never what the person or Claude wrote.
 */
export function traceLine(at: number, step: string, facts: Record<string, boolean | number | string> = {}): string {
  const parts = Object.entries(facts).map(([k, v]) => `${k}=${String(v)}`)
  return [new Date(at).toISOString(), step, ...parts].join(' ')
}

/** The trace file's text with `line` added, cut to the newest `max` lines. */
export function cappedLog(old: string, line: string, max: number = TRACE_MAX_LINES): string {
  const lines = old.split(/\r?\n/).filter(l => l !== '')
  lines.push(line)
  return lines.slice(-max).join('\n') + '\n'
}

/**
 * Notes were saved by the turn that just ended: the file changed after the turn
 * began, and this version of it was not asked about before (one question per save).
 */
export function isNotesNewlySaved(savedAt: number | null, turnStartedAt: number, askedFor: number): boolean {
  return savedAt !== null && turnStartedAt > 0 && savedAt >= turnStartedAt && savedAt > askedFor
}

/** The folder above `p`, or null at a drive or file-system root. */
export function parentDir(p: string): string | null {
  const t = p.replace(/[\\/]+$/, '')
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'))
  if (i < 0) return null
  const up = t.slice(0, i)
  if (up === '') return '/'
  return /^[A-Za-z]:$/.test(up) ? up + '\\' : up
}
