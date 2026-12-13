// dhv-band: one quiet row above the prompt.
// 1. how long the chat's short-term memory (the prompt cache) stays warm,
// 2. how full the chat is, 3. on a pay-per-use seat only: what the chat has
// cost in dollars, and the monthly budget used when the gateway reports it,
// 4. a keep-warm switch, 5. a save-notes button (runs /handoff),
// 6. a Start button (runs /start) until the person finished a first /start stage,
// 7. before a message to a long chat gone cold: a question with a "send anyway"
// button (the dhv-team hook's text hold stays beneath it, for when no one answers),
// 8. once a handoff turn has saved notes: one question, and a yes opens the fresh chat (/clear).
// Every reader fails soft: an error leaves the row empty, never the chat broken.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit, Timer } from 'claude-code'

import type { Lang, Reply, Warm } from '../types'
import {
  COLD_TAIL_BYTES,
  COLD_WORDS,
  MINUTE,
  NEW_CHAT_DELAY_MS,
  NEW_CHAT_WORDS,
  WARM_OFF,
  WORDS,
  budgetText,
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
const usd = atom({ plugin: 'dhv-band', key: 'usd' } as const, null as number | null)
const budget = atom({ plugin: 'dhv-band', key: 'budget' } as const, null as number | null)
const isPaid = atom({ plugin: 'dhv-band', key: 'isPaid' } as const, false)
const warm = atom({ plugin: 'dhv-band', key: 'warm' } as const, WARM_OFF as Warm, {
  shape: 'warm-1',
})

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
  // Start was pressed: /start is running, so the button stays away this session
  startPressed: false,
  // keep-warm refreshed the cache since the last reply: the log does not show
  // it, so the dhv-team hook would call the chat cold when it is not
  isRefreshedSinceReply: false,
  // what decides whether dollars are shown (isPaidSeat)
  seat: null as string | null,
  baseUrl: undefined as string | undefined,
  windows: [] as string[],
  // the new-chat question after notes are saved: when the main turn began, which
  // save was already asked about, and whether the question is open right now
  turnStartedAt: 0,
  notesAskedFor: 0,
  isAsking: false,
  // a handoff skill ran since the last main turn ended (its reply may lack the closing line)
  isHandoffRun: false,
  offerTimer: undefined as Timer | undefined,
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
    await update($, lang, () => langFromSettings(text))
    await update($, needsStart, () => !mod.startPressed && needsStartFromSettings(text))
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

/** Run a kit command by name, or toast that it is missing. */
async function runCommand($: $, want: string, missing: string): Promise<void> {
  const commands = await $.command.list()
  const name = commandName(
    commands.map(c => c.name),
    want,
  )
  if (name === null) {
    $.ui.toast(missing)
    return
  }
  void $.command.run({ command: name }).catch(() => $.ui.toast(missing))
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
 * The turn that just ended closed a handoff (its answer says so) and saved the
 * notes: ask once whether to open the fresh chat, and on a yes run /clear, so
 * nobody has to remember to type it. Runs off a timer, never inside the turn's
 * own hook (a command cannot be run from there).
 * Notes saved outside this chat's folder (a chat with no work folder) get no
 * question: a fresh chat here would not be handed them.
 */
async function offerNewChat($: $): Promise<void> {
  if (mod.isWorking || mod.isAsking) return // the person already went on
  const language = await read($, lang)
  if (language === null) return
  const savedAt = await notesSavedAt($, await $.session.cwd())
  if (savedAt === null || !isNotesNewlySaved(savedAt, mod.turnStartedAt, mod.notesAskedFor)) return
  mod.notesAskedFor = savedAt
  mod.isAsking = true
  const w = NEW_CHAT_WORDS[language]
  let answer: string
  try {
    answer = await $.ui.ask(w.question, { options: [w.yes, w.no], header: w.header })
  } catch {
    return // closed, or nobody to ask: the chat stays as it is
  } finally {
    mod.isAsking = false
  }
  if (answer !== w.yes) return
  // the built-in command, as if the person typed it; refused: say what to type
  await $.command.run({ command: 'clear' }).catch(() => $.ui.toast(w.typeClear))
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
      mod.turnStartedAt = await $.clock.now().catch(() => 0)
    }

    return next(e)
  })

  // a handoff skill, typed, from the button or run by Claude on plain words; the
  // flag is cleared only when the main turn ends (a typed /handoff may expand before turn.start)
  on('skill.prompt', async ($, e, next) => {
    if (isHandoffSkill(e.skill)) mod.isHandoffRun = true

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      mod.isWorking = false
      // /start may have just saved a language or finished a stage
      await loadLanguage($)
      // The lifetime is learned from the first step on; if the log had no usage
      // line yet, the next turn gets three fresh tries (before 0.4.0 it began here).
      if ((await read($, ttl)) === null) mod.ttlTries = 0
      // a handoff just closed this turn? asked after the turn is over, not inside its hook
      mod.offerTimer?.cancel()
      const isHandoff = mod.isHandoffRun || (typeof e.answer === 'string' && isHandoffAnswer(e.answer))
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
    if (last === null && fill === null && !offerStart) return next(e)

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
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="row" gap={2}>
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
          // always left to right: "~$0.84" must not turn into "$0.84~" in a Hebrew row
          <Text key="usd" dir="ltr" dimColor>
            {dollars}
          </Text>
        )}
        {paid && used !== null && (
          <Text key="budget" dir={dir} color={used >= 80 ? 'warning' : undefined} dimColor={used < 80}>
            {budgetText(language, used)}
          </Text>
        )}
        {(isWarm || keep.isOn) && (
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
            {/* a Button has no colour of its own: the coloured Text child carries it */}
            <Text dir={dir} color={keep.isOn ? 'success' : 'warning'}>
              {keep.isOn ? words.keepWarmOn : words.keepWarm}
            </Text>
          </Button>
        )}
        {last !== null && (
          // the two checks a colleague would otherwise have to remember to type; each fills
          // the box (the person may add what to check) instead of sending
          <Button
            key="qa"
            label={words.qa}
            dimColor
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
            dimColor
            onPress={async () => {
              await switchWarmOff($)
              await fillCommand($, 'bulletproof', words.noBulletproof)
            }}
          />
        )}
        <Button
          key="handoff"
          label={words.handoff}
          dimColor
          onPress={async () => {
            await switchWarmOff($)
            await runCommand($, 'handoff', words.noHandoff)
          }}
        />
      </Box>
    )
  })
}
