import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  CHECK_DELAY_MS,
  CHECK_EVERY_MS,
  KIT_WORDS,
  compareVersions,
  installMessage,
  isCheckDue,
  isNewerKit,
  isUpdateWaiting,
  kitKey,
  parseKitMemory,
  repoFromInstaller,
  rtlLine,
  updatedVerdict,
  versionFromManifest,
  COLD_WORDS,
  MINUTE,
  NEW_CHAT_DELAY_MS,
  NEW_CHAT_WORDS,
  ROW_VERSION,
  awayText,
  cappedLog,
  folderOf,
  isNotesFile,
  sameFolder,
  traceLine,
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
  langFromSettings,
  lastColdStep,
  hasNotesFromSettings,
  hasTeamFromSettings,
  needsStartFromSettings,
  lifetimeFromTranscript,
  parentDir,
  safeId,
  seatFromSettings,
} from '../hooks/logic'

const T0 = 1_000_000_000

const BAND = {
  plugin: 'dhv-band',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

/** One transcript line of a main-thread reply with this cache-write breakdown. */
function replyLine(oneHour: number, fiveMin: number): string {
  return JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    message: {
      usage: {
        cache_creation: {
          ephemeral_1h_input_tokens: oneHour,
          ephemeral_5m_input_tokens: fiveMin,
        },
      },
    },
  })
}

type World = {
  /** dhv-kit.json text; undefined = no file. */
  settings?: string
  transcript?: string
  store?: Record<string, unknown>
  /** cache tokens the keep-warm fork reports reading. */
  forkReads?: number
  /** ANTHROPIC_BASE_URL as the engine's environment has it. */
  baseUrl?: string
  /** CLAUDE_CONFIG_DIR: a second Claude Code profile, whose settings.json is the person's own. */
  profile?: string
  /** the rate-limit windows the engine reports (kind, percent used). */
  windows?: ReadonlyArray<{ kind: string; percentUsed: number }>
  /** the commands the engine lists (none by default). */
  commands?: string[]
  /**
   * Other files by path, with their modified time: given, they are the whole
   * file system beside dhv-kit.json and the transcript; absent, every other
   * path exists and reads empty.
   */
  files?: Record<string, { text: string; mtimeMs?: number }>
  /** Files the plugin wrote, path to text. */
  writes?: Record<string, string>
  /** What the cold-chat question is answered: a label, or 'close' to close it. */
  answer?: string
  /** The questions the plugin asked. */
  asked?: string[]
}

/** Where the engine says this chat's transcript is (`$.session.info()`). */
const TRANSCRIPT = '/t/chat.jsonl'
/** What the chat has cost so far, as the engine's /cost has it: present on every seat. */
const COST = { usd: 0.8412 }

/** The engine beneath the plugin, then a session start. */
async function boot($: Engine, on: On, w: World) {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on, w.store ?? {})
  mock.env(on, {
    USERPROFILE: '/home/someone',
    ...(w.baseUrl ? { ANTHROPIC_BASE_URL: w.baseUrl } : {}),
    ...(w.profile ? { CLAUDE_CONFIG_DIR: w.profile } : {}),
  })
  const forks: string[] = []
  on('command.register', () => ({ value: { command: 'band' } }))
  on('command.list', () => ({ value: (w.commands ?? []).map(name => ({ name })) as never }))
  on('session.usage', () => ({
    value: {
      startedAt: T0,
      // 93K of the 300K full chat is 31%, whatever the model's own window says
      context: { window: 1_000_000, tokens: 93_000, percent: 9 },
      rateLimits: w.windows ?? [],
      cost: COST,
    },
  }))
  on('session.info', () => ({ value: { transcriptPath: TRANSCRIPT } }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: '/home/someone/work/proj' }))
  // the engine hands hooks absolute paths of its own platform: compare them as /a/b
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  // the row's trace file and kit memory read back what the row wrote, so its lines add up
  const isTrace = (p: string) =>
    (p.endsWith('dhv-band-trace.log') || p.endsWith('dhv-band-kit.json')) && w.writes !== undefined
  on('fs.exists', (_, e) => ({
    value: e.path.endsWith('dhv-kit.json')
      ? w.settings !== undefined
      : isTrace(e.path)
        ? norm(e.path) in (w.writes ?? {})
        : e.path.endsWith('chat.jsonl') || w.files === undefined || norm(e.path) in w.files,
  }))
  on('fs.read', (_, e) => ({
    value: e.path.endsWith('dhv-kit.json')
      ? (w.settings ?? '')
      : isTrace(e.path)
        ? (w.writes?.[norm(e.path)] ?? '')
        : e.path.endsWith('chat.jsonl')
          ? (w.transcript ?? '')
          : (w.files?.[norm(e.path)]?.text ?? ''),
  }))
  on('fs.stat', (_, e) => ({
    value: { kind: 'file', size: 100, mtimeMs: w.files?.[norm(e.path)]?.mtimeMs ?? 0, isLink: false },
  }))
  on('fs.write', (_, e) => {
    if (w.writes !== undefined) w.writes[norm(e.path)] = e.text
    return { value: undefined }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const q = (e.questions as Array<{ question: string }>)[0]?.question ?? ''
    w.asked?.push(q)
    if (w.answer === undefined || w.answer === 'close') return { deny: 'closed' }
    return { result: { questions: e.questions, answers: { [q]: w.answer } } }
  })
  on('model.fork', (_, e) => {
    forks.push(e.prompt)
    const usage = {
      input_tokens: 5,
      output_tokens: 1,
      cache_read_input_tokens: w.forkReads ?? 50_000,
      cache_creation_input_tokens: 0,
    }
    return { value: { isAnswered: true, text: 'OK', usage } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'hi',
      toolUses: [],
      stopReason: 'end_turn',
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 10,
        model: 'm',
      },
    }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  return { clock, forks }
}

/** One main-thread model reply (no Stop event: the band no longer needs one). */
async function reply($: Engine) {
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })
  for await (const _ of stream) {
    // drain
  }
}

async function allText(ui: { findAll: (q: object) => Promise<ReadonlyArray<{ text?: string }>> }) {
  const found = await ui.findAll({})

  return found.map(f => f.text ?? '').join(' | ')
}

// ---- pure text -------------------------------------------------------------

test('warm countdown text, English and Hebrew', () => {
  const at = T0
  const now = at + 17 * MINUTE + 50_000 // 42:10 left of 60
  expect(clockText('en', now, at, 60)).toEqual({ text: 'Active 42:10 left', tone: 'calm' })
  expect(clockText('he', now, at, 60).text).toBe('פעיל 42:10')
})

test('warning tone in the last fifth only', () => {
  expect(clockText('en', T0 + 48 * MINUTE + 1000, T0, 60).tone).toBe('warning')
  expect(clockText('en', T0 + 47 * MINUTE, T0, 60).tone).toBe('calm')
  expect(clockText('en', T0 + 4 * MINUTE + 1000, T0, 5).tone).toBe('warning')
})

test('cold text', () => {
  expect(clockText('en', T0 + 72 * MINUTE, T0, 60)).toEqual({ text: 'Off 12 min', tone: 'cold' })
  expect(clockText('he', T0 + 72 * MINUTE, T0, 60).text).toBe("כבוי 12 דק'")
})

test('5-minute vs 60-minute lifetime from the reply usage', () => {
  expect(lifetimeFromTranscript([replyLine(0, 900), replyLine(1200, 0)].join('\n'))).toBe(60)
  expect(lifetimeFromTranscript([replyLine(1200, 0), replyLine(0, 900)].join('\n'))).toBe(5)
  // the newest reply wrote nothing new: the one before it decides
  expect(lifetimeFromTranscript([replyLine(0, 900), replyLine(0, 0)].join('\n'))).toBe(5)
  expect(lifetimeFromTranscript('not json\n')).toBe(null)
  // unknown counts as 60
  expect(clockText('en', T0 + 10 * MINUTE, T0, null).text).toBe('Active 50:00 left')
  expect(clockText('en', T0 + 1 * MINUTE, T0, 5).text).toBe('Active 4:00 left')
})

test('percentage', () => {
  expect(chatText('en', 31.4)).toBe('Chat 31% full')
  expect(chatText('he', 31.6)).toBe("צ'אט 32%")
  expect(chatText('en', 140)).toBe('Chat 100% full')
})

test('the chat fill counts against 300K and shades green to red', () => {
  expect(chatPercent(200_000)).toBe(66)
  expect(chatPercent(0)).toBe(0)
  expect(chatPercent(450_000)).toBe(100)
  expect(chatColor(0)).toBe('#2e9e4f')
  expect(chatColor(50)).toBe('#d4a017')
  expect(chatColor(100)).toBe('#d1342f')
  expect(chatColor(140)).toBe('#d1342f')
})

