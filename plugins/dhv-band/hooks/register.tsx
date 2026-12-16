// dhv-band: one quiet row above the prompt.
// 1. how long the chat's short-term memory (the prompt cache) stays warm,
// 2. how full the chat is, 3. on a pay-per-use seat only: what the chat has
// cost in dollars, and the monthly budget used when the gateway reports it,
// 4. a keep-warm switch, 5. a save-notes button (runs /handoff),
// 6. a Start button (runs /start) until the person finished a first /start stage,
// 7. before a message to a long chat gone cold: a question with a "send anyway"
// button (the dhv-team hook's text hold stays beneath it, for when no one answers),
// 8. once a handoff turn has saved notes: a framed box under the row offers the fresh chat
// (/clear) or staying; drawn by the row itself, not the app's question card, after which a
// chat on a colleague's PC stayed stuck as working (14.12); the save-notes button never changes,
// 9. a short trace of the handoff steps in ~/.claude/state/dhv-band-trace.log (names and yes/no only).
// 10. the DHVmed logo opens the row (Dan's pick, 14.12), except where parts were picked:
// only the public parts repo installs that way, for people outside DHV (Dan, 16.12).
// 11. the first chat after a kit update: a framed box under the row with the version and a
// Guide button (the guide opens beside the chat; /guide where no pane can open). Once a day
// the row asks GitHub for the kit's versions; only when a newer kit is out does an Update kit
// button appear, which puts the guide's install message in the box (Dan, 15.12).
// Every reader fails soft: an error leaves the row empty, never the chat broken.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit, Timer } from 'claude-code'

import type { Lang, Reply, Warm } from '../types'
import type { KitMemory, KitVersions } from './logic'
import {
  CHECK_DELAY_MS,
  COLD_TAIL_BYTES,
  COLD_WORDS,
  KIT_WORDS,
  MINUTE,
  installMessage,
  isCheckDue,
  isUpdateWaiting,
  kitKey,
  manifestUrl,
  parseKitMemory,
  repoFromInstaller,
  rtlLine,
  teamVersionOf,
  updatedVerdict,
  versionFromManifest,
  NEW_CHAT_DELAY_MS,
  NEW_CHAT_WORDS,
  ROW_VERSION,
  WARM_OFF,
  WORDS,
  budgetText,
  cappedLog,
  folderOf,
  isNotesFile,
  sameFolder,
  traceLine,
  chatColor,
  chatPercent,
  chatText,
  clockText,
  coldHoldFromSettings,
  coldLine,
  coldQuestion,
  commandName,
  costText,
  hasOwnColdGate,
  isHandoffAnswer,
  isHandoffSkill,
  filledDraft,
  isNotesNewlySaved,
  isPaidSeat,
  isRefreshDue,
  hasNotesFromSettings,
  hasTeamFromSettings,
  isPickedFromSettings,
  langFromSettings,
  lastColdStep,
  lifetimeFromTranscript,
  needsStartFromSettings,
  parentDir,
  remainingMs,
  safeId,
  seatFromSettings,
  warmStopReason,
} from './logic'
import { LOGO_PNG } from './logo'

const reply = atom({ plugin: 'dhv-band', key: 'reply' } as const, null as Reply | null, {
  shape: 'reply-1',
})
const ttl = atom({ plugin: 'dhv-band', key: 'ttl' } as const, null as number | null)
const percent = atom({ plugin: 'dhv-band', key: 'percent' } as const, null as number | null)
const nowAtom = atom({ plugin: 'dhv-band', key: 'now' } as const, 0)
const lang = atom({ plugin: 'dhv-band', key: 'lang' } as const, 'he' as Lang | null)
const isBroken = atom({ plugin: 'dhv-band', key: 'isBroken' } as const, false)
const isHidden = atom({ plugin: 'dhv-band', key: 'isHidden' } as const, false)
const needsStart = atom({ plugin: 'dhv-band', key: 'needsStart' } as const, false)
const showLogo = atom({ plugin: 'dhv-band', key: 'showLogo' } as const, true)
const usd = atom({ plugin: 'dhv-band', key: 'usd' } as const, null as number | null)
const budget = atom({ plugin: 'dhv-band', key: 'budget' } as const, null as number | null)
const isPaid = atom({ plugin: 'dhv-band', key: 'isPaid' } as const, false)
// the new-chat box is on screen: set once notes are saved, cleared by a press or the next message
const isOffering = atom({ plugin: 'dhv-band', key: 'isOffering' } as const, false)
const warm = atom({ plugin: 'dhv-band', key: 'warm' } as const, WARM_OFF as Warm, {
  shape: 'warm-1',
})
// the after-update box (the version it names), the Update kit button, and the guide pane's text
const updated = atom({ plugin: 'dhv-band', key: 'updated' } as const, null as string | null)
const updateWaiting = atom({ plugin: 'dhv-band', key: 'isUpdateWaiting' } as const, false)
const guideText = atom({ plugin: 'dhv-band', key: 'guide' } as const, null as string | null)

/** The pane the guide opens in, beside the chat. */
const GUIDE_PANE = 'dhv-kit-guide'

// Who counts as the person sending a message (keep-warm stops then).
const PERSON = new Set(['composer', 'bridge', 'sdk', 'slack-ping'])
// Kept as short as possible: the fork re-reads the cached chat, adds nothing to it.
const KEEP_WARM_PROMPT =
  'Cache keep-alive check. You have no tools. Reply with the single word OK straight away, without thinking it over.'