test('language setting', () => {
  expect(langFromSettings('{"language":"en"}')).toBe('en')
  expect(langFromSettings('{"language":"he"}')).toBe('he')
  expect(langFromSettings('{}')).toBe('he')
  expect(() => langFromSettings('{oops')).toThrow()
})

test('Start is offered until a first /start stage is done', () => {
  expect(needsStartFromSettings('{}')).toBe(true)
  expect(needsStartFromSettings('{"language":"en","tour":{"done":[]}}')).toBe(true)
  expect(needsStartFromSettings('{"tour":{"done":["about"]}}')).toBe(false)
  expect(() => needsStartFromSettings('{oops')).toThrow()
})

test('the team part counts as here unless a picked-parts list leaves it out', () => {
  expect(hasTeamFromSettings('{}')).toBe(true)
  expect(hasTeamFromSettings('{"language":"en","tour":{"done":[]}}')).toBe(true)
  expect(hasTeamFromSettings('{"pieces":["dhv-band","dhv-team","qa"]}')).toBe(true)
  expect(hasTeamFromSettings('{"pieces":["dhv-band","qa"]}')).toBe(false)
  expect(hasTeamFromSettings('{"pieces":["dhv-band"]}')).toBe(false)
  expect(hasTeamFromSettings('{"pieces":"dhv-band"}')).toBe(false)
  expect(hasTeamFromSettings('{"pieces":"dhv-team"}')).toBe(true)
  expect(() => hasTeamFromSettings('{oops')).toThrow()
})

test('a notes hook counts as here with the team part or the handoff part', () => {
  expect(hasNotesFromSettings('{}')).toBe(true)
  expect(hasNotesFromSettings('{"pieces":["dhv-band","dhv-team"]}')).toBe(true)
  expect(hasNotesFromSettings('{"pieces":["dhv-band","handoff","qa"]}')).toBe(true)
  expect(hasNotesFromSettings('{"pieces":"handoff"}')).toBe(true)
  expect(hasNotesFromSettings('{"pieces":["dhv-band","qa"]}')).toBe(false)
  expect(hasNotesFromSettings('{"pieces":[]}')).toBe(false)
  expect(hasTeamFromSettings('{"pieces":["dhv-band","handoff"]}')).toBe(false) // no Start with the handoff part alone
  expect(() => hasNotesFromSettings('{oops')).toThrow()
})

test('commands are found plain or under their plugin name', () => {
  expect(commandName(['band', 'start'], 'start')).toBe('start')
  expect(commandName(['dhv-team:start', 'dhv-team:handoff'], 'handoff')).toBe('dhv-team:handoff')
  expect(commandName(['restart'], 'start')).toBeNull()
})

// ---- the band, mounted -----------------------------------------------------

test('a new person sees Start in a fresh chat, on every surface', async ($, on) => {
  await boot($, on, {})
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Button', key: 'start' }))?.text).toBe('התחלה')
    await ui.unmount()
  }
})

test('no Start once a /start stage is done', async ($, on) => {
  await boot($, on, { settings: '{"language":"en","tour":{"done":["about"]}}' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^Chat/ }))?.text).toBe('Chat 31% full')
  await ui.unmount()
})

test('English band counts down, then turns cold, on every surface', async ($, on) => {
  const { clock } = await boot($, on, {
    settings: '{"language":"en"}',
    transcript: replyLine(1200, 0),
  })
  await reply($)
  await clock.advance(17 * MINUTE + 50_000)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^Active/ }))?.text).toBe('Active 42:10 left')
    expect((await ui.find({ type: 'Text', text: /^Chat/ }))?.text).toBe('Chat 31% full')
    expect(await ui.find({ type: 'Button', key: 'handoff' })).toBeDefined()
    await ui.unmount()
  }
  await clock.advance(54 * MINUTE + 10_000) // 12 minutes past the hour
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Off/ }))?.text).toBe('Off 12 min')
  expect(await ui.find({ type: 'Button', key: 'keep-warm' })).toBeUndefined()
  await ui.unmount()
})

test('a five-minute reply gives a five-minute clock', async ($, on) => {
  const { clock } = await boot($, on, {
    settings: '{"language":"en"}',
    transcript: replyLine(0, 900),
  })
  await reply($)
  await clock.advance(61_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Active/ }))?.text).toBe('Active 3:59 left')
  await ui.unmount()
})

test('Hebrew by default when there is no settings file', async ($, on) => {
  const { clock } = await boot($, on, { transcript: replyLine(1200, 0) })
  await reply($)
  await clock.advance(1000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^פעיל/ }))?.text).toBe('פעיל 59:59')
  expect((await ui.find({ type: 'Text', text: /%/ }))?.text).toBe("צ'אט 31%")
  expect((await ui.find({ type: 'Button', key: 'handoff' }))?.text).toBe('סיכום')
  expect((await ui.find({ type: 'Button', key: 'qa' }))?.text).toBe('בדיקת תוצר')
  expect((await ui.find({ type: 'Button', key: 'bulletproof' }))?.text).toBe('בדיקת רעיון')
  expect((await ui.find({ type: 'Button', key: 'keep-warm' }))?.text).toBe('השאר פעיל')
  await ui.unmount()
})

test('a check button leaves its command in front of the draft', () => {
  expect(filledDraft('qa', '')).toBe('/qa ')
  expect(filledDraft('qa', '  the summary table')).toBe('/qa the summary table')
  expect(filledDraft('dhv-team:bulletproof', 'the new plan')).toBe('/dhv-team:bulletproof the new plan')
  expect(filledDraft('qa', '/qa the table')).toBe('/qa the table')
  expect(filledDraft('qa', '/qa')).toBe('/qa')
})

/** Press one row button with a draft in the box; what the box was given and what ran. */
async function pressCheck($: Engine, on: On, key: string, draft: string, fill: { isFilled: boolean; reason?: string }) {
  const seen = { filled: [] as string[], ran: [] as string[] }
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }) as never)
  on('prompt.fill', (_, e) => {
    seen.filled.push(e.text)
    return fill as never
  })
  on('command.run', (_, e) => {
    seen.ran.push(e.command)
    return { text: '' } as never
  })
  const { clock } = await boot($, on, { transcript: replyLine(1200, 0), commands: ['qa', 'bulletproof', 'handoff'] })
  await reply($)
  await clock.advance(1000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key })
  await clock.advance(10)
  await ui.unmount()
  return seen
}

test('בדיקת תוצר fills the box with /qa and the draft, and sends nothing', async ($, on) => {
  const seen = await pressCheck($, on, 'qa', 'the summary table', { isFilled: true })
  expect(seen.filled).toEqual(['/qa the summary table'])
  expect(seen.ran).toEqual([])
})

test('בדיקת רעיון fills an empty box with /bulletproof', async ($, on) => {
  const seen = await pressCheck($, on, 'bulletproof', '', { isFilled: true })
  expect(seen.filled).toEqual(['/bulletproof '])
  expect(seen.ran).toEqual([])
})

test('where no box takes it, the check runs as before', async ($, on) => {
  const seen = await pressCheck($, on, 'qa', '', { isFilled: false, reason: 'no_composer' })
  expect(seen.ran).toEqual(['qa'])
})

test('Handoff still runs at once', async ($, on) => {
  const seen = await pressCheck($, on, 'handoff', 'half a sentence', { isFilled: true })
  expect(seen.filled).toEqual([])
  expect(seen.ran).toEqual(['handoff'])
})

test('nothing before the first reply but the chat fill', async ($, on) => {
  await boot($, on, { settings: '{"language":"en"}' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^(Active|Off) / })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'qa' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'bulletproof' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^Chat/ }))?.text).toBe('Chat 31% full')
  await ui.unmount()
})

test('a settings file saved with a byte-order mark still draws the row', async ($, on) => {
  // Windows PowerShell 5.1 and Notepad put the mark at the start of a file they save
  await boot($, on, {
    settings: '﻿{"language":"en","seat":"gateway","tour":{"done":["about"]}}',
    transcript: replyLine(1200, 0),
  })
  await reply($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Chat/ }))?.text).toBe('Chat 31% full')
  expect(await ui.find({ type: 'Text', text: /^Active/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeUndefined()
  await ui.unmount()
})

test('a broken settings file leaves the row empty', async ($, on) => {
  await boot($, on, { settings: '{oops', transcript: replyLine(1200, 0) })
  await reply($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('/band hide hides the row and is remembered; /band show brings it back', async ($, on) => {
  await boot($, on, { settings: '{"language":"en"}', transcript: replyLine(1200, 0) })
  await reply($)
  const run = (args: string) =>
    $.command.run({
      command: 'band',
      args,
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 80 },
    })
  expect((await run('hide')).text).toMatch(/hidden/)
  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  await ui.unmount()
  await run('show')
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Active/ })).toBeDefined()
  await ui.unmount()
})

test('hidden from an earlier session stays hidden', async ($, on) => {
  await boot($, on, {
    settings: '{"language":"en"}',
    transcript: replyLine(1200, 0),
    store: { isHidden: true },
  })
  await reply($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  await ui.unmount()
})

test('no dollar sign anywhere in the drawn text', async ($, on) => {
  const { clock } = await boot($, on, { settings: '{"language":"en"}', transcript: replyLine(1200, 0) })
  await reply($)
  for (const step of [1000, 50 * MINUTE, 20 * MINUTE]) {
    await clock.advance(step)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      const text = await allText(ui)
      expect(text.length > 0).toBe(true)
      expect(text.includes('$')).toBe(false)
      await ui.unmount()
    }
  }
})

test('no dollar sign in the Hebrew band', async ($, on) => {
  await boot($, on, { transcript: replyLine(1200, 0) })
  await reply($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const text = await allText(ui)
  expect(text.includes('פעיל')).toBe(true)
  expect(text.includes('$')).toBe(false)
  await ui.unmount()
})

test('keep warm refreshes 45 seconds before the end and stops when the person types', async ($, on) => {
  const { clock, forks } = await boot($, on, {
    settings: '{"language":"en"}',
    transcript: replyLine(0, 900),
  })
  await reply($)
  await clock.advance(1000)
  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'keep-warm' })
  expect((await ui.find({ type: 'Button', key: 'keep-warm' }))?.text).toBe('Keeping active')
  await ui.unmount()

  await clock.advance(4 * MINUTE) // 4:01 in: 59 s left, nothing yet
  expect(forks.length).toBe(0)
  await clock.advance(20_000) // under 45 s left: one refresh
  expect(forks.length).toBe(1)
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Active/ }))?.text).toMatch(/^Active 4:5\d left$/)
  await ui.unmount()

  await $.prompt.submit({ text: 'next question', wait: false, origin: { kind: 'composer' } })
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Button', key: 'keep-warm' }))?.text).toBe('Keep active')
  await ui.unmount()
})

test('keep warm gives up after 3 failed refreshes in a row', async ($, on) => {
  const { clock, forks } = await boot($, on, {
    settings: '{"language":"en"}',
    transcript: replyLine(0, 900),
    forkReads: 0,
  })
  await reply($)
  await clock.advance(1000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'keep-warm' })
  await ui.unmount()
  await clock.advance(4 * MINUTE + 59_000) // through the whole lead window
  expect(forks.length).toBe(3)
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await after.find({ type: 'Text', text: /^Off/ })).toBeDefined()
  expect(await after.find({ type: 'Button', key: 'keep-warm' })).toBeUndefined()
  await after.unmount()
})

test('the band switches to English once /start saves English, without a new chat', async ($, on) => {
  const w: { settings?: string } = { settings: '{"language":"he","tour":{"done":["about"]}}' }
  await boot($, on, w)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /%/ }))?.text).toBe("צ'אט 31%")
  w.settings = '{"language":"en","tour":{"done":["about"]}}'
  await $.turn.complete({ turnId: 't1', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  expect((await ui.find({ type: 'Text', text: /%/ }))?.text).toBe('Chat 31% full')
  await ui.unmount()
})

// ---- dollars: only where the person pays per use ---------------------------

test('which seats are paid in dollars', () => {
  expect(isPaidSeat('gateway', undefined, [])).toBe(true)
  expect(isPaidSeat(null, 'https://llm.example.test', [])).toBe(true)
  expect(isPaidSeat(null, 'https://api.anthropic.com', [])).toBe(false)
  expect(isPaidSeat('team', undefined, [])).toBe(false)
  expect(isPaidSeat(null, undefined, ['spend_limit'])).toBe(true)
  // a subscription's windows win: no charge per chat there
  expect(isPaidSeat('gateway', 'https://llm.example.test', ['five_hour', 'seven_day'])).toBe(false)
  expect(seatFromSettings('{"seat":"gateway"}')).toBe('gateway')
  expect(seatFromSettings('{"language":"he"}')).toBeNull()
})

test('dollar and budget text', () => {
  expect(costText(0.8412)).toBe('~$0.84')
  expect(costText(12)).toBe('~$12.00')
  expect(costText(0.001)).toBeNull()
  expect(budgetText('en', 41.6)).toBe('budget 42%')
  expect(budgetText('he', 7)).toBe('תקציב 7%')
})

test('a gateway seat sees what the chat has cost, on every surface', async ($, on) => {
  await boot($, on, { settings: '{"language":"en","seat":"gateway"}', transcript: replyLine(0, 900) })
  await reply($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^~\$/ }))?.text).toBe('~$0.84')
    expect(await ui.find({ type: 'Text', text: /budget|תקציב/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('the gateway address alone is enough, before /start ever ran', async ($, on) => {
  await boot($, on, { baseUrl: 'https://llm.example.test' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const shown = await ui.find({ type: 'Text', text: /^~\$/ })
  expect(shown?.text).toBe('~$0.84')
  expect((shown?.props as { dir?: string } | undefined)?.dir).toBe('ltr')
  expect((await ui.find({ type: 'Button', key: 'start' }))?.text).toBe('התחלה')
  await ui.unmount()
})

test('the dollars follow the engine as the chat goes on', async ($, on) => {
  await boot($, on, { settings: '{"language":"en","seat":"gateway"}' })
  await $.session.measure({
    context: { window: 200_000, tokens: 135_000, percent: 68 },
    rateLimits: [],
    cost: { usd: 1.5 },
    changed: ['cost', 'context'],
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^~\$/ }))?.text).toBe('~$1.50')
  expect((await ui.find({ type: 'Text', text: /^Chat/ }))?.text).toBe('Chat 45% full')
  await ui.unmount()
})

test('the monthly budget shows when the gateway reports it, in Hebrew too', async ($, on) => {
  await boot($, on, { settings: '{"seat":"gateway"}', windows: [{ kind: 'spend_limit', percentUsed: 41.6 }] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /budget|תקציב/ }))?.text).toBe('תקציב 42%')
  expect((await ui.find({ type: 'Text', text: /^~\$/ }))?.text).toBe('~$0.84')
  await ui.unmount()
})

test('a Team seat never sees dollars, though the engine counts them', async ($, on) => {
  await boot($, on, { settings: '{"language":"en","seat":"team"}' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await allText(ui)).includes('Chat 31% full')).toBe(true)
  expect((await allText(ui)).includes('$')).toBe(false)
  await ui.unmount()
})

test('the price carries its label beside the figure, עלות in Hebrew', async ($, on) => {
  await boot($, on, { settings: '{"seat":"gateway"}' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'עלות' })).toBeDefined()
  await ui.unmount()
})

test('and Cost in English', async ($, on) => {
  await boot($, on, { settings: '{"language":"en","seat":"gateway"}' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Cost' })).toBeDefined()
  await ui.unmount()
})

test('the row opens with the DHVmed logo, and its buttons are not dimmed', async ($, on) => {
  await boot($, on, { settings: '{"seat":"team"}' })
  await reply($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Image', key: 'dhv-logo' })).toBeDefined()
  for (const key of ['keep-warm', 'qa', 'bulletproof', 'handoff']) {
    const b = await ui.find({ type: 'Button', key })
    expect(b).toBeDefined()
    expect((b?.props as { dimColor?: boolean } | undefined)?.dimColor).toBeUndefined()
  }
  await ui.unmount()
})

test('picked parts (the public parts repo, people outside DHV): no DHVmed logo, the buttons stay', async ($, on) => {
  await boot($, on, { settings: '{"seat":"team","pieces":["dhv-band","qa"]}' })
  await reply($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Image', key: 'dhv-logo' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'handoff' })).toBeDefined()
  await ui.unmount()
})

test('a subscription never sees dollars, whatever the settings say', async ($, on) => {
  await boot($, on, {
    settings: '{"language":"en","seat":"gateway"}',
    windows: [{ kind: 'five_hour', percentUsed: 12 }],
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await allText(ui)).includes('Chat 31% full')).toBe(true)
  expect((await allText(ui)).includes('$')).toBe(false)
  await ui.unmount()
})

// ---- the cold-chat hold: a question with a send-anyway button ----------------

/** A main-chat step as the log keeps it: its time, and what the next step reads. */
function stepLine(at: number, size: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    timestamp: new Date(at).toISOString(),
    message: {
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: size - 10,
        cache_creation_input_tokens: 0,
        output_tokens: 0,
        cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 },
      },
    },
    ...extra,
  })
}