type $ = EngineInterface

// Module variables start over on a reload; they hold nothing a drawing reads.
// (Helpers that take `$` must be top-level function declarations: validate
// follows `$` only into those.)
const mod = {
  stopTicker: undefined as Timer | undefined,
  isWorking: false,
  isForking: false,
  transcriptPath: '',
  ttlTries: 0,
  // the kit's team part is here (no picked-parts list says otherwise): Start is only offered with it
  hasTeam: true,
  // a hook hands a fresh chat its notes (the team part or the handoff part): the cold-chat
  // question and the new-chat box are only offered then
  hasNotes: true,
  // Start was pressed: /start is running, so the button stays away this session
  startPressed: false,
  // keep-warm refreshed the cache since the last reply: the log does not show
  // it, so the dhv-team hook would call the chat cold when it is not
  isRefreshedSinceReply: false,
  // what decides whether dollars are shown (isPaidSeat)
  seat: null as string | null,
  baseUrl: undefined as string | undefined,
  windows: [] as string[],
  // the new-chat question after notes are saved: when the main turn began, and
  // whether this turn wrote HANDOFF.md in the chat's own folder
  turnStartedAt: 0,
  isNotesWrittenHere: false,
  // a handoff ran since the last main turn ended: typed, the button or the skill (its reply may lack the closing line)
  isHandoffRun: false,
  offerTimer: undefined as Timer | undefined,
  // trace lines are written one after another, never two at once
  traceChain: Promise.resolve() as Promise<void>,
  // the kit folder this row came from (its repo or ~/.claude/dhv-kit), and the repository its installer names
  kitRoot: null as string | null,
  kitRepo: null as string | null,
  checkTimer: undefined as Timer | undefined,
  // the after-update box reached a screen (set while drawing; a drawing may not write state)
  isKitBoxDrawn: false,
}

async function loadLanguage($: $): Promise<void> {
  try {
    const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
    if (home === undefined) {
      await update($, lang, () => 'he')
      return
    }
    const path = `${home.replace(/[\\/]+$/, '')}/.claude/dhv-kit.json`
    if (!(await $.fs.exists(path))) {
      // no settings file: /start has never run
      await update($, lang, () => 'he')
      await update($, needsStart, () => !mod.startPressed)
      return
    }
    const text = await $.fs.read(path)
    mod.hasTeam = hasTeamFromSettings(text)
    mod.hasNotes = hasNotesFromSettings(text)
    await update($, showLogo, () => !isPickedFromSettings(text))
    await update($, lang, () => langFromSettings(text))
    await update($, needsStart, () => mod.hasTeam && !mod.startPressed && needsStartFromSettings(text))
    mod.seat = seatFromSettings(text)
    await judgeSeat($)
  } catch {
    // unreadable or malformed settings: the row stays empty
    await update($, lang, () => null).catch(() => undefined)
    await update($, needsStart, () => false).catch(() => undefined)
  }
}

async function judgeSeat($: $): Promise<void> {
  const paid = isPaidSeat(mod.seat, mod.baseUrl, mod.windows)
  await update($, isPaid, () => paid)
}

/** The cost and the budget windows, from `$.session.usage()` or a `session.measure` event. */
async function takeUsage(
  $: $,
  cost: { usd: number } | undefined,
  rateLimits: ReadonlyArray<SessionRateLimit>,
): Promise<void> {
  mod.windows = rateLimits.map(r => r.kind)
  const spend = rateLimits.find(r => r.kind === 'spend_limit')
  await update($, budget, () => spend?.percentUsed ?? null)
  if (cost !== undefined) {
    const v = cost.usd
    await update($, usd, () => v)
  }
  await judgeSeat($)
}

async function learnLifetime($: $): Promise<void> {
  if (mod.ttlTries >= 3) return
  mod.ttlTries += 1
  if (mod.transcriptPath === '') {
    // The usage breakdown (one-hour or five-minute lifetime) is only in the
    // transcript. The engine names it directly: no Stop hook needed, so the
    // org's security plugin running first on Stop cannot skip the band (2.12).
    // No path: the clock keeps the one-hour default rather than empty the row.
    mod.transcriptPath = await $.session
      .info()
      .then(i => i.transcriptPath)
      .catch(() => '')
    if (mod.transcriptPath === '') return
  }
  try {
    // the end of the log only: a whole read is refused past 4 MiB, which a long chat's log passes
    const found = lifetimeFromTranscript(await readTail($, mod.transcriptPath))
    if (found !== null) await update($, ttl, () => found)
  } catch {
    await update($, isBroken, () => true).catch(() => undefined)
  }
}

async function keepWarm($: $, now: number, left: number): Promise<void> {
  const state = await read($, warm)
  if (!state.isOn) return
  if (warmStopReason(state, now, left) !== null) {
    await update($, warm, () => WARM_OFF)
    return
  }
  if (mod.isWorking || mod.isForking || !isRefreshDue(state, now, left)) return
  mod.isForking = true
  try {
    await update($, warm, w => ({ ...w, lastTryAt: now }))
    const r = await $.model.fork({ prompt: KEEP_WARM_PROMPT })
    // A refresh counts only when the cache actually served the chat.
    const isServed = r.isAnswered && r.usage.cache_read_input_tokens > 0
    const after = await $.clock.now()
    const current = await read($, warm)
    if (!current.isOn) return // switched off meanwhile (the person typed)
    if (isServed) {
      mod.isRefreshedSinceReply = true
      await update($, reply, () => ({ at: after }))
      await update($, warm, w => ({ ...w, refreshes: w.refreshes + 1, failures: 0 }))
    } else {
      await update($, warm, w => ({ ...w, failures: w.failures + 1 }))
    }
    const next = await read($, warm)
    if (warmStopReason(next, after, 1) !== null) await update($, warm, () => WARM_OFF)
  } catch {
    await update($, warm, w => ({ ...w, failures: w.failures + 1 })).catch(() => undefined)
  } finally {
    mod.isForking = false
  }
}