const MARKER = '/home/someone/.claude/state/dhv-cold-sess-1.txt'
const NOTES = '/home/someone/work/proj/HANDOFF.md'
const SETTINGS = '/home/someone/.claude/settings.json'
/** 90 minutes before the test starts: past the hour the cache lives. */
const STALE = T0 - 90 * MINUTE

/** A long chat (250k) whose last step is two hours old, in a repo, no notes. */
function coldWorld(w: Partial<World> = {}): World {
  return {
    settings: '{"language":"he"}',
    transcript: [stepLine(STALE - MINUTE, 240_000), stepLine(STALE, 250_000)].join('\n'),
    files: { '/home/someone/work/proj/.git': { text: '' } },
    writes: {},
    asked: [],
    ...w,
  }
}

async function send($: Engine, text: string, kind: 'sdk' | 'task-notification' = 'sdk') {
  return $.prompt.submit({ text, wait: false, origin: { kind } } as never) as Promise<{
    text?: string
    drop?: string
  }>
}

test('the newest main-chat step, read as the dhv-team hook reads it', () => {
  const a = stepLine(T0, 120_000)
  const b = stepLine(T0 + MINUTE, 130_000, { isSidechain: true })
  const c = JSON.stringify({ type: 'user', timestamp: 'x', message: { usage: { input_tokens: 1 } } })
  expect(lastColdStep([a, b, c, '{"torn'].join('\n'))).toEqual({
    stamp: new Date(T0).toISOString(),
    size: 120_000,
    minutes: 60,
  })
  // Python's splitlines breaks a line at a raw U+2028, so that step does not count there either
  const raw = stepLine(T0 + 2 * MINUTE, 300_000).replace('"assistant"', '"assistant","t":"a\u2028b"')
  expect(lastColdStep([a, raw].join('\n'))?.size).toBe(120_000)
  // the five-minute cache of the newest step that shows one
  const five = JSON.parse(stepLine(T0, 99)) as { message: { usage: { cache_creation: Record<string, number> } } }
  five.message.usage.cache_creation.ephemeral_5m_input_tokens = 50
  expect(lastColdStep([JSON.stringify(five), stepLine(T0 + 1, 99)].join('\n'))?.minutes).toBe(5)
  expect(lastColdStep('')).toBeNull()
})

test('the cold hold follows the same switches and lines as the hook', () => {
  expect(coldLine(undefined, undefined)).toBe(200_000)
  expect(coldLine('50', '150')).toBe(50_000)
  expect(coldLine('x', '150')).toBe(150_000)
  expect(coldHoldFromSettings('{}')).toBe(true)
  expect(coldHoldFromSettings('\uFEFF{"cold_hold":false}')).toBe(false)
  expect(hasOwnColdGate('{"hooks":{"UserPromptSubmit":[{"hooks":[{"command":"py cold-cache-gate.py"}]}]}}')).toBe(true)
  expect(hasOwnColdGate('{"hooks":{"Stop":[{"hooks":[{"command":"cold-cache-gate"}]}]}}')).toBe(false)
  expect(hasOwnColdGate('not json')).toBe(false)
  expect(safeId('a1-b2/../x')).toBe('a1-b2x')
  expect(awayText('he', 75.9)).toBe('75 דקות')
  expect(awayText('en', 200)).toBe('3 hours')
  expect(parentDir('C:\\Users\\x')).toBe('C:\\Users')
  expect(parentDir('C:\\Users')).toBe('C:\\')
  expect(parentDir('C:\\')).toBeNull()
  expect(parentDir('/home')).toBe('/')
  expect(parentDir('/')).toBeNull()
})

test('parts picked without the team part: no Start, the row itself still shows', async ($, on) => {
  await boot($, on, { settings: '{"pieces":["dhv-band","qa"]}' })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Button', key: 'start' })).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /^צ'אט/ }))?.text).toContain('31%')
    await ui.unmount()
  }
})

test('parts picked with the team part: Start as on a full install', async ($, on) => {
  await boot($, on, { settings: '{"pieces":["dhv-band","dhv-team"]}' })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Button', key: 'start' }))?.text).toBe('התחלה')
  await ui.unmount()
})

test('without the team part a long cold chat is not held: no notes hook stands behind the question', async ($, on) => {
  const w = coldWorld({ settings: '{"language":"he","pieces":["dhv-band"]}', answer: 'לשלוח בכל זאת' })
  await boot($, on, w)
  const r = await send($, 'עוד שאלה')
  expect(r.text).toBe('עוד שאלה')
  expect(w.asked).toEqual([])
})

test('with the handoff part a long cold chat asks as on a full install', async ($, on) => {
  const w = coldWorld({ settings: '{"language":"he","pieces":["dhv-band","handoff"]}', answer: 'לשלוח בכל זאת' })
  await boot($, on, w)
  const r = await send($, 'עוד שאלה')
  expect(r.text).toBe('עוד שאלה')
  expect(w.asked).toEqual([coldQuestion('he', 90, false)])
})

test('a long chat gone cold asks in Hebrew; send anyway goes through and tells the hook', async ($, on) => {
  const w = coldWorld({ answer: 'לשלוח בכל זאת' })
  await boot($, on, w)
  const r = await send($, 'עוד שאלה')
  expect(r.text).toBe('עוד שאלה')
  expect(w.asked?.length).toBe(1)
  expect(w.asked?.[0]).toBe(coldQuestion('he', 90, false))
  expect(w.asked?.[0]?.startsWith("הצ'אט הזה ארוך ועמד בלי שימוש 90 דקות")).toBe(true)
  expect(w.writes?.[MARKER]).toBe(new Date(STALE).toISOString())
})

test("don't send drops the message and says what to do", async ($, on) => {
  const w = coldWorld({ answer: 'לא לשלוח' })
  await boot($, on, w)
  const r = await send($, 'עוד שאלה')
  expect(r.drop).toBe(COLD_WORDS.he.heldNone)
  expect(w.writes?.[MARKER]).toBeUndefined()
})

test('closing the question leaves it to the hook beneath, which holds it as text', async ($, on) => {
  const w = coldWorld({ answer: 'close' })
  await boot($, on, w)
  const r = await send($, 'עוד שאלה')
  expect(r.text).toBe('עוד שאלה')
  expect(w.writes?.[MARKER]).toBeUndefined()
})

test('fresh notes point to /clear, in English when /start chose English', async ($, on) => {
  const w = coldWorld({
    settings: '{"language":"en"}',
    files: {
      '/home/someone/work/proj/.git': { text: '' },
      [NOTES]: { text: '# Handoff', mtimeMs: STALE + MINUTE },
    },
    answer: "Don't send",
  })
  await boot($, on, w)
  const r = await send($, 'one more')
  expect(w.asked?.[0]).toBe(coldQuestion('en', 90, true))
  expect(w.asked?.[0]?.includes('/clear')).toBe(true)
  expect(r.drop).toBe(COLD_WORDS.en.heldCurrent)
})

test('no question: a warm chat, a short one, a command, a message not typed by the person', async ($, on) => {
  const w = coldWorld({
    transcript: [stepLine(STALE, 150_000)].join('\n'),
    answer: 'לא לשלוח',
  })
  await boot($, on, w)
  expect((await send($, 'short chat')).text).toBe('short chat')
  w.transcript = stepLine(STALE, 250_000)
  expect((await send($, '/handoff')).text).toBe('/handoff')
  expect((await send($, 'done', 'task-notification')).text).toBe('done')
  await reply($) // a reply just now: warm by the band's own clock
  expect((await send($, 'warm chat')).text).toBe('warm chat')
  expect(w.asked?.length).toBe(0)
})

test('no question when switched off, when a personal gate runs, or when already answered', async ($, on) => {
  const w = coldWorld({ settings: '{"language":"he","cold_hold":false}', answer: 'לא לשלוח' })
  await boot($, on, w)
  expect((await send($, 'a')).text).toBe('a')
  w.settings = '{"language":"he"}'
  w.files = {
    '/home/someone/work/proj/.git': { text: '' },
    [SETTINGS]: { text: '{"hooks":{"UserPromptSubmit":[{"hooks":[{"command":"python cold-cache-gate.py"}]}]}}' },
  }
  expect((await send($, 'b')).text).toBe('b')
  w.files = {
    '/home/someone/work/proj/.git': { text: '' },
    [MARKER]: { text: new Date(STALE).toISOString() + '\n' },
  }
  expect((await send($, 'c')).text).toBe('c')
  expect(w.asked?.length).toBe(0)
})

test("a second profile's own settings decide, not the home folder's", async ($, on) => {
  const gate = { text: '{"hooks":{"UserPromptSubmit":[{"hooks":[{"command":"python cold-cache-gate.py"}]}]}}' }
  const w = coldWorld({
    profile: '/home/someone/test-profile/',
    files: { '/home/someone/work/proj/.git': { text: '' }, [SETTINGS]: gate },
    answer: 'לא לשלוח',
  })
  await boot($, on, w)
  expect((await send($, 'a')).drop).toBe(COLD_WORDS.he.heldNone)
  w.files = { '/home/someone/work/proj/.git': { text: '' }, '/home/someone/test-profile/settings.json': gate }
  expect((await send($, 'b')).text).toBe('b')
  expect(w.asked?.length).toBe(1)
})

test('kept warm by keep-warm: no question, and the hook is told the chat is warm', async ($, on) => {
  const w = coldWorld({ answer: 'לא לשלוח' })
  const { clock } = await boot($, on, w)
  w.transcript = stepLine(T0, 250_000)
  await reply($)
  await clock.advance(1000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'keep-warm' })
  await ui.unmount()
  await clock.advance(59 * MINUTE + 30_000) // inside the lead window: one refresh
  await clock.advance(30 * MINUTE) // the log's step is now 90 minutes old
  const r = await send($, 'back from lunch')
  expect(r.text).toBe('back from lunch')
  expect(w.asked?.length).toBe(0)
  expect(w.writes?.[MARKER]).toBe(new Date(T0).toISOString())
})

// ---- notes saved by a handoff: the Handoff button turns into a new-chat button ----

const REPO = { '/home/someone/work/proj/.git': { text: '' } }
/** Where the row keeps its trace (the cold marker's folder). */
const TRACE = '/home/someone/.claude/state/dhv-band-trace.log'

/** The engine beneath the new-chat question: what was run, toasted and put in the box; a /clear that can refuse. */
function newChatWorld(on: On, w: Partial<World> = {}) {
  const seen = {
    ran: [] as string[],
    toasts: [] as string[],
    filled: [] as string[],
    refuseClear: false,
    draft: '',
  }
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('command.run', (_, e) => {
    if (seen.refuseClear && e.command === 'clear') throw new Error('refused')
    seen.ran.push(e.command)
    return { text: '' }
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: seen.draft, cursor: seen.draft.length } }) as never)
  on('prompt.fill', (_, e) => {
    seen.filled.push(e.text)
    return { isFilled: true } as never
  })
  on('tool.call', { tool: 'Write' }, () => ({ result: { type: 'create' } }) as never)
  const world: World = {
    settings: '{"language":"he"}',
    files: { ...REPO },
    asked: [],
    writes: {},
    commands: ['handoff', 'qa', 'bulletproof'],
    // the card is answered "stay here" unless a test says otherwise
    answer: NEW_CHAT_WORDS.he.no,
    ...w,
  }

  return { seen, world }
}

/** How the handoff skill's reply ends, in Hebrew (the dhv-team hook's BANNER_LINE). */
const HANDOFF_END =
  "הכול נשמר.\n\n\u{1F6D1} **הסיכום נשמר ב-HANDOFF.md - הקלידו /clear כדי לפתוח צ'אט חדש; הוא ימשיך מהסיכום לבד.**"

/**
 * One main-thread turn; `during` is what Claude did inside it and `answer` how its
 * reply ended (a handoff's closing line unless given). Then the wait the row takes before it looks.
 */
async function turn(
  $: Engine,
  clock: { advance: (ms: number) => Promise<void> },
  during?: () => void | Promise<unknown>,
  answer: string = HANDOFF_END,
) {
  await $.turn.start({ text: 'x', turnId: 't1' })
  await during?.()
  await $.turn.complete({ turnId: 't1', answer, durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(NEW_CHAT_DELAY_MS + 1000)
}

/** The notes file saved now, as the file system shows it. */
function saveNotes(world: World, at: number) {
  world.files = { ...REPO, [NOTES]: { text: '# Handoff', mtimeMs: at } }
}

/** The row's last button: always Handoff (Dan, 14.12); the new chat sits in the box under it. */
async function lastButton($: Engine) {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const handoff = await ui.find({ type: 'Button', key: 'handoff' })
  await ui.unmount()
  return handoff !== undefined ? `handoff:${handoff.text}` : 'none'
}

/** Whether the new-chat box is on screen, and its words. */
async function box($: Engine, surface: string = 'desktop') {
  const ui = await $.ui.mount({ ...BAND, surface } as never)
  const fresh = await ui.find({ type: 'Button', key: 'new-chat' })
  const stay = await ui.find({ type: 'Button', key: 'stay' })
  const text = await allText(ui)
  await ui.unmount()
  return { isShown: fresh !== undefined, yes: fresh?.text, no: stay?.text, text }
}

/** Presses one of the box's buttons. */
async function pressBox($: Engine, key: 'new-chat' | 'stay') {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key })
  await ui.unmount()
}

/** 1 when the box is up, 0 when not (the tests' old count of question cards). */
async function offered($: Engine): Promise<number> {
  return (await box($)).isShown ? 1 : 0
}

test('only a reply that closes a handoff counts, in either language', () => {
  expect(isHandoffAnswer(HANDOFF_END)).toBe(true)
  expect(isHandoffAnswer('\u{1F6D1} **Notes saved to HANDOFF.md - type /clear to start a fresh chat; it picks the notes up by itself.**')).toBe(true)
  expect(isHandoffAnswer('I created HANDOFF.md and OPEN.md in your work folder.')).toBe(false)
  expect(isHandoffAnswer('\u{1F6D1} Open a new chat and paste the notes')).toBe(false) // notes pasted, not in a file
  expect(isHandoffAnswer('')).toBe(false)
})

test('a handoff skill or typed command counts by its name, the kit\'s or a person\'s own', () => {
  expect(isHandoffSkill('dhv-team:handoff')).toBe(true)
  expect(isHandoffSkill('handoff')).toBe(true)
  expect(isHandoffSkill('dhv-team:start')).toBe(false)
  expect(isHandoffSkill('dhv-team:handoff-check')).toBe(false)
})

test('which files and folders count as the notes of this chat', () => {
  expect(isNotesFile('C:\\Users\\a\\work\\HANDOFF.md')).toBe(true)
  expect(isNotesFile('/home/a/work/handoff.md')).toBe(true)
  expect(isNotesFile('/home/a/work/HANDOFF.md.bak')).toBe(false)
  expect(isNotesFile('/home/a/work/OLD-HANDOFF.md')).toBe(false)
  expect(sameFolder(folderOf('C:\\Users\\a\\Work\\HANDOFF.md'), 'C:/Users/a/work/')).toBe(true)
  expect(sameFolder(folderOf('/home/a/work/sub/HANDOFF.md'), '/home/a/work')).toBe(false)
})

test('which saves count as notes saved by this turn', () => {
  expect(isNotesNewlySaved(T0 + 5, T0, 0)).toBe(true)
  expect(isNotesNewlySaved(T0 - 5, T0, 0)).toBe(false) // saved before the turn began
  expect(isNotesNewlySaved(T0 + 5, T0, T0 + 5)).toBe(false) // this save was already counted
  expect(isNotesNewlySaved(null, T0, 0)).toBe(false) // no notes file
  expect(isNotesNewlySaved(T0 + 5, 0, 0)).toBe(false) // no turn seen yet
})