async function tick($: $): Promise<void> {
  const now = await $.clock.now()
  const last = await read($, reply)
  if (last === null) return
  await update($, nowAtom, () => now)
  if ((await read($, ttl)) === null) await learnLifetime($)
  const left = remainingMs(now, last.at, await read($, ttl))
  await keepWarm($, now, left)
}

/** Run a kit command by name, or toast that it is missing; false when it is missing. */
async function runCommand($: $, want: string, missing: string): Promise<boolean> {
  const commands = await $.command.list()
  const name = commandName(
    commands.map(c => c.name),
    want,
  )
  if (name === null) {
    $.ui.toast(missing)
    return false
  }
  void $.command.run({ command: name }).catch(() => $.ui.toast(missing))
  return true
}

/**
 * One line in the trace file, after the lines before it. Names and yes/no only;
 * a failed write is dropped, never shown (the row must not break over a log).
 */
async function trace($: $, step: string, facts: Record<string, boolean | number | string> = {}): Promise<void> {
  mod.traceChain = mod.traceChain.then(() => writeTrace($, step, facts))
  await mod.traceChain
}

async function writeTrace($: $, step: string, facts: Record<string, boolean | number | string>): Promise<void> {
  try {
    const home = await homeDir($)
    if (home === undefined) return
    const path = `${home}/.claude/state/dhv-band-trace.log`
    const old = (await $.fs.exists(path)) ? await $.fs.read(path) : ''
    await $.fs.write(path, cappedLog(old, traceLine(await $.clock.now(), step, facts)))
  } catch {
    // no trace this time
  }
}

/** A Write or Edit of HANDOFF.md in the chat's own folder: the notes a fresh chat here is handed. */
async function noteWrite($: $, path: string, isFailed: boolean): Promise<void> {
  if (isFailed || !isNotesFile(path)) return
  const isHere = sameFolder(folderOf(path), await $.session.cwd())
  if (isHere) mod.isNotesWrittenHere = true
  await trace($, 'notes-write', { here: isHere })
}

/**
 * Put a kit command in the prompt box, in front of the draft, without sending
 * it. Where no box takes it (a surface with its own box, a dialog open) the
 * command runs as before; an unanswered fill may have landed, so nothing more.
 */
async function fillCommand($: $, want: string, missing: string): Promise<void> {
  const name = commandName(
    (await $.command.list()).map(c => c.name),
    want,
  )
  if (name === null) {
    $.ui.toast(missing)
    return
  }
  const box = await $.prompt.read()
  const r = await $.prompt.fill({ text: filledDraft(name, box.text), mode: 'replace' })
  if (!r.isFilled && r.reason !== 'unanswered') {
    void $.command.run({ command: name }).catch(() => $.ui.toast(missing))
  }
}

/** The last COLD_TAIL_BYTES of a file, the same window the dhv-team hook reads. */
async function readTail($: $, path: string): Promise<string> {
  const stat = await $.fs.stat(path)
  if (stat.kind !== 'file') return ''
  const offset = Math.max(0, stat.size - COLD_TAIL_BYTES)
  return $.fs.read(path, { offset, length: COLD_TAIL_BYTES })
}

/** The home folder, as the hook's expanduser("~") finds it. */
async function homeDir($: $): Promise<string | undefined> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  return home?.replace(/[\\/]+$/, '')
}

/**
 * The hook's find_handoff and its "notes written at the end of the work"
 * test: the nearest HANDOFF.md from the chat's folder up to its repo's top
 * (the folder alone outside a repo), saved no earlier than 5 minutes before
 * the last reply.
 */
async function isNotesCurrent($: $, cwd: string, lastReplyAt: number): Promise<boolean> {
  const savedAt = await notesSavedAt($, cwd)
  return savedAt !== null && savedAt >= lastReplyAt - 5 * MINUTE
}

/** When the nearest HANDOFF.md (the one a fresh chat here is handed) was last saved; null with none. */
async function notesSavedAt($: $, cwd: string): Promise<number | null> {
  const chain: string[] = []
  let d: string | null = cwd
  while (d !== null) {
    chain.push(d)
    if (await $.fs.exists(`${d.replace(/[\\/]+$/, '')}/.git`)) break
    const up = parentDir(d)
    if (up === null || up === d) {
      chain.splice(1) // no repo above: the chat's folder only
      break
    }
    d = up
  }
  for (const folder of chain) {
    const path = `${folder.replace(/[\\/]+$/, '')}/HANDOFF.md`
    if (!(await $.fs.exists(path))) continue
    const stat = await $.fs.stat(path)
    if (stat.kind === 'file') return stat.mtimeMs
  }
  return null
}

/**
 * The turn that just ended was a handoff and saved the notes: a box under the row
 * offers the fresh chat, so nobody has to remember /clear. Notes count as saved
 * when this turn wrote HANDOFF.md in the chat's folder, or the nearest
 * HANDOFF.md changed during the turn. Notes saved outside this chat's folder (a
 * chat with no work folder) get no box: a fresh chat here would not be handed
 * them. Runs off a timer, after the turn's hook.
 */