test('a turn that saved notes shows the box; צ\'אט חדש runs /clear and the button stays סיכום', async ($, on) => {
  const { seen, world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  const shown = await box($)
  expect(shown.isShown).toBe(true)
  expect(shown.text).toContain(NEW_CHAT_WORDS.he.text)
  expect(shown.text).toContain('←')
  expect(shown.yes).toBe("צ'אט חדש")
  expect(world.asked).toEqual([]) // no question card: the app's card left a chat stuck (14.12)
  await pressBox($, 'new-chat')
  expect(seen.ran).toEqual(['clear'])
  expect(seen.toasts).toEqual([])
  expect(await offered($)).toBe(0)
  expect(await lastButton($)).toBe('handoff:סיכום')
})

test('without the team part saved notes show no box: no hook would hand them to a fresh chat', async ($, on) => {
  const { world } = newChatWorld(on, { settings: '{"language":"he","pieces":["dhv-band","qa"]}' })
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  expect((await box($)).isShown).toBe(false)
})

test('with the handoff part saved notes show the box, but no Start button', async ($, on) => {
  const { world } = newChatWorld(on, { settings: '{"language":"he","pieces":["dhv-band","handoff"]}' })
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  expect((await box($)).isShown).toBe(true)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeUndefined()
  await ui.unmount()
})

test('"stay here" closes the box and leaves the chat as it is; the next handoff shows it again', async ($, on) => {
  const { seen, world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  expect(await offered($)).toBe(1)
  await pressBox($, 'stay')
  expect(await offered($)).toBe(0)
  await turn($, clock, () => saveNotes(world, T0 + 10 * MINUTE))
  expect(await offered($)).toBe(1)
  expect(seen.ran).toEqual([])
  expect(seen.toasts).toEqual([])
  expect(await lastButton($)).toBe('handoff:סיכום')
})

test('in English the box speaks English, its arrow pointing right', async ($, on) => {
  const { seen, world } = newChatWorld(on, { settings: '{"language":"en"}' })
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  const shown = await box($)
  expect(shown.text).toContain(NEW_CHAT_WORDS.en.text)
  expect(shown.text).toContain('→')
  expect([shown.yes, shown.no]).toEqual(['New chat', 'Stay here'])
  await pressBox($, 'new-chat')
  expect(seen.ran).toEqual(['clear'])
  expect(await lastButton($)).toBe('handoff:Handoff')
})

test('the box draws on every surface', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  for (const surface of SURFACES) expect((await box($, surface)).isShown).toBe(true)
})

test('a typed /handoff counts though no skill event comes and the reply skips the closing line (13.12)', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await $.prompt.submit({ text: '/handoff', command: { name: 'handoff', args: '' }, wait: false, origin: { kind: 'composer' } } as never)
  await turn($, clock, () => saveNotes(world, T0 + 1000), 'The handoff is saved in HANDOFF.md.')
  expect(await offered($)).toBe(1)
})

test('the Handoff button counts as a handoff, whatever the reply says', async ($, on) => {
  const { seen, world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'handoff' })
  await ui.unmount()
  expect(seen.ran).toEqual(['handoff'])
  await turn($, clock, () => saveNotes(world, T0 + 1000), 'Saved.')
  expect(await offered($)).toBe(1)
})

test('a handoff skill run on plain words counts though the reply skips the closing line', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await $.skill.prompt({ skill: 'dhv-team:handoff', text: 'write the notes' })
  await turn($, clock, () => saveNotes(world, T0 + 1000), 'The handoff is saved in HANDOFF.md.')
  expect(await offered($)).toBe(1)
})

test('Claude calling the Skill tool for a handoff counts, with no skill event (13.12 probe)', async ($, on) => {
  const { world } = newChatWorld(on)
  on('tool.call', { tool: 'Skill' }, () => ({ result: { success: true, commandName: 'dhv-team:handoff' } }) as never)
  const { clock } = await boot($, on, world)
  await turn(
    $,
    clock,
    async () => {
      await $.tool.call({ tool: 'Skill', skill: 'dhv-team:handoff' } as never)
      saveNotes(world, T0 + 1000)
    },
    'The handoff is saved in HANDOFF.md.',
  )
  expect(await offered($)).toBe(1)
})

test('Claude writing HANDOFF.md in the chat folder counts, even when the file time says nothing', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  // the file system shows no change (a time it could not read): the write itself is the proof
  await turn($, clock, () => $.tool.call({ tool: 'Write', file_path: NOTES, content: '# Handoff' } as never))
  expect(await offered($)).toBe(1)
})

test('notes written into another folder get no question: a fresh chat here would not be handed them', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await turn($, clock, () => $.tool.call({ tool: 'Write', file_path: '/home/someone/Documents/Claude/notes/HANDOFF.md', content: '# Handoff' } as never))
  expect(await offered($)).toBe(0)
})

test('the tour or /kickoff creating HANDOFF.md offers nothing: only a handoff does', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await $.skill.prompt({ skill: 'dhv-team:start', text: 'tour' })
  await turn(
    $,
    clock,
    async () => {
      saveNotes(world, T0 + 1000)
      await $.tool.call({ tool: 'Write', file_path: NOTES, content: '# Handoff' } as never)
    },
    'יצרתי את קובצי הסיכום בתיקיית העבודה. נמשיך לשלב הבא?',
  )
  expect(await offered($)).toBe(0)
})

test('a handoff that saved nothing offers nothing, and does not carry over to the next turn', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await $.skill.prompt({ skill: 'handoff', text: 'write the notes' })
  await turn($, clock, undefined, 'Nothing to save yet.')
  expect(await offered($)).toBe(0)
  await turn($, clock, () => saveNotes(world, T0 + 5 * MINUTE), 'יצרתי את קובצי הסיכום בתיקיית העבודה.')
  expect(await offered($)).toBe(0)
})

test('the box shows once per handoff and goes when the person sends the next message', async ($, on) => {
  const { seen, world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  expect(await offered($)).toBe(1)
  // the person carried on: the box is gone, so no late press can clear this chat
  await $.turn.start({ text: 'y', turnId: 't2' })
  expect(await offered($)).toBe(0)
  await $.turn.complete({ turnId: 't2', answer: 'more work, the notes untouched', durationMs: 1, isAborted: false, reason: 'answer' })
  await clock.advance(NEW_CHAT_DELAY_MS + 1000)
  expect(await offered($)).toBe(0)
  expect(seen.ran).toEqual([])
})

test('a new chat (/clear) starts with no box', async ($, on) => {
  const { world } = newChatWorld(on)
  on('session.end', () => ({ sessionId: 's' }) as never)
  const { clock } = await boot($, on, world)
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  expect(await offered($)).toBe(1)
  await $.session.end({ reason: 'clear' } as never)
  expect(await offered($)).toBe(0)
})

test('no question: no notes in the chat folder, notes from before the turn, a helper turn', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await turn($, clock) // nothing saved (a chat with no work folder saves elsewhere)
  expect(await offered($)).toBe(0)
  saveNotes(world, T0 - MINUTE)
  await clock.advance(MINUTE)
  await turn($, clock) // old notes, untouched by this turn
  expect(await offered($)).toBe(0)
  await $.turn.complete({ turnId: 's1', agentId: 'helper', answer: HANDOFF_END, durationMs: 1, isAborted: false, reason: 'answer' } as never)
  await clock.advance(NEW_CHAT_DELAY_MS + 1000)
  expect(await offered($)).toBe(0)
})

test('a refused /clear goes into an empty box; with a draft there, a line says what to type', async ($, on) => {
  const { seen, world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  seen.refuseClear = true
  await turn($, clock, () => saveNotes(world, T0 + 1000))
  await pressBox($, 'new-chat')
  expect(seen.filled).toEqual(['/clear'])
  expect(seen.toasts).toEqual([])
  seen.draft = 'half a sentence'
  await turn($, clock, () => saveNotes(world, T0 + 10 * MINUTE))
  await pressBox($, 'new-chat')
  expect(seen.filled).toEqual(['/clear']) // the draft is never replaced
  expect(seen.toasts).toEqual([NEW_CHAT_WORDS.he.typeClear])
})

test('trace lines: names and yes/no only, the newest kept', () => {
  expect(traceLine(Date.UTC(2026, 11, 13, 18, 0, 0), 'offer', { notesSaved: true, byWrite: false })).toBe(
    '2026-12-13T18:00:00.000Z offer notesSaved=true byWrite=false',
  )
  expect(cappedLog('', 'a')).toBe('a\n')
  expect(cappedLog('a\nb\n', 'c', 2)).toBe('b\nc\n')
})

test('the trace names the row version and each handoff step, never what was written', async ($, on) => {
  const { world } = newChatWorld(on)
  const { clock } = await boot($, on, world)
  await $.prompt.submit({ text: '/handoff', command: { name: 'handoff', args: '' }, wait: false, origin: { kind: 'composer' } } as never)
  await turn($, clock, () => $.tool.call({ tool: 'Write', file_path: NOTES, content: '# Secret notes' } as never), 'Saved.')
  const log = world.writes?.[TRACE] ?? ''
  expect(log).toContain(`start version=${ROW_VERSION}`)
  expect(log).toContain('handoff by=command name=handoff')
  expect(log).toContain('notes-write here=true')
  expect(log).toContain('turn-end handoffRun=true closingLine=false notesWrittenHere=true')
  expect(log).toContain('offer notesSaved=true byWrite=true')
  await pressBox($, 'stay')
  expect(world.writes?.[TRACE] ?? '').toContain('box press=stay')
  expect(log).not.toContain('Secret')
  expect(log).not.toContain('Saved.')
})

// ---- the kit's own updates: the after-update box and the Update kit button (row 0.10.0) ----

const KIT = '/home/someone/.claude/dhv-kit'
const KIT_MEMORY = '/home/someone/.claude/state/dhv-band-kit.json'
const INSTALLER_LINE = "    $zipUrl = 'https://github.com/DHV-med/claude-starter-kit/archive/refs/heads/main.zip'"
const TEAM_URL = 'https://raw.githubusercontent.com/DHV-med/claude-starter-kit/main/plugins/dhv-team/.claude-plugin/plugin.json'
const BAND_URL = 'https://raw.githubusercontent.com/DHV-med/claude-starter-kit/main/plugins/dhv-band/.claude-plugin/plugin.json'
/** What an earlier kit (before this row) leaves as seen. */
const OLD_SEEN = '3.1.8+0.8.1'

const GUIDE = {
  plugin: 'dhv-band',
  component: 'Pane',
  requestId: 'dhv-kit-guide',
  props: {
    title: 'מדריך הערכה',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

/** The installed kit folder as the installer leaves it in ~/.claude/dhv-kit. */
function kitFiles(team: string, band: string) {
  return {
    [`${KIT}/.claude-plugin/marketplace.json`]: { text: '{}' },
    [`${KIT}/plugins/dhv-team/.claude-plugin/plugin.json`]: { text: JSON.stringify({ name: 'dhv-team', version: team }) },
    [`${KIT}/plugins/dhv-band/.claude-plugin/plugin.json`]: { text: JSON.stringify({ name: 'dhv-band', version: band }) },
    [`${KIT}/install.ps1`]: { text: INSTALLER_LINE },
    [`${KIT}/plugins/dhv-team/skills/guide/guide.he.md`]: { text: '# מדריך קצר' },
    [`${KIT}/plugins/dhv-team/skills/guide/guide.en.md`]: { text: '# A short guide' },
  }
}

type KitOpts = {
  team?: string
  band?: string
  /** What GitHub answers; 'down' = no answer (a company block, no network). */
  remote?: { team: string; band: string } | 'down'
  /** The row's kit memory from before this chat. */
  memory?: object
  /** dhv-kit.json; null = no file (the person never ran /start). */
  settings?: string | null
  draft?: string
  /** false: the surface cannot open the guide pane. */
  paneOpens?: boolean
}

/** The engine beneath the kit check: what was fetched, opened, filled, run and toasted. */
function kitWorld(on: On, o: KitOpts = {}) {
  const seen = {
    fetched: [] as string[],
    opened: [] as string[],
    closed: [] as string[],
    filled: [] as string[],
    toasts: [] as string[],
    ran: [] as string[],
    draft: o.draft ?? '',
  }
  on('http.fetch', (_, e) => {
    seen.fetched.push(e.url)
    const r = o.remote
    if (r === undefined || r === 'down') return { value: { status: 503, ok: false, headers: {}, text: '' } }
    const version = e.url.includes('/dhv-team/') ? r.team : r.band
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ version }) } }
  })
  on('ui.open', (_, e) => {
    seen.opened.push(e.id)
    return { value: o.paneOpens === false ? { isPlaced: false, reason: 'no-surface' } : { isPlaced: true } } as never
  })
  on('ui.close', (_, e) => {
    seen.closed.push(e.id)
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text ?? '')
    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: seen.draft, cursor: seen.draft.length } }) as never)
  on('prompt.fill', (_, e) => {
    seen.filled.push(e.text)
    return { isFilled: true } as never
  })
  on('command.run', (_, e) => {
    seen.ran.push(e.command)
    return { text: '' }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.end', () => ({ sessionId: 's' }) as never)
  const world: World = {
    settings: o.settings === null ? undefined : (o.settings ?? '{"language":"he","tour":{"done":["work"]}}'),
    files: kitFiles(o.team ?? '3.1.9', o.band ?? ROW_VERSION),
    writes: o.memory === undefined ? {} : { [KIT_MEMORY]: JSON.stringify(o.memory) },
    commands: ['handoff', 'qa', 'bulletproof', 'guide'],
  }

  return { seen, world }
}

/** The after-update box and the Update kit button, as drawn. */
async function kitRow($: Engine, surface: string = 'desktop') {
  const ui = await $.ui.mount({ ...BAND, surface } as never)
  const guide = await ui.find({ type: 'Button', key: 'kit-guide' })
  const close = await ui.find({ type: 'Button', key: 'kit-close' })
  const upd = await ui.find({ type: 'Button', key: 'kit-update' })
  const text = await allText(ui)
  await ui.unmount()
  return { isBox: guide !== undefined, guide: guide?.text, close: close?.text, update: upd?.text, text }
}

async function pressKit($: Engine, key: 'kit-guide' | 'kit-close' | 'kit-update') {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key })
  await ui.unmount()
}

function kitMemory(world: World) {
  return JSON.parse(world.writes?.[KIT_MEMORY] ?? '{}') as Record<string, unknown>
}

test('kit versions compare as numbers, and either part newer is an update', () => {
  expect(compareVersions('0.10.0', '0.9.1')).toBe(1)
  expect(compareVersions('3.1.8', '3.1.8')).toBe(0)
  expect(compareVersions('3.1', '3.1.0')).toBe(0)
  expect(isNewerKit({ team: '3.1.8', band: '0.10.1' }, { team: '3.1.8', band: '0.10.0' })).toBe(true)
  expect(isNewerKit({ team: '3.1.8', band: '0.9.9' }, { team: '3.1.8', band: '0.10.0' })).toBe(false)
  expect(versionFromManifest('﻿{"version":"3.1.9"}')).toBe('3.1.9')
  expect(versionFromManifest('{"version":"latest"}')).toBe(null)
  expect(versionFromManifest('<html>404</html>')).toBe(null)
})

test("the repository comes from the kit's own installer: the test repo on a test PC", () => {
  expect(repoFromInstaller(INSTALLER_LINE)).toBe('DHV-med/claude-starter-kit')
  expect(repoFromInstaller(INSTALLER_LINE.replace('starter-kit/', 'starter-kit-test/'))).toBe('DHV-med/claude-starter-kit-test')
  expect(repoFromInstaller('nothing here')).toBe(null)
})

test("the update message is the guide's install message, word for word", () => {
  const url = 'https://raw.githubusercontent.com/DHV-med/claude-starter-kit/main/install.ps1'
  expect(installMessage('he', 'DHV-med/claude-starter-kit')).toBe(`תתקין לי את ערכת הצוות של DHV. קובץ ההתקנה:\n${url}`)
  expect(installMessage('en', 'DHV-med/claude-starter-kit')).toBe(`Install the DHV team kit for me. The install file:\n${url}`)
  expect(rtlLine('he', 'א')).toBe('⁧א⁩')
  expect(rtlLine('en', 'a')).toBe('a')
})

test('when the after-update box shows', () => {
  const v = { team: '3.1.9', band: ROW_VERSION }
  expect(updatedVerdict(undefined, v, ROW_VERSION, true)).toBe('remember') // a first install: the tour comes first
  expect(updatedVerdict(undefined, v, ROW_VERSION, false)).toBe('show') // an earlier kit, before this row
  expect(updatedVerdict(OLD_SEEN, v, ROW_VERSION, false)).toBe('show')
  expect(updatedVerdict(OLD_SEEN, v, ROW_VERSION, true)).toBe('show') // updated before finishing /start
  expect(updatedVerdict(kitKey(v), v, ROW_VERSION, false)).toBe('none')
  expect(updatedVerdict(OLD_SEEN, { team: '3.1.9', band: '9.9.9' }, ROW_VERSION, false)).toBe('none') // not restarted yet
})

test('when the Update kit button shows, and the daily check', () => {
  const v = { team: '3.1.9', band: ROW_VERSION }
  expect(isUpdateWaiting(undefined, v, ROW_VERSION)).toBe(false)
  expect(isUpdateWaiting({ team: '3.2.0', band: ROW_VERSION }, v, ROW_VERSION)).toBe(true)
  expect(isUpdateWaiting(v, v, ROW_VERSION)).toBe(false)
  expect(isUpdateWaiting({ team: '3.2.0', band: ROW_VERSION }, { team: '3.2.0', band: '9.9.9' }, ROW_VERSION)).toBe(false)
  expect(isCheckDue({}, T0)).toBe(true)
  expect(isCheckDue({ checkedAt: T0 }, T0 + CHECK_EVERY_MS - 1)).toBe(false)
  expect(isCheckDue({ checkedAt: T0 }, T0 + CHECK_EVERY_MS)).toBe(true)
  expect(parseKitMemory('not json')).toEqual({})
  expect(parseKitMemory('{"seen":"a","checkedAt":5,"remote":{"team":"1","band":"2"},"x":1}')).toEqual({
    seen: 'a',
    checkedAt: 5,
    remote: { team: '1', band: '2' },
  })
})