async function offerNewChat($: $): Promise<void> {
  if (mod.isWorking) {
    await trace($, 'offer', { skipped: 'working' })
    return // the person already went on
  }
  let isSaved = mod.isNotesWrittenHere
  if (!isSaved) {
    const savedAt = await notesSavedAt($, await $.session.cwd()).catch(() => null)
    isSaved = isNotesNewlySaved(savedAt, mod.turnStartedAt, 0)
  }
  await trace($, 'offer', { notesSaved: isSaved, byWrite: mod.isNotesWrittenHere })
  // a fresh chat is handed the notes only by the team part's hook or the handoff part's
  if (isSaved && mod.hasNotes) await update($, isOffering, () => true)
}

/**
 * The fresh chat: /clear, as if the person typed it. Refused: /clear goes into
 * an empty prompt box for one Enter; a draft there is never replaced, a line
 * says what to type instead.
 */
async function openNewChat($: $, w: { typeClear: string }): Promise<void> {
  try {
    await $.command.run({ command: 'clear' })
    await trace($, 'new-chat', { way: 'clear' })
    return
  } catch {
    // refused: the box, below
  }
  try {
    const box = await $.prompt.read()
    if (box.text.trim() === '' && (await $.prompt.fill({ text: '/clear', mode: 'replace' })).isFilled) {
      await trace($, 'new-chat', { way: 'box' })
      return
    }
  } catch {
    // no box here: the line, below
  }
  $.ui.toast(w.typeClear)
  await trace($, 'new-chat', { way: 'told' })
}

type ColdVerdict = {
  lang: Lang
  stamp: string
  idleMin: number
  isNotesCurrent: boolean
  /** The hook's marker file: holding the stamp, the hook lets the message through. */
  marker: string
}

/**
 * Whether this message would re-store a long chat gone cold, judged as the
 * dhv-team hook judges it; null lets it through. Warm by the band's own clock
 * after a real reply: nothing is read.
 */
async function judgeCold($: $): Promise<ColdVerdict | null> {
  const now = await $.clock.now()
  const last = await read($, reply)
  const isClockWarm = last !== null && remainingMs(now, last.at, await read($, ttl)) > 0
  if (isClockWarm && !mod.isRefreshedSinceReply) return null
  const home = await homeDir($)
  if (home === undefined) return null
  let language: Lang = 'he'
  const kit = `${home}/.claude/dhv-kit.json`
  if (await $.fs.exists(kit)) {
    const text = await $.fs.read(kit)
    if (!coldHoldFromSettings(text)) return null // switched off in /start
    if (!hasNotesFromSettings(text)) return null // parts picked without a notes hook behind the question
    language = langFromSettings(text.replace(/^﻿/, ''))
  }
  // the person's own settings, where Claude Code reads them (the hook's own_hooks): a second profile's folder when set
  const profile = (await $.env.get('CLAUDE_CONFIG_DIR'))?.replace(/[\\/]+$/, '')
  const own = profile ? `${profile}/settings.json` : `${home}/.claude/settings.json`
  if ((await $.fs.exists(own)) && hasOwnColdGate(await $.fs.read(own))) return null
  if (mod.transcriptPath === '') mod.transcriptPath = (await $.session.info()).transcriptPath
  if (mod.transcriptPath === '') return null
  const step = lastColdStep(await readTail($, mod.transcriptPath))
  const line = coldLine(await $.env.get('DHV_COLD_K'), await $.env.get('DHV_HANDOFF_FIRST_K'))
  if (step === null || step.size < line) return null
  const then = Date.parse(step.stamp)
  if (!Number.isFinite(then)) return null
  const idleMin = (now - then) / MINUTE
  if (idleMin < step.minutes) return null
  const marker = `${home}/.claude/state/dhv-cold-${safeId(await $.session.id())}.txt`
  if ((await $.fs.exists(marker)) && (await $.fs.read(marker)).trim() === step.stamp) return null
  if (isClockWarm) {
    // keep-warm kept it warm: let the hook know, or it would hold a warm chat as cold
    await $.fs.write(marker, step.stamp)
    return null
  }
  const notes = await isNotesCurrent($, await $.session.cwd(), then)
  return { lang: language, stamp: step.stamp, idleMin, isNotesCurrent: notes, marker }
}

async function switchWarmOff($: $): Promise<void> {
  const state = await read($, warm)
  if (state.isOn) await update($, warm, () => WARM_OFF)
}

/**
 * The kit folder this row came from: its own repo when loaded from there (a test,
 * --plugin-dir), else the copy the installer keeps in ~/.claude/dhv-kit; null elsewhere.
 */
async function findKitRoot($: $): Promise<string | null> {
  const up = parentDir($.plugin.root)
  const repo = up === null ? null : parentDir(up)
  const home = await homeDir($)
  for (const c of [repo, home === undefined ? null : `${home}/.claude/dhv-kit`]) {
    if (c === null) continue
    const root = c.replace(/[\\/]+$/, '')
    if (await $.fs.exists(`${root}/.claude-plugin/marketplace.json`)) return root
  }
  return null
}

/** The version in a manifest file, or null when it is missing or not one. */
async function readVersionAt($: $, path: string): Promise<string | null> {
  if (!(await $.fs.exists(path))) return null
  return versionFromManifest(await $.fs.read(path))
}