test('the first chat after an update shows the box, in Hebrew, once', async ($, on) => {
  const { seen, world } = kitWorld(on, { memory: { seen: OLD_SEEN } })
  await boot($, on, world)
  const row = await kitRow($)
  expect(row.isBox).toBe(true)
  expect(row.text).toContain(KIT_WORDS.he.updated('3.1.9'))
  expect(row.text).toContain('←')
  expect([row.guide, row.close]).toEqual(['המדריך', 'סגירה'])
  expect(kitMemory(world).seen).toBe(OLD_SEEN) // not seen until it leaves the screen
  await $.turn.start({ text: 'x', turnId: 't1' })
  expect(kitMemory(world).seen).toBe(`3.1.9+${ROW_VERSION}`)
  // the next chat: already seen
  await $.session.end({ reason: 'clear' } as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await kitRow($)).isBox).toBe(false)
  expect(seen.toasts).toEqual([])
})

test('in English the after-update box speaks English, its arrow pointing right', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: OLD_SEEN }, settings: '{"language":"en","tour":{"done":["work"]}}' })
  await boot($, on, world)
  const row = await kitRow($)
  expect(row.text).toContain('The kit was updated to version 3.1.9.')
  expect(row.text).toContain('→')
  expect([row.guide, row.close]).toEqual(['Guide', 'Close'])
})

test('a chat with no screen does not use the box up: the next chat shows it', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: OLD_SEEN } })
  await boot($, on, world)
  // nothing drew the row (a headless run), then the chat ended
  await $.session.end({ reason: 'clear' } as never)
  expect(kitMemory(world).seen).toBe(OLD_SEEN)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((await kitRow($)).isBox).toBe(true)
})

test('an earlier kit with no memory of this row still gets the box', async ($, on) => {
  const { world } = kitWorld(on)
  await boot($, on, world)
  expect((await kitRow($)).isBox).toBe(true)
})

test('a first install shows no box: the Start button and the tour come first', async ($, on) => {
  const { world } = kitWorld(on, { settings: null })
  await boot($, on, world)
  const row = await kitRow($)
  expect(row.isBox).toBe(false)
  expect(row.text).toContain('התחלה')
  expect(kitMemory(world).seen).toBe(`3.1.9+${ROW_VERSION}`)
})

test('no box while the kit on disk is newer than the row that runs (Claude not restarted yet)', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: OLD_SEEN }, band: '9.9.9' })
  await boot($, on, world)
  expect((await kitRow($)).isBox).toBe(false)
  expect(kitMemory(world).seen).toBe(OLD_SEEN)
})

test("Guide opens the guide's own file beside the chat, and the box goes", async ($, on) => {
  const { seen, world } = kitWorld(on, { memory: { seen: OLD_SEEN } })
  await boot($, on, world)
  await pressKit($, 'kit-guide')
  expect(seen.opened).toEqual(['dhv-kit-guide'])
  expect(seen.ran).toEqual([]) // no /guide turn: the pane costs nothing of the usage limit
  expect((await kitRow($)).isBox).toBe(false)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...GUIDE, surface })
    expect((await ui.find({ key: 'guide' }))?.text).toBe('# מדריך קצר')
    await ui.unmount()
  }
})

test('where no pane can open, /guide shows the guide in the chat', async ($, on) => {
  const { seen, world } = kitWorld(on, { memory: { seen: OLD_SEEN }, paneOpens: false })
  await boot($, on, world)
  await pressKit($, 'kit-guide')
  expect(seen.ran).toEqual(['guide'])
  expect(seen.closed).toEqual(['dhv-kit-guide'])
})

test('Close takes the box away; so does the next message', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: OLD_SEEN } })
  await boot($, on, world)
  await pressKit($, 'kit-close')
  expect((await kitRow($)).isBox).toBe(false)
  expect(world.writes?.[TRACE] ?? '').toContain('kit-box gone=close saved=true')
  expect(kitMemory(world).seen).toBe(`3.1.9+${ROW_VERSION}`)
})

test('the box goes when the person sends the next message', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: OLD_SEEN } })
  await boot($, on, world)
  await $.turn.start({ text: 'x', turnId: 't1' })
  expect((await kitRow($)).isBox).toBe(false)
})

test('the after-update box draws on every surface', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: OLD_SEEN } })
  await boot($, on, world)
  for (const surface of SURFACES) expect((await kitRow($, surface)).isBox).toBe(true)
})

test('a newer kit on GitHub: the Update kit button appears after the check and fills the install message', async ($, on) => {
  const { seen, world } = kitWorld(on, { memory: { seen: `3.1.9+${ROW_VERSION}` }, remote: { team: '3.2.0', band: ROW_VERSION } })
  const { clock } = await boot($, on, world)
  expect((await kitRow($)).update).toBe(undefined)
  expect(seen.fetched).toEqual([]) // never on the start path
  await clock.advance(CHECK_DELAY_MS + 100)
  expect(seen.fetched).toEqual([TEAM_URL, BAND_URL])
  expect((await kitRow($)).update).toBe('עדכון ערכה')
  await pressKit($, 'kit-update')
  expect(seen.filled).toEqual([installMessage('he', 'DHV-med/claude-starter-kit')])
  expect(seen.toasts).toEqual([])
  expect(world.writes?.[TRACE] ?? '').toContain('update-check ok=true waiting=true team=3.2.0')
  expect(kitMemory(world).remote).toEqual({ team: '3.2.0', band: ROW_VERSION })
})

test('up to date: no button; GitHub unreachable: no button either, and the trace tells them apart', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: `3.1.9+${ROW_VERSION}` }, remote: { team: '3.1.9', band: ROW_VERSION } })
  const { clock } = await boot($, on, world)
  await clock.advance(CHECK_DELAY_MS + 100)
  expect((await kitRow($)).update).toBe(undefined)
  expect(world.writes?.[TRACE] ?? '').toContain('update-check ok=true waiting=false')
})

test('GitHub unreachable: no button, nothing remembered, asked again next chat', async ($, on) => {
  const { world } = kitWorld(on, { memory: { seen: `3.1.9+${ROW_VERSION}` }, remote: 'down' })
  const { clock } = await boot($, on, world)
  await clock.advance(CHECK_DELAY_MS + 100)
  expect((await kitRow($)).update).toBe(undefined)
  expect(world.writes?.[TRACE] ?? '').toContain('update-check ok=false')
  expect(kitMemory(world).checkedAt).toBe(undefined)
})

test("GitHub is asked once a day; the day's answer shows the button at once", async ($, on) => {
  const memory = { seen: `3.1.9+${ROW_VERSION}`, checkedAt: T0 - MINUTE, remote: { team: '3.2.0', band: ROW_VERSION } }
  const { seen, world } = kitWorld(on, { memory, remote: { team: '3.2.0', band: ROW_VERSION } })
  const { clock } = await boot($, on, world)
  expect((await kitRow($)).update).toBe('עדכון ערכה')
  await clock.advance(CHECK_DELAY_MS + 100)
  expect(seen.fetched).toEqual([])
})

test('a draft in the box is never replaced: a line says to empty it', async ($, on) => {
  const memory = { seen: `3.1.9+${ROW_VERSION}`, checkedAt: T0, remote: { team: '3.2.0', band: ROW_VERSION } }
  const { seen, world } = kitWorld(on, { memory, draft: 'half a sentence' })
  await boot($, on, world)
  await pressKit($, 'kit-update')
  expect(seen.filled).toEqual([])
  expect(seen.toasts).toEqual([rtlLine('he', KIT_WORDS.he.emptyBox)])
})

test('once Claude has run the installer, the button goes after the turn', async ($, on) => {
  const memory = { seen: `3.1.9+${ROW_VERSION}`, checkedAt: T0, remote: { team: '3.2.0', band: ROW_VERSION } }
  const { world } = kitWorld(on, { memory })
  await boot($, on, world)
  expect((await kitRow($)).update).toBe('עדכון ערכה')
  // the installer swapped the kit folder: a newer row waits for Claude to restart
  world.files = kitFiles('3.2.0', '9.9.9')
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.turn.complete({ turnId: 't1', answer: 'Installed.', durationMs: 1, isAborted: false, reason: 'answer' })
  expect((await kitRow($)).update).toBe(undefined)
})

test('no kit folder (a personal setup): no box, no button, nothing asked', async ($, on) => {
  const { seen, world } = kitWorld(on, { memory: { seen: OLD_SEEN }, remote: { team: '9.0.0', band: '9.0.0' } })
  world.files = {}
  const { clock } = await boot($, on, world)
  await clock.advance(CHECK_DELAY_MS + 100)
  const row = await kitRow($)
  expect([row.isBox, row.update]).toEqual([false, undefined])
  expect(seen.fetched).toEqual([])
})