/** The kit's two versions in a kit folder; null when either cannot be read. */
async function readKitVersions($: $, root: string): Promise<KitVersions | null> {
  const team = await readVersionAt($, `${root}/plugins/dhv-team/.claude-plugin/plugin.json`)
  const band = await readVersionAt($, `${root}/plugins/dhv-band/.claude-plugin/plugin.json`)
  return team === null || band === null ? null : { team, band }
}

async function kitMemoryPath($: $): Promise<string | null> {
  const home = await homeDir($)
  return home === undefined ? null : `${home}/.claude/state/dhv-band-kit.json`
}

async function readKitMemory($: $): Promise<KitMemory> {
  const path = await kitMemoryPath($)
  if (path === null || !(await $.fs.exists(path))) return {}
  return parseKitMemory(await $.fs.read(path))
}

/** Saves the kit memory; false when it could not be saved. */
async function writeKitMemory($: $, memory: KitMemory): Promise<boolean> {
  const path = await kitMemoryPath($)
  if (path === null) return false
  try {
    await $.fs.write(path, JSON.stringify(memory, null, 2) + '\n')
    return true
  } catch {
    return false
  }
}

/**
 * At a chat's start: the after-update box once per update, and the Update kit button
 * from GitHub's last answer; GitHub itself is asked a few seconds later, once a day.
 * A first install is remembered at once; an update's box is saved as seen only once
 * it was drawn and then pressed, cleared or followed by a message (markKitBoxSeen),
 * so a chat with no screen (a headless run) cannot use it up.
 */
async function kitAtStart($: $): Promise<void> {
  mod.kitRoot = await findKitRoot($)
  if (mod.kitRoot === null) return
  const installer = `${mod.kitRoot}/install.ps1`
  mod.kitRepo = (await $.fs.exists(installer)) ? repoFromInstaller(await $.fs.read(installer)) : null
  const local = await readKitVersions($, mod.kitRoot)
  if (local === null) return
  const memory = await readKitMemory($)
  const verdict = updatedVerdict(memory.seen, local, ROW_VERSION, await read($, needsStart))
  if (verdict === 'remember') await writeKitMemory($, { ...memory, seen: kitKey(local) })
  if (verdict === 'show') {
    mod.isKitBoxDrawn = false
    await update($, updated, () => kitKey(local))
  }
  if (verdict !== 'none') await trace($, 'kit', { box: verdict === 'show', team: local.team, band: local.band })
  await update($, updateWaiting, () => isUpdateWaiting(memory.remote, local, ROW_VERSION))
  if (mod.kitRepo !== null && isCheckDue(memory, await $.clock.now())) {
    mod.checkTimer?.cancel()
    mod.checkTimer = $.clock.after(CHECK_DELAY_MS, () => {
      void checkForUpdate($).catch(() => undefined)
    })
  }
}

/**
 * The after-update box leaves: a press, the next message or a fresh chat. Saved as seen
 * only when it was drawn; one never drawn (no screen, the row hidden) shows next chat.
 */
async function markKitBoxSeen($: $, how: string): Promise<void> {
  const key = await read($, updated)
  if (key === null) return
  await update($, updated, () => null)
  const isSaved = mod.isKitBoxDrawn && (await writeKitMemory($, { ...(await readKitMemory($)), seen: key }))
  await trace($, 'kit-box', { gone: how, saved: isSaved })
}

/** A version from GitHub, or null on any failure (no network, a company block, a bad answer). */
async function fetchVersion($: $, url: string): Promise<string | null> {
  try {
    const r = await $.http.fetch(url, { timeoutMs: 15_000 })
    return r.ok ? versionFromManifest(r.text) : null
  } catch {
    return null
  }
}

/**
 * Asks GitHub for the kit's versions. A failed check changes nothing and is asked again
 * at the next chat; the trace tells a PC that cannot reach GitHub from an up-to-date one.
 */
async function checkForUpdate($: $): Promise<void> {
  if (mod.kitRoot === null || mod.kitRepo === null) return
  const team = await fetchVersion($, manifestUrl(mod.kitRepo, 'dhv-team'))
  const band = await fetchVersion($, manifestUrl(mod.kitRepo, 'dhv-band'))
  if (team === null || band === null) {
    await trace($, 'update-check', { ok: false })
    return
  }
  const remote = { team, band }
  await writeKitMemory($, { ...(await readKitMemory($)), checkedAt: await $.clock.now(), remote })
  const local = await readKitVersions($, mod.kitRoot)
  const waiting = local !== null && isUpdateWaiting(remote, local, ROW_VERSION)
  await update($, updateWaiting, () => waiting)
  await trace($, 'update-check', { ok: true, waiting, team, band })
}

/** After a turn: once the kit on disk changed (Claude ran the installer), the button goes. */
async function refreshUpdateButton($: $): Promise<void> {
  if (mod.kitRoot === null || !(await read($, updateWaiting))) return
  const local = await readKitVersions($, mod.kitRoot)
  const waiting = local !== null && isUpdateWaiting((await readKitMemory($)).remote, local, ROW_VERSION)
  if (!waiting) await update($, updateWaiting, () => false)
}

/**
 * Update kit: the guide's install message goes into an empty prompt box, for Enter.
 * A draft there is never replaced; where no box takes it, a line shows the message.
 */
async function fillInstallMessage($: $, language: Lang): Promise<void> {
  if (mod.kitRepo === null) return
  const w = KIT_WORDS[language]
  const text = installMessage(language, mod.kitRepo)
  let isFilled = false
  try {
    const box = await $.prompt.read()
    if (box.text.trim() !== '') {
      $.ui.toast(rtlLine(language, w.emptyBox))
      await trace($, 'update', { filled: false, draft: true })
      return
    }
    const r = await $.prompt.fill({ text, mode: 'replace' })
    // unanswered: it may have landed, so no second copy (the type names no reason once filled, hence the cast)
    isFilled = r.isFilled || (r as { reason?: string }).reason === 'unanswered'
  } catch {
    isFilled = false
  }
  if (!isFilled) $.ui.toast(rtlLine(language, w.sendThis + text))
  await trace($, 'update', { filled: isFilled })
}

/**
 * Guide: the guide's own file, beside the chat, at no cost to the usage limit; where no
 * pane opens (or the file is missing), /guide shows it in the chat instead.
 */
async function openGuide($: $, language: Lang): Promise<void> {
  const w = KIT_WORDS[language]
  let isOpen = false
  try {
    const path = mod.kitRoot === null ? null : `${mod.kitRoot}/plugins/dhv-team/skills/guide/guide.${language}.md`
    if (path !== null && (await $.fs.exists(path))) {
      const text = await $.fs.read(path)
      await update($, guideText, () => text)
      isOpen = (await $.ui.open({ id: GUIDE_PANE, title: w.guideTitle, closeOnEscape: true })).isPlaced
      if (!isOpen) await $.ui.close({ id: GUIDE_PANE }).catch(() => undefined)
    }
  } catch {
    isOpen = false
  }
  await trace($, 'guide', { pane: isOpen })
  if (!isOpen) await runCommand($, 'guide', w.noGuide)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({
        name: 'band',
        description: 'Hide or show the row above the prompt',
        argumentHint: 'hide | show',
      })
      const stored = await $.store.get('isHidden')
      await update($, isHidden, () => stored === true)
      mod.baseUrl = await $.env.get('ANTHROPIC_BASE_URL')
      await loadLanguage($)
      const usage = await $.session.usage()
      if (usage.context.tokens !== undefined) {
        const p = chatPercent(usage.context.tokens)
        await update($, percent, () => p)
      }
      await takeUsage($, usage.cost, usage.rateLimits)
    } catch {
      await update($, isBroken, () => true).catch(() => undefined)
    }
    mod.stopTicker?.cancel()
    mod.stopTicker = $.clock.every(1000, () => {
      void tick($).catch(() => undefined)
    })
    // which row is loaded: the first thing to read when a second-PC run shows nothing
    await trace($, 'start', { version: ROW_VERSION, surface: e.surface })
    // the after-update box and the Update kit button: a few small files (GitHub is asked later, on a timer)
    await kitAtStart($).catch(() => undefined)

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      // a new chat: nothing of the old one's clock carries over
      try {
        await update($, reply, () => null)
        await update($, ttl, () => null)
        await update($, percent, () => null)
        await update($, usd, () => null)
        await update($, warm, () => WARM_OFF)
        await update($, isBroken, () => false)
        mod.transcriptPath = ''
        mod.ttlTries = 0
        mod.isRefreshedSinceReply = false
        mod.offerTimer?.cancel()
        mod.turnStartedAt = 0
        mod.isHandoffRun = false
        mod.isNotesWrittenHere = false
        await update($, isOffering, () => false)
        await markKitBoxSeen($, 'new-chat')
      } catch {
        // nothing to undo
      }
    }

    return next(e)
  })

  on('command.run', { command: 'band' }, async ($, e) => {
    const words = WORDS[(await read($, lang)) ?? 'he']
    const arg = e.args.trim().toLowerCase()
    if (arg === 'hide' || arg === 'show') {
      const hide = arg === 'hide'
      await update($, isHidden, () => hide)
      await $.store.set('isHidden', hide)

      return { text: hide ? words.hidden : words.shown }
    }

    return { text: words.usage }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      mod.isWorking = true
      mod.offerTimer?.cancel()
      // the person went on: the box goes, and never clears a chat they carried on in
      if (await read($, isOffering)) {
        await update($, isOffering, () => false)
        await trace($, 'box', { gone: 'next-message' })
      }
      await markKitBoxSeen($, 'next-message')
      mod.turnStartedAt = await $.clock.now().catch(() => 0)
      mod.isNotesWrittenHere = false
    }

    return next(e)
  })

  // a handoff skill expanded (the engine's own account of it, kept beside the Skill tool
  // call below); the flag is cleared only when the main turn ends (a skill may expand before turn.start)
  on('skill.prompt', async ($, e, next) => {
    if (isHandoffSkill(e.skill)) {
      mod.isHandoffRun = true
      await trace($, 'handoff', { by: 'skill' })
    }

    return next(e)
  })

  // Claude running the handoff skill on plain words: on engine 2.1.345 its Skill tool call
  // raised no skill.prompt either (probe, 13.12), so the call itself counts
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (isHandoffSkill(e.skill)) {
      mod.isHandoffRun = true
      await trace($, 'handoff', { by: 'skill-tool' })
    }

    return next(e)
  })

  // Claude writing the notes: HANDOFF.md in the chat's folder is what a fresh chat here picks up
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const r = await next(e)
    await noteWrite($, e.file_path, r.deny !== undefined || r.isError === true).catch(() => undefined)
    return r
  })
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const r = await next(e)
    await noteWrite($, e.file_path, r.deny !== undefined || r.isError === true).catch(() => undefined)
    return r
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      mod.isWorking = false
      // /start may have just saved a language or finished a stage
      await loadLanguage($)
      // Claude may have just run the installer: the Update kit button goes
      await refreshUpdateButton($).catch(() => undefined)
      // The lifetime is learned from the first step on; if the log had no usage
      // line yet, the next turn gets three fresh tries (before 0.4.0 it began here).
      if ((await read($, ttl)) === null) mod.ttlTries = 0
      // a handoff just closed this turn? looked at after the turn is over, not inside its hook
      mod.offerTimer?.cancel()
      const isClosingLine = typeof e.answer === 'string' && isHandoffAnswer(e.answer)
      const isHandoff = mod.isHandoffRun || isClosingLine
      if (isHandoff) {
        await trace($, 'turn-end', {
          handoffRun: mod.isHandoffRun,
          closingLine: isClosingLine,
          notesWrittenHere: mod.isNotesWrittenHere,
        })
      }
      mod.isHandoffRun = false
      if (isHandoff) {
        mod.offerTimer = $.clock.after(NEW_CHAT_DELAY_MS, () => {
          void offerNewChat($).catch(() => undefined)
        })
      }
    }

    return next(e)
  })

  // Each main-thread model response restarts the clock.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (e.agentId !== undefined || r.usage === null) return
    try {
      mod.isRefreshedSinceReply = false
      const at = await $.clock.now()
      await update($, reply, () => ({ at }))
      await update($, nowAtom, () => at)
      await update($, isBroken, () => false)
    } catch {
      await update($, isBroken, () => true).catch(() => undefined)
    }
  })

  on('session.measure', async ($, e, next) => {
    try {
      const t = e.context.tokens
      if (t !== undefined) await update($, percent, () => chatPercent(t))
      await takeUsage($, e.cost, e.rateLimits)
    } catch {
      await update($, isBroken, () => true).catch(() => undefined)
    }

    return next(e)
  })

  // The person's message: keep-warm stops, and a long chat gone cold asks first.
  on('prompt.submit', async ($, e, next) => {
    // a typed /handoff (the kit's or a person's own) raises no skill event, only this command
    if (e.command !== undefined && isHandoffSkill(e.command.name)) {
      mod.isHandoffRun = true
      await trace($, 'handoff', { by: 'command', name: e.command.name })
    }
    if (!PERSON.has(e.origin.kind)) return next(e)
    const isTyped = e.command === undefined && e.isMeta !== true && !e.text.trimStart().startsWith('/')
    // judged before keep-warm switches off; a command (/handoff, /clear) always goes
    const verdict = isTyped ? await judgeCold($).catch(() => null) : null
    await switchWarmOff($).catch(() => undefined)
    if (verdict === null) return next(e)
    const w = COLD_WORDS[verdict.lang]
    let answer: string
    try {
      answer = await $.ui.ask(coldQuestion(verdict.lang, verdict.idleMin, verdict.isNotesCurrent), {
        options: [w.send, w.hold],
        header: w.header,
      })
    } catch {
      // closed, or nobody to ask: the hook beneath holds it as text, once
      return next(e)
    }
    if (answer !== w.send) return { drop: verdict.isNotesCurrent ? w.heldCurrent : w.heldNone }
    // the hook beneath finds its marker and lets this message through
    await $.fs.write(verdict.marker, verdict.stamp).catch(() => undefined)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    if (await read($, isHidden)) return next(e)
    const language = await read($, lang)
    if (language === null || (await read($, isBroken))) return next(e)
    const last = await read($, reply)
    const fill = await read($, percent)
    const offerStart = await read($, needsStart)
    const logo = await read($, showLogo)
    const updatedKey = await read($, updated)
    const waiting = await read($, updateWaiting)
    if (last === null && fill === null && !offerStart && updatedKey === null && !waiting) return next(e)
    // the box reaches a screen: from now on its leaving counts as seen (a module flag: drawing writes no state)
    if (updatedKey !== null) mod.isKitBoxDrawn = true

    const words = WORDS[language]
    const now = Math.max(await read($, nowAtom), last?.at ?? 0)
    const lifetime = await read($, ttl)
    const keep = await read($, warm)
    const clock = last === null ? null : clockText(language, now, last.at, lifetime)
    const isWarm = clock !== null && clock.tone !== 'cold'
    const dir = language === 'he' ? 'rtl' : 'ltr'
    const paid = await read($, isPaid)
    const spent = await read($, usd)
    const dollars = paid && spent !== null ? costText(spent) : null
    const used = await read($, budget)
    const offering = await read($, isOffering)
    const box = NEW_CHAT_WORDS[language]
    const kit = KIT_WORDS[language]
    // Hebrew reads right to left: the box's words at the right edge, its buttons at the left
    const flow = language === 'he' ? 'row-reverse' : 'row'
    const { Box, Button, Image, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" alignItems="center" gap={2}>
        {logo && <Image key="dhv-logo" source={{ png: LOGO_PNG }} columns={8} rows={1} alt="DHVmed" />}
        {offerStart && (
          <Button
            key="start"
            label={words.start}
            variant="primary"
            onPress={async () => {
              mod.startPressed = true
              await update($, needsStart, () => false)
              await runCommand($, 'start', words.noStart)
            }}
          />
        )}
        {clock !== null && (
          <Text
            dir={dir}
            // green while active, yellow near the end, red once off
            color={clock.tone === 'warning' ? 'warning' : clock.tone === 'calm' ? 'success' : 'error'}
          >
            {clock.text}
          </Text>
        )}
        {fill !== null && (
          // shades green to red as the chat fills toward 300K
          <Text dir={dir} color={chatColor(fill)}>
            {chatText(language, fill)}
          </Text>
        )}
        {dollars !== null && (
          // the figure always left to right ("~$0.84" must not turn into "$0.84~"), its label
          // a piece of its own on the side a reader starts from (Dan, 14.12)
          <Box key="usd" flexDirection={flow} gap={1}>
            <Text dir={dir}>{words.cost}</Text>
            <Text dir="ltr">{dollars}</Text>
          </Box>
        )}
        {paid && used !== null && (
          <Text key="budget" dir={dir} color={used >= 80 ? 'warning' : undefined} dimColor={used < 80}>
            {budgetText(language, used)}
          </Text>
        )}
        {(isWarm || keep.isOn) && (
          // the regular colour while off, like the other buttons (Dan, 14.12: orange read as a
          // warning); green once on, where a coloured Text child carries the colour
          <Button
            key="keep-warm"
            label={keep.isOn ? words.keepWarmOn : words.keepWarm}
            variant={keep.isOn ? 'primary' : undefined}
            onPress={async () => {
              const at = await $.clock.now()
              await update($, warm, w =>
                w.isOn ? WARM_OFF : { ...WARM_OFF, isOn: true, startedAt: at },
              )
            }}
          >
            {keep.isOn ? <Text dir={dir} color="success">{words.keepWarmOn}</Text> : undefined}
          </Button>
        )}
        {last !== null && (
          // the two checks a colleague would otherwise have to remember to type; each fills
          // the box (the person may add what to check) instead of sending
          <Button
            key="qa"
            label={words.qa}
            onPress={async () => {
              await switchWarmOff($)
              await fillCommand($, 'qa', words.noQa)
            }}
          />
        )}
        {last !== null && (
          <Button
            key="bulletproof"
            label={words.bulletproof}
            onPress={async () => {
              await switchWarmOff($)
              await fillCommand($, 'bulletproof', words.noBulletproof)
            }}
          />
        )}
        <Button
          key="handoff"
          label={words.handoff}
          onPress={async () => {
            await switchWarmOff($)
            // counted here too: a command the row runs may raise no prompt event
            mod.isHandoffRun = true
            const isRun = await runCommand($, 'handoff', words.noHandoff)
            if (!isRun) mod.isHandoffRun = false
            await trace($, 'handoff', { by: 'button', ran: isRun })
          }}
        />
        {waiting && (
          // at the row's end, only while GitHub has a newer kit (the sample Dan answered, 15.12):
          // the message goes into the box and the person sends it
          <Button
            key="kit-update"
            label={kit.update}
            onPress={async () => {
              await switchWarmOff($)
              await fillInstallMessage($, language)
            }}
          />
        )}
      </Box>
      {offering && (
        // full width, a thin frame: the words with an arrow at the reader's start, the
        // buttons at the far edge, the new chat nearest the words (look Dan chose, 14.12)
        <Box flexGrow={1} flexDirection={flow} justifyContent="space-between" alignItems="center" borderStyle="round" paddingX="md" paddingY="sm" gap={2}>
          <Box flexDirection={flow} alignItems="center" gap={2}>
            <Text dir={dir}>{box.text}</Text>
            {/* ltr: kept in order, so the Hebrew arrow's head stays at the buttons */}
            <Text dir="ltr">{box.arrow}</Text>
          </Box>
          <Box flexDirection={flow} gap={1}>
            <Button
              key="new-chat"
              label={box.yes}
              variant="primary"
              onPress={async () => {
                await update($, isOffering, () => false)
                await trace($, 'box', { press: 'new-chat' })
                await openNewChat($, box)
              }}
            />
            <Button
              key="stay"
              label={box.no}
              onPress={async () => {
                await update($, isOffering, () => false)
                await trace($, 'box', { press: 'stay' })
              }}
            />
          </Box>
        </Box>
      )}
      {updatedKey !== null && (
        // the first chat after an update, drawn like the new-chat box (the look Dan chose, 14.12)
        <Box flexGrow={1} flexDirection={flow} justifyContent="space-between" alignItems="center" borderStyle="round" paddingX="md" paddingY="sm" gap={2}>
          <Box flexDirection={flow} alignItems="center" gap={2}>
            <Text dir={dir}>{kit.updated(teamVersionOf(updatedKey))}</Text>
            <Text dir="ltr">{kit.arrow}</Text>
          </Box>
          <Box flexDirection={flow} gap={1}>
            <Button
              key="kit-guide"
              label={kit.guide}
              variant="primary"
              onPress={async () => {
                await markKitBoxSeen($, 'guide')
                await openGuide($, language)
              }}
            />
            <Button
              key="kit-close"
              label={kit.close}
              onPress={async () => {
                await markKitBoxSeen($, 'close')
              }}
            />
          </Box>
        </Box>
      )}
      </Box>
    )
  })

  // the guide, beside the chat: the guide's own file as written (the /guide skill's rule)
  on('ui.render', { component: 'Pane', requestId: GUIDE_PANE }, async ($, e) => {
    const { Box, Markdown, Text } = $.ui.resolve(e)
    const text = await read($, guideText)

    return (
      <Box flexDirection="column" paddingX="md">
        {text === null ? <Text> </Text> : <Markdown key="guide" text={text} />}
      </Box>
    )
  })
}
