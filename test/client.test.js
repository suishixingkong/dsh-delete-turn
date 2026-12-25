// Browser-half tests: src/client.js is a classic client-module factory, so it
// loads in Node against a small DOM stub the same way the host loads it.
//
// What is locked down here (interop contract):
//   * §4 / I4 hidden-row attribution — a row another component declared hidden
//     must stay hidden when this plugin lifts its own claim, and the foreign
//     attribute must never be touched;
//   * §5 / I3 injection idempotency — repeated observer passes reuse the same
//     button node, never duplicate it, and never disturb a foreign sibling;
//   * I6 web/desktop isomorphism — relative routes only, no origin or
//     window.open, no Chromium-only surface;
//   * pass frequency — a streaming publish or a text-only mutation batch costs
//     no pass, a frame's records collapse into one, and the gate never starves
//     the ledger refresh or the self-healing backstop.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SOURCE = readFileSync(fileURLToPath(new URL('../src/client.js', import.meta.url)), 'utf8')
const SESSION_ID = 'session-11111111-1111-1111-1111-111111111111'
const OWNERS = { dshdt: 'data-dshdt-hidden', dshet: 'data-dshet-hidden', dsrr: 'data-dsrr-hidden' }

// --- selector support (only what the bundle and these tests use) ------------

function camelToAttr(prop) {
  return 'data-' + prop.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase())
}

function splitSelector(selector) {
  const parts = []
  let current = ''
  let depth = 0
  for (const ch of selector.trim()) {
    if (ch === '[') depth += 1
    if (ch === ']') depth -= 1
    if (depth === 0 && /\s/.test(ch)) {
      if (current.length > 0) parts.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current.length > 0) parts.push(current)
  return parts
}

function parseCompound(part) {
  const compound = { tag: null, id: null, attrs: [], classes: [] }
  let rest = part
  const tag = /^[a-zA-Z][\w-]*/.exec(rest)
  if (tag) {
    compound.tag = tag[0].toUpperCase()
    rest = rest.slice(tag[0].length)
  }
  while (rest.length > 0) {
    if (rest[0] === '[') {
      const end = rest.indexOf(']')
      const body = rest.slice(1, end).trim()
      const parsed = /^([\w-]+)\s*(?:([*^$]?=)\s*"?([^"\]]*)"?)?$/.exec(body)
      if (parsed === null) throw new Error('unsupported attribute selector: ' + body)
      compound.attrs.push({
        name: parsed[1].toLowerCase(),
        op: parsed[2] || null,
        value: parsed[3] === undefined ? null : parsed[3],
      })
      rest = rest.slice(end + 1)
    } else if (rest[0] === '.') {
      const parsed = /^\.([\w-]+)/.exec(rest)
      compound.classes.push(parsed[1])
      rest = rest.slice(parsed[0].length)
    } else if (rest[0] === '#') {
      const parsed = /^#([\w-]+)/.exec(rest)
      compound.id = parsed[1]
      rest = rest.slice(parsed[0].length)
    } else {
      throw new Error('unsupported selector token: ' + rest)
    }
  }
  return compound
}

const SELECTOR_CACHE = new Map()
function parseSelector(selector) {
  let parsed = SELECTOR_CACHE.get(selector)
  if (parsed === undefined) {
    parsed = splitSelector(selector).map(parseCompound)
    SELECTOR_CACHE.set(selector, parsed)
  }
  return parsed
}

function matchesCompound(element, compound) {
  if (compound.tag !== null && element.tagName !== compound.tag) return false
  if (compound.id !== null && element.getAttribute('id') !== compound.id) return false
  for (const name of compound.classes) if (!element.classList.contains(name)) return false
  for (const attr of compound.attrs) {
    const actual = element.getAttribute(attr.name)
    if (actual === null) return false
    if (attr.op === null) continue
    if (attr.op === '=' && actual !== attr.value) return false
    if (attr.op === '*=' && !actual.includes(attr.value)) return false
    if (attr.op === '^=' && !actual.startsWith(attr.value)) return false
    if (attr.op === '$=' && !actual.endsWith(attr.value)) return false
  }
  return true
}

function matchesSelector(element, compounds) {
  if (!matchesCompound(element, compounds[compounds.length - 1])) return false
  let index = compounds.length - 2
  let node = element.parentElement
  while (index >= 0 && node !== null) {
    if (matchesCompound(node, compounds[index])) index -= 1
    node = node.parentElement
  }
  return index < 0
}

// --- tiny DOM stub ----------------------------------------------------------

// Every attribute write goes through `setAttribute`, exactly like the real
// platform (where a write is what produces a MutationRecord and invalidates
// style). Counting them here is how a test proves a pass left the DOM alone.
const writeCounter = { attributes: 0, reset() { this.attributes = 0 } }

class StubElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase()
    // Real DOM elements are always nodeType 1; code that tells an element from a
    // text node in a MutationRecord reads it, so the stub has to carry it too.
    this.nodeType = 1
    this.ownerDocument = ownerDocument
    this.childNodes = []
    this.parentElement = null
    this.attrs = new Map()
    this.style = {}
    this.textContent = ''
    this.rectHeight = 20
    const self = this
    this.classList = {
      add(...names) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean))
        for (const name of names) set.add(name)
        self.className = [...set].join(' ')
      },
      remove(...names) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean))
        for (const name of names) set.delete(name)
        self.className = [...set].join(' ')
      },
      contains(name) {
        return self.className.split(/\s+/).includes(name)
      },
    }
    // Real-DOM semantics: dataset properties and data-* attributes are the same
    // storage, which is exactly what the attribution guard reads.
    this.dataset = new Proxy({}, {
      get: (_target, prop) => {
        if (typeof prop !== 'string') return undefined
        const value = self.getAttribute(camelToAttr(prop))
        return value === null ? undefined : value
      },
      set: (_target, prop, value) => {
        self.setAttribute(camelToAttr(prop), String(value))
        return true
      },
      deleteProperty: (_target, prop) => {
        self.removeAttribute(camelToAttr(prop))
        return true
      },
      has: (_target, prop) => typeof prop === 'string' && self.hasAttribute(camelToAttr(prop)),
    })
  }

  get className() {
    return this.getAttribute('class') || ''
  }

  set className(value) {
    this.setAttribute('class', String(value))
  }

  get firstElementChild() {
    return this.childNodes.length > 0 ? this.childNodes[0] : null
  }

  get lastElementChild() {
    return this.childNodes.length > 0 ? this.childNodes[this.childNodes.length - 1] : null
  }

  setAttribute(name, value) {
    writeCounter.attributes += 1
    this.attrs.set(String(name).toLowerCase(), String(value))
  }

  getAttribute(name) {
    const key = String(name).toLowerCase()
    return this.attrs.has(key) ? this.attrs.get(key) : null
  }

  hasAttribute(name) {
    return this.attrs.has(String(name).toLowerCase())
  }

  removeAttribute(name) {
    this.attrs.delete(String(name).toLowerCase())
  }

  appendChild(node) {
    if (node.parentElement !== null) node.parentElement.removeChild(node)
    this.childNodes.push(node)
    node.parentElement = this
    return node
  }

  removeChild(node) {
    const index = this.childNodes.indexOf(node)
    if (index >= 0) this.childNodes.splice(index, 1)
    node.parentElement = null
    return node
  }

  remove() {
    if (this.parentElement !== null) this.parentElement.removeChild(this)
  }

  descendants(out = []) {
    for (const child of this.childNodes) {
      out.push(child)
      child.descendants(out)
    }
    return out
  }

  querySelectorAll(selector) {
    const compounds = parseSelector(selector)
    return this.descendants().filter((element) => matchesSelector(element, compounds))
  }

  querySelector(selector) {
    const found = this.querySelectorAll(selector)
    return found.length > 0 ? found[0] : null
  }

  closest(selector) {
    const compounds = parseSelector(selector)
    let node = this
    while (node !== null) {
      if (matchesSelector(node, compounds)) return node
      node = node.parentElement
    }
    return null
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 100, bottom: this.rectHeight, width: 100, height: this.rectHeight }
  }
}

class StubDocument {
  constructor() {
    this.head = new StubElement('head', this)
    this.body = new StubElement('body', this)
    this.documentElement = new StubElement('html', this)
    this.documentElement.appendChild(this.head)
    this.documentElement.appendChild(this.body)
  }

  createElement(tagName) {
    return new StubElement(tagName, this)
  }

  querySelectorAll(selector) {
    const compounds = parseSelector(selector)
    return [...this.head.descendants(), ...this.body.descendants()].filter((element) => matchesSelector(element, compounds))
  }

  querySelector(selector) {
    const found = this.querySelectorAll(selector)
    return found.length > 0 ? found[0] : null
  }
}

// --- bundle host ------------------------------------------------------------

const DEFAULT_PAYLOAD = { ok: true, hidden: [], surface: [3], replyTurns: [], edits: [], markerTurns: [], lastSeq: 3 }

/** The shipped anchor list, restored by tests that override it. */
const DEFAULT_ANCHOR_NAMES = ['[class*="mtx-actions"]', '[class*="_actions"]']

function createEnv(options = {}) {
  // A caller can hand in a document another module instance already worked on:
  // that is what a re-apply over a live page looks like (new factory, new
  // module-level WeakMaps, same DOM).
  const document = options.document || new StubDocument()
  const state = { loaded: null, fetchCalls: [], rafQueue: [], timers: [], observers: [], cleanups: [], cancelledFrames: [], clearedTimers: [] }
  const payload = options.payload || DEFAULT_PAYLOAD
  // `deleteResponses` scripts the /delete route call by call, so a test can make
  // the first attempt report the forced-confirmation code and the retry succeed.
  const deleteQueue = Array.isArray(options.deleteResponses) ? [...options.deleteResponses] : []
  const fetchStub = (url, init) => {
    state.fetchCalls.push({ url, init })
    if (options.fetchFails === true) return Promise.reject(new Error('offline'))
    if (deleteQueue.length > 0 && String(url).startsWith('/dsh-delete-turn/delete')) {
      const next = deleteQueue.shift()
      return Promise.resolve({ ok: next.status === 200, status: next.status, json: async () => next.body })
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => payload })
  }
  class MutationObserverStub {
    constructor(callback) {
      this.callback = callback
      this.disconnected = false
      state.observers.push(this)
    }

    observe(target, opts) {
      this.target = target
      this.options = opts
    }

    disconnect() {
      this.disconnected = true
    }
  }
  const window = {
    __ModuleLoader__: { load: (spec) => { state.loaded = spec } },
    setTimeout: (fn, ms) => { state.timers.push({ fn, ms }); return state.timers.length },
    clearTimeout: (handle) => { state.clearedTimers.push(handle) },
  }
  // `syncFrames` models an environment whose requestAnimationFrame runs the
  // callback BEFORE returning (a stub, a polyfill, a reduced-motion path) and
  // returns no handle - the case that used to wedge the overlay's scheduler.
  const requestAnimationFrame = (fn) => {
    if (options.syncFrames === true) {
      fn()
      return undefined
    }
    state.rafQueue.push(fn)
    return state.rafQueue.length
  }
  // The real platform cancels a queued frame by its handle. A no-op here would
  // let the scheduler look like it cancelled while the callback still fired,
  // which is exactly the bug this pair exists to catch.
  const cancelAnimationFrame = (handle) => {
    state.cancelledFrames.push(handle)
    if (typeof handle === 'number') state.rafQueue[handle - 1] = undefined
  }
  const react = {
    useEffect(effect) {
      const cleanup = effect()
      if (typeof cleanup === 'function') state.cleanups.push(cleanup)
    },
    // Enough for a one-shot render: the settings card's toggle writes through
    // the store itself, so a re-render is not needed to observe the change.
    useState(initial) {
      return [initial, () => {}]
    },
  }
  const jsx = (type, props) => ({ type, props })
  const requireStub = (id) => {
    if (id === 'react') return react
    if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: Symbol('Fragment') }
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return { Modal: jsx, Button: jsx, Checkbox: jsx }
    throw new Error('unexpected client require: ' + id)
  }
  const factory = new Function(
    'window',
    'document',
    'MutationObserver',
    'HTMLElement',
    'fetch',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'console',
    SOURCE,
  )
  // `frameless` models an environment with no animation frame at all (the
  // scheduler then falls back to setTimeout, and its handle has to be cancelled
  // with clearTimeout instead).
  factory(
    window,
    document,
    MutationObserverStub,
    StubElement,
    fetchStub,
    options.frameless === true ? undefined : requestAnimationFrame,
    options.frameless === true ? undefined : cancelAnimationFrame,
    console,
  )
  const spec = state.loaded
  assert.ok(spec, 'the bundle must register itself with window.__ModuleLoader__')

  return {
    document,
    state,
    spec,
    module: spec.factory(requireStub),
    addRow(rowOptions = {}) {
      const row = document.createElement('div')
      row.setAttribute('data-chat-flow-key', rowOptions.key || 'k1')
      // 0.3.0-rc.1 起，过程组的行把纯 node key 放在 `data-chat-node-key` 上，
      // 而 `data-chat-flow-key` 变成了复合 key。桩要能造出这两种形状。
      if (rowOptions.nodeKey !== undefined) row.setAttribute('data-chat-node-key', rowOptions.nodeKey)
      if (rowOptions.groupKey !== undefined) row.setAttribute('data-chat-group-key', rowOptions.groupKey)
      if (rowOptions.stepProcess === true) row.setAttribute('data-step-process', 'true')
      if (rowOptions.flowKind !== undefined) row.setAttribute('data-chat-flow-kind', rowOptions.flowKind)
      if (rowOptions.turn !== undefined) row.setAttribute('data-chat-turn', String(rowOptions.turn))
      if (rowOptions.actions === true) {
        const bar = document.createElement('div')
        bar.setAttribute('class', 'ds_chat_message_actions_1a2b')
        const own = document.createElement('button')
        own.setAttribute('class', 'host-action')
        bar.appendChild(own)
        row.appendChild(bar)
      }
      document.body.appendChild(row)
      return row
    },
    snapshotFor(rows, seqOf, nodeOf) {
      const nodes = new Map()
      for (const row of Array.isArray(rows) ? rows : [rows]) {
        // 宿主不给「过程组外壳」生成节点：它的 key 是 group key，不是节点 key。
        // 夹具要是给它也造一个节点，就测不出「外壳该跟着本组一起消失」这件事。
        if (row.getAttribute('data-chat-group-key') !== null || row.getAttribute('data-step-process') !== null) continue
        // 快照的钥匙是**节点 key**。0.3.0-rc.1 里过程行的 flow-key 已经变成
        // `[nodeKey, part]` 的复合值，拿它当钥匙就等于在真实环境里造了一份错的快照。
        const key = row.getAttribute('data-chat-node-key') ?? row.getAttribute('data-chat-flow-key')
        // 复合 key（`["process", member, part]` / `[nodeKey, part]`）是包装行的，
        // 它的锚点是里面那一项，本身不是一个节点。真实快照不会给它建条目。
        if (key.startsWith('[')) continue
        // A row normally names the seq the log appended, but a message another
        // producer replaced is drawn from its live node - so a caller can pin
        // that seq and test the mapping in both directions.
        const seq = seqOf && typeof seqOf[key] === 'number' ? seqOf[key] : 3
        // A caller may also dictate the node itself, for rows whose kind is not
        // a message (an answer step, a tail, a failure card).
        const override = nodeOf && nodeOf[key]
        nodes.set(key, override ? { anchorSeq: seq, ...override } : { kind: 'user', data: { seq }, anchorSeq: seq })
      }
      return { nodes }
    },
    // What another owner does when it hides a row: its own attribution
    // attribute plus the inline hide.
    hideByPlugin(row, ns) {
      row.setAttribute(OWNERS[ns], '1')
      row.style.display = 'none'
    },
    settle() {
      return new Promise((resolve) => setTimeout(resolve, 0)).then(() => new Promise((resolve) => setTimeout(resolve, 0)))
    },
    mutate() {
      for (const observer of state.observers) if (!observer.disconnected) observer.callback([])
      for (const fn of state.rafQueue.splice(0)) fn()
    },
    /** Deliver one batch to the live observers, the way the platform does. */
    deliver(records) {
      for (const observer of state.observers) if (!observer.disconnected) observer.callback(records)
    },
    /** Run whatever the next frame would run, without delivering a batch. */
    flushFrames() {
      for (const fn of state.rafQueue.splice(0)) if (typeof fn === 'function') fn()
    },
    writeCounter() { return writeCounter },
    cancelledFrames() { return state.cancelledFrames },
    clearedTimers() { return state.clearedTimers },
    frames() { return state.rafQueue.filter((fn) => typeof fn === 'function').length },
    fireTimers() {
      for (const timer of state.timers.splice(0)) timer.fn()
    },
  }
}

function mount(options = {}) {
  const env = createEnv(options)
  const components = new Map()
  const locales = new Map()
  // Every cleanup an effect registered, so a test can run what a fiber teardown
  // runs (cordis disposes them newest first).
  const disposers = []
  const ctx = {
    effect: (fn) => {
      const cleanup = fn()
      if (typeof cleanup === 'function') disposers.push(cleanup)
      return cleanup
    },
    inject: (names, fn) => fn({}),
    slots: {
      // `withoutUserActions` 模拟 0.3.0 之前的宿主：没有
      // conversation.chat.user-actions 这个槽，inject 的回调永远不跑。
      inject: (name, fn) => {
        if (options.withoutUserActions === true && name === 'conversation.chat.user-actions') return () => {}
        return fn()
      },
      register(slotSpec, Component) {
        components.set(slotSpec.name + '#' + slotSpec.id, { spec: slotSpec, Component })
        return () => {}
      },
    },
    locale: {
      register(ns, dict) {
        locales.set(ns, dict)
        return () => {}
      },
    },
  }
  env.module.apply(ctx)
  env.components = components
  env.locales = locales
  env.dispose = () => {
    for (const cleanup of disposers.splice(0).reverse()) cleanup()
  }
  return env
}

// Mount the overlay entry the way the host does: the slot registration hands
// back the controller, and the standard hooks feed it the chat snapshot.
function mountOverlay(options = {}) {
  const env = mount(options)
  const entry = env.components.get('conversation.input.overlay#delete-turn')
  assert.ok(entry, 'the overlay slot must register under its own id')
  const injected = entry.spec.inject(options.sessionId || SESSION_ID)
  const dict = env.locales.get('dsh-delete-turn')
  const t = (key) => (dict && dict.zh[key]) || key
  const render = (snapshot) => {
    for (const cleanup of env.state.cleanups.splice(0)) cleanup()
    const tree = entry.Component({
      useChat: (selector) => selector(snapshot),
      useDeletion: (selector) => selector(injected.hooks.deletion.getSnapshot()),
      controller: injected.controller,
      t,
    })
    // The pass is coalesced to the next frame now, so a render hands the
    // scheduler its inputs and the frame that follows runs it. Flushing here is
    // what the browser would do before the next paint.
    //
    // `holdFrames` leaves the queued frame where it is, so a test can unmount
    // with a pass still in flight - the state `clear()` has to cancel.
    if (options.holdFrames !== true) for (const fn of env.state.rafQueue.splice(0)) fn()
    return tree
  }
  return { env, controller: injected.controller, render, spec: entry.spec }
}

// The header entry is its own slot registration sharing the same per-session
// controller; a test mounts it the way the host does.
function mountHeader(options = {}) {
  const env = mount(options)
  const entry = env.components.get('conversation.session.header.utilities#delete-turn')
  assert.ok(entry, 'the header utilities slot must register under its own id')
  const injected = entry.spec.inject(options.sessionId || SESSION_ID)
  return { env, controller: injected.controller }
}

function mountHeaderTree(env, controller) {
  const entry = env.components.get('conversation.session.header.utilities#delete-turn')
  const dict = env.locales.get('dsh-delete-turn')
  const t = (key) => (dict && dict.zh[key]) || key
  return entry.Component({
    useDeletion: (selector) => selector(controller.getSnapshot()),
    controller,
    t,
  })
}

// --- statistics tab: per-step actions (the only surface this plugin decorates) ---
//
// The official Statistics table (dsh-experimental-client-ui-stats) renders its
// turn rows as `tr[data-turn]` and its step rows as plain `tr`s carrying a CSS
// Module class whose token contains `stepRow`; the first cell holds the
// localized "Step N" label. These rows have no chat-flow anchors and never enter
// the Chat snapshot, so they exercise a separate half of the same pass.

const STATS_PAYLOAD = {
  ...DEFAULT_PAYLOAD,
  surface: [4, 5, 8, 20],
  stepStates: [
    { turn: 1, step: 1, state: 'deletable', seqs: [6, 7] },
    { turn: 1, step: 2, state: 'deletable', seqs: [8] },
    { turn: 1, step: 3, state: 'deleted', seqs: [13] },
    { turn: 2, step: 1, state: 'deletable', seqs: [20] },
  ],
  lastSeq: 30,
}

/**
 * Build the official statistics table shape in the DOM stub.
 * @param env - createEnv result.
 * @param turns - [{ turn, steps: [{ step, label?, className? }], extras?: [...] }]
 */
function addStatsTable(env, turns) {
  const doc = env.document
  const table = doc.createElement('table')
  const tbody = doc.createElement('tbody')
  table.appendChild(tbody)
  doc.body.appendChild(table)
  const rows = new Map()
  const makeRow = (className, firstText, data = {}) => {
    const row = doc.createElement('tr')
    if (className) row.className = className
    for (const [name, value] of Object.entries(data)) row.setAttribute(name, value)
    for (let i = 0; i < 11; i += 1) {
      const td = doc.createElement('td')
      if (i === 0) {
        td.className = 'O9N_wq_stepCell'
        td.textContent = firstText
      }
      row.appendChild(td)
    }
    return row
  }
  for (const turn of turns) {
    const turnRow = makeRow('O9N_wq_turnRow', `第 ${turn.turn} 轮`, { 'data-turn': String(turn.turn) })
    tbody.appendChild(turnRow)
    rows.set(`turn:${turn.turn}`, turnRow)
    for (const step of turn.steps || []) {
      const row = makeRow(
        step.className !== undefined ? step.className : 'O9N_wq_stepRow O9N_wq_stepRowClickable',
        step.label !== undefined ? step.label : `第 ${step.step} 步`,
      )
      tbody.appendChild(row)
      rows.set(`step:${turn.turn}:${step.step}`, row)
    }
    for (const extra of turn.extras || []) {
      const row = doc.createElement('tr')
      if (extra.className) row.className = extra.className
      const td = doc.createElement('td')
      if (extra.colSpan) td.setAttribute('colspan', String(extra.colSpan))
      td.textContent = extra.text || ''
      row.appendChild(td)
      tbody.appendChild(row)
      if (extra.key) rows.set(extra.key, row)
    }
  }
  return { table, tbody, rows }
}

function statsDeleteButton(row) {
  return row.querySelector('.dshdt-stats-delete')
}

function statsCheckButton(row) {
  return row.querySelector('.dshdt-stats-check')
}

function click(button) {
  button.onclick({ preventDefault() {}, stopPropagation() {} })
}

function deleteCalls(env) {
  return env.state.fetchCalls.filter((call) => String(call.url).startsWith('/dsh-delete-turn/delete'))
}

function rowConfigEntry(env) {
  for (const entry of env.components.values()) {
    if (entry.spec.name === 'plugins.bundle.config') return entry
  }
  return undefined
}

/** Render the SelectionBar element the overlay tree carries, or null when hidden. */
function selectionBarTree(tree) {
  const element = tree.props.children[1]
  if (element === null || element === undefined) return null
  return typeof element.type === 'function' ? element.type(element.props) : element
}

async function settleStats(env, render, snapshot, extra = 0) {
  render(snapshot)
  await env.settle()
  render(snapshot)
  env.flushFrames()
  for (let i = 0; i < extra; i += 1) {
    await env.settle()
    render(snapshot)
    env.flushFrames()
  }
}

// --- the conversation tab must stay exactly as the host drew it ---------------

test('注册浮层、设置卡与标题栏多选入口；聊天操作槽不再注册', () => {
  const env = mount()
  const names = [...env.components.values()].map((entry) => entry.spec.name)
  assert.deepEqual(
    names.sort(),
    ['conversation.input.overlay', 'conversation.session.header.utilities', 'plugins.bundle.config'].sort(),
  )
  assert.equal(names.includes('conversation.chat.assistant-actions'), false, 'no reply action strip entry')
  assert.equal(names.includes('conversation.chat.user-actions'), false, 'no user message action entry')
})

test('对话页恢复原有「删除这一步」：工具调用卡有入口，消息/回复/整轮行没有', async () => {
  const payload = { ...STATS_PAYLOAD, surface: [3, 7, 8, 20], turnSeqs: [3], replyTurns: [1] }
  const { env, render, controller } = mountOverlay({ payload })
  const userRow = env.addRow({ key: 'user1', turn: 1, actions: true })
  const toolRow = env.addRow({ key: 'tool1', turn: 1 })
  const answerRow = env.addRow({ key: 'answer1', turn: 1 })
  const tailRow = env.addRow({ key: 'tail1', turn: 1 })
  const snapshot = env.snapshotFor(
    [userRow, toolRow, answerRow, tailRow],
    { user1: 3, tool1: 7, answer1: 8, tail1: 8 },
    {
      user1: { kind: 'user', data: { seq: 3 } },
      tool1: { kind: 'tool-call', data: { root: { seq: 7 } } },
      answer1: { kind: 'assistant-step', data: { finalNode: { messageId: 'm1', seq: 8 } } },
      tail1: { kind: 'turn-tail', data: { turn: 1, closing: { finalNode: { messageId: 'm1' } } } },
    },
  )
  await settleStats(env, render, snapshot)

  // A tool call row gets the original step-level trash action.
  const host = toolRow.querySelectorAll('.dshdt-action-host')
  assert.equal(host.length, 1, 'tool card has exactly one injected host')
  assert.equal(host[0].getAttribute('data-dshdt-badge-only'), null, 'the step host is not badge-only')
  const deleteButton = toolRow.querySelectorAll('.dshdt-action')[0]
  assert.equal(deleteButton.getAttribute('aria-label'), '删除这一步')
  assert.equal(toolRow.getAttribute('data-dshdt-turn'), null, 'no whole-turn action is enabled')
  assert.equal(toolRow.classList.contains('dshdt-select-on'), false, 'checkbox overlay is not shown on chat rows')
  assert.equal(toolRow.querySelectorAll('.dshdt-check')[0].parentElement, host[0], 'the hidden checkbox stays inside the host')
  click(deleteButton)
  assert.deepEqual(controller.getSnapshot().dialog, { mode: 'step', seq: 7, label: 'step' }, 'clicking deletes just this step')
  controller.close()

  // User messages, final assistant answers and turn tails are multi-select
  // targets only: they carry a badge-only host whose delete/turn buttons are
  // pointer-events:none and hidden by CSS; the checkbox stays inside the host
  // until the header toggle enters multi-select mode.
  for (const row of [userRow, answerRow, tailRow]) {
    const hosts = row.querySelectorAll('.dshdt-action-host')
    assert.equal(hosts.length, 1, 'multi-select target gets a badge-only host')
    assert.equal(hosts[0].getAttribute('data-dshdt-badge-only'), '1')
    assert.equal(row.querySelectorAll('.dshdt-action').length, 1, 'only the host builder button exists, hidden by CSS')
    assert.equal(row.querySelectorAll('.dshdt-action')[0].onclick, null, 'no single-row delete action is wired')
    assert.equal(row.querySelectorAll('.dshdt-check').length, 1)
    assert.equal(row.querySelectorAll('.dshdt-check')[0].parentElement, hosts[0], 'checkbox waits inside the hidden host')
    assert.equal(row.getAttribute('data-dshdt-select'), null, 'not in selection mode')
    assert.equal(row.classList.contains('dshdt-select-on'), false)
    assert.equal(row.getAttribute('data-dshdt-turn'), null)
  }
  assert.equal(env.document.querySelectorAll('.dshdt-selectbar').length, 0, 'no floating batch bar on chat')
})

test('标题栏恢复多选入口：勾选框出现在消息/步骤/回复行，可一次批量删除', async () => {
  const payload = { ...STATS_PAYLOAD, surface: [3, 7, 8, 20], turnSeqs: [3], replyTurns: [1] }
  const { env, render, controller } = mountOverlay({
    payload,
    deleteResponses: [
      {
        status: 200,
        body: {
          ok: true,
          replacementSeq: 50,
          replacements: [49, 50],
          hidden: [
            { seq: 3, mode: 'batch' },
            { seq: 7, mode: 'batch' },
            { seq: 8, mode: 'batch' },
          ],
          lastSeq: 50,
        },
      },
    ],
  })
  const userRow = env.addRow({ key: 'user1', turn: 1, actions: true })
  const toolRow = env.addRow({ key: 'tool1', turn: 1 })
  const answerRow = env.addRow({ key: 'answer1', turn: 1 })
  const tailRow = env.addRow({ key: 'tail1', turn: 1 })
  const snapshot = env.snapshotFor(
    [userRow, toolRow, answerRow, tailRow],
    { user1: 3, tool1: 7, answer1: 8, tail1: 8 },
    {
      user1: { kind: 'user', data: { seq: 3 } },
      tool1: { kind: 'tool-call', data: { root: { seq: 7 } } },
      answer1: { kind: 'assistant-step', data: { finalNode: { messageId: 'm1', seq: 8 } } },
      tail1: { kind: 'turn-tail', data: { turn: 1, closing: { finalNode: { messageId: 'm1' } } } },
    },
  )
  await settleStats(env, render, snapshot)

  const headerIdle = mountHeaderTree(env, controller)
  assert.equal(headerIdle.type, 'button')
  assert.equal(headerIdle.props['aria-pressed'], 'false')
  assert.equal(headerIdle.props['aria-label'], '多选删除')
  headerIdle.props.onClick({ preventDefault() {}, stopPropagation() {} })
  assert.equal(controller.getSnapshot().selecting, true, 'the Session header toggle enters multi-select')

  const headerActive = mountHeaderTree(env, controller)
  assert.equal(headerActive.props['aria-pressed'], 'true')
  assert.equal(headerActive.props['aria-label'], '取消')
  render(snapshot)
  env.flushFrames()

  for (const row of [userRow, toolRow, answerRow, tailRow]) {
    assert.equal(row.getAttribute('data-dshdt-select'), '1', 'row advertises its toggle once mode is on')
    assert.equal(row.classList.contains('dshdt-select-on'), true)
    const checks = row.querySelectorAll('.dshdt-check')
    assert.equal(checks.length, 1)
    assert.equal(checks[0].parentElement, row, 'the checkbox is pinned to the row for the duration of the mode')
  }

  click(userRow.querySelectorAll('.dshdt-check')[0])
  click(toolRow.querySelectorAll('.dshdt-check')[0])
  click(answerRow.querySelectorAll('.dshdt-check')[0])
  assert.deepEqual(
    [...controller.getSnapshot().selected.keys()],
    ['message:3', 'step:7', 'reply:t1'],
    'message, step and reply targets can be marked together',
  )
  let tree = render(snapshot)
  env.flushFrames()
  assert.ok(selectionBarTree(tree) !== null, 'the floating batch bar is visible')
  assert.equal(selectionBarTree(tree).props.children[0].props.children, '已选 3项')

  assert.equal(controller.getSnapshot().pending, false)
  assert.equal(env.module.getPrefs().ask, true)
  controller.requestBatch()
  assert.deepEqual(controller.getSnapshot().dialog, { mode: 'batch', count: 3 })
  await controller.confirm()
  const deletes = deleteCalls(env)
  assert.equal(deletes.length, 1, 'one request carries every marked row')
  assert.deepEqual(JSON.parse(deletes[0].init.body).targets, [
    { mode: 'message', seq: 3 },
    { mode: 'step', seq: 7 },
    { mode: 'reply', turn: 1 },
  ])
  assert.equal(controller.getSnapshot().selecting, false)
  assert.equal(controller.getSnapshot().selected.size, 0)

  tree = render(snapshot)
  env.flushFrames()
  assert.equal(selectionBarTree(tree), null, 'a landed batch leaves multi-select')
  for (const row of [userRow, toolRow, answerRow, tailRow]) {
    assert.equal(row.getAttribute('data-dshdt-select'), null, 'toggles hide/remove with the deleted row')
    assert.equal(row.dataset.dshdtHidden, '1', 'rows whose content the batch shadowed start collapsing away')
    assert.equal(row.querySelectorAll('.dshdt-check').length, 0, 'the deleted row host is removed')
  }

  // The header toggle can also leave the mode without deleting anything.
  const headerAgain = mountHeaderTree(env, controller)
  headerAgain.props.onClick({ preventDefault() {}, stopPropagation() {} })
  assert.equal(controller.getSnapshot().selecting, true)
  const headerLeave = mountHeaderTree(env, controller)
  headerLeave.props.onClick({ preventDefault() {}, stopPropagation() {} })
  assert.equal(controller.getSnapshot().selecting, false, 'a second click leaves multi-select')
  assert.equal(controller.getSnapshot().selected.size, 0)
})

test('对话页恢复原有思考卡「删除这一步」：最终回复里的思考卡也可单删该步', async () => {
  const { env, render, controller } = mountOverlay({ payload: { ...STATS_PAYLOAD, surface: [8, 20] } })
  const row = env.addRow({ key: 'answer-with-think', turn: 2 })
  const think = env.document.createElement('div')
  think.setAttribute('data-variant', 'think')
  row.appendChild(think)
  const snapshot = env.snapshotFor(
    row,
    { 'answer-with-think': 8 },
    { 'answer-with-think': { kind: 'assistant-step', data: { finalNode: { messageId: 'm1', seq: 8 } } } },
  )
  await settleStats(env, render, snapshot)

  const host = think.querySelectorAll('.dshdt-think-action')
  assert.equal(host.length, 1, 'reasoning card gets its own step action host')
  const button = think.querySelectorAll('.dshdt-action')[0]
  assert.equal(button.getAttribute('aria-label'), '删除这一步')
  click(button)
  assert.deepEqual(controller.getSnapshot().dialog, { mode: 'step', seq: 8, label: 'step' })
  // The final answer row itself still offers no row-level reply/turn delete.
  assert.equal(row.querySelectorAll('.dshdt-action-host').filter((node) => !node.classList.contains('dshdt-think-action')).length, 0)
})

test('对话页：已删除的步骤行折叠隐藏且不再有入口，存活步骤仍保留删除这一步', async () => {
  const payload = {
    ...STATS_PAYLOAD,
    surface: [8, 20],
    hidden: [{ seq: 6, mode: 'step', replacement: 40 }],
  }
  const { env, render } = mountOverlay({ payload })
  const hiddenRow = env.addRow({ key: 'gone', turn: 1 })
  const keptRow = env.addRow({ key: 'kept', turn: 1 })
  const snapshot = env.snapshotFor(
    [hiddenRow, keptRow],
    { gone: 6, kept: 8 },
    {
      gone: { kind: 'tool-call', data: { root: { seq: 6 } } },
      kept: { kind: 'tool-call', data: { root: { seq: 8 } } },
    },
  )
  await settleStats(env, render, snapshot)

  assert.equal(hiddenRow.style.display, 'none', 'the transcript row for the deleted step collapses away')
  assert.equal(hiddenRow.dataset.dshdtHidden, '1')
  assert.equal(hiddenRow.querySelectorAll('.dshdt-action-host').length, 0, 'a deleted step offers no action')
  assert.equal(keptRow.style.display === 'none', false, 'the surviving step stays visible')
  const keptDelete = keptRow.querySelectorAll('.dshdt-action')
  assert.equal(keptDelete.length, 1)
  assert.equal(keptDelete[0].getAttribute('aria-label'), '删除这一步')
  for (const row of [hiddenRow, keptRow]) {
    assert.equal(row.getAttribute('data-dshdt-turn'), null)
    assert.equal(row.getAttribute('data-dshdt-no-target'), null)
  }
})

test('升级或重新 apply 时，旧版本注入到对话页的节点会被清掉', async () => {
  const { env, render } = mountOverlay({ payload: STATS_PAYLOAD })
  const chatRow = env.addRow({ key: 'k1', turn: 1 })
  const snapshot = env.snapshotFor(chatRow)
  await settleStats(env, render, snapshot)

  // Simulate nodes a previous build (0.4.x) left in the transcript.
  const legacyHost = env.document.createElement('span')
  legacyHost.className = 'dshdt-action-host dshdt-floating'
  legacyHost.setAttribute('data-dshdt-action-host', '1')
  const legacyButton = env.document.createElement('button')
  legacyButton.className = 'dshdt-action dshdt-row-action'
  legacyHost.appendChild(legacyButton)
  chatRow.appendChild(legacyHost)
  chatRow.classList.add('dshdt-row')
  assert.equal(chatRow.querySelectorAll('.dshdt-action-host').length, 1)

  env.dispose()
  assert.equal(chatRow.querySelectorAll('.dshdt-action-host').length, 0, 'the legacy host is swept on dispose')
  assert.equal(chatRow.querySelectorAll('.dshdt-action').length, 0)
})

// --- statistics rows: entry points and state ----------------------------------

test('统计页：每个可删除的步骤行首列都有删除与勾选入口，已删除与无关行被正确区分', async () => {
  const { env, render } = mountOverlay({ payload: STATS_PAYLOAD })
  const { rows } = addStatsTable(env, [
    {
      turn: 1,
      steps: [
        { step: 1 },
        { step: 2 },
        { step: 3 },
        { step: 4, label: '第 4 步' }, // absent from stepStates → no entry
      ],
      extras: [
        { key: 'event', className: 'O9N_wq_eventRow', text: '请求头 12:00:00' },
        { key: 'compaction', className: 'O9N_wq_compactionRow', text: '压缩 12:00:00–12:01:00' },
        { key: 'detail', text: '这一步的回答正文', colSpan: 11 },
      ],
    },
    { turn: 2, steps: [{ step: 1 }] },
  ])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)

  for (const key of ['step:1:1', 'step:1:2', 'step:2:1']) {
    const row = rows.get(key)
    assert.equal(row.getAttribute('data-dshdt-stats-state'), 'deletable', key + ' is advertised as deletable')
    const host = row.querySelectorAll('.dshdt-stats-host')
    assert.equal(host.length, 1, key + ' gets exactly one host')
    assert.equal(host[0].parentElement, row.querySelectorAll('td')[0], key + ' host lives in the first cell')
    assert.equal(host[0].getAttribute('data-dshdt-stats-select'), '1', key + ' checkbox is always available, without any mode toggle')
    assert.equal(row.querySelectorAll('.dshdt-stats-delete').length, 1, key + ' has one delete button')
    assert.equal(statsDeleteButton(row).getAttribute('aria-label'), '删除这一步')
    assert.equal(statsDeleteButton(row).hasAttribute('hidden'), false)
    assert.equal(statsCheckButton(row).hasAttribute('hidden'), false)
    assert.equal(statsCheckButton(row).getAttribute('aria-label'), '多选删除')
    assert.equal(statsCheckButton(row).getAttribute('aria-pressed'), 'false')
    assert.equal(row.querySelectorAll('.dshdt-stats-badge')[0].textContent, '', key + ' is not labeled deleted')
  }

  const deleted = rows.get('step:1:3')
  assert.equal(deleted.getAttribute('data-dshdt-stats-state'), 'deleted')
  assert.equal(deleted.querySelectorAll('.dshdt-stats-badge')[0].textContent, '已删除')
  assert.equal(statsDeleteButton(deleted).hasAttribute('hidden'), true, 'a deleted step hides its delete button')
  assert.equal(statsCheckButton(deleted).hasAttribute('hidden'), true, 'a deleted step cannot be selected')
  assert.equal(statsDeleteButton(deleted).disabled, true)
  assert.equal(statsCheckButton(deleted).disabled, true)

  for (const key of ['step:1:4', 'event', 'compaction', 'detail', 'turn:1']) {
    const row = rows.get(key)
    assert.equal(row.querySelectorAll('.dshdt-stats-host').length, 0, key + ' is not a deletable step row')
    assert.equal(row.getAttribute('data-dshdt-stats-state'), null, key + ' gets no stats state')
    assert.equal(row.getAttribute('data-dshdt-stats-key'), null, key + ' gets no stats key')
  }
})

test('统计页：点击单步删除沿用确认弹窗，目标带 turn+step，落地后该行立即标为已删除', async () => {
  const { env, render, controller } = mountOverlay({
    payload: STATS_PAYLOAD,
    deleteResponses: [
      {
        status: 200,
        body: { ok: true, replacementSeq: 40, hidden: [{ seq: 6, mode: 'step' }, { seq: 7, mode: 'step' }], lastSeq: 40 },
      },
    ],
  })
  const { rows } = addStatsTable(env, [
    { turn: 1, steps: [{ step: 1 }, { step: 2 }, { step: 3 }] },
    { turn: 2, steps: [{ step: 1 }] },
  ])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)

  const row = rows.get('step:1:1')
  click(statsDeleteButton(row))
  assert.deepEqual(
    controller.getSnapshot().dialog,
    { mode: 'step', turn: 1, step: 1, label: 'step' },
    'the existing confirmation dialog describes the step scope',
  )
  assert.equal(deleteCalls(env).length, 0, 'nothing is deleted before the dialog is confirmed')

  await controller.confirm()
  const deletes = deleteCalls(env)
  assert.equal(deletes.length, 1)
  const body = JSON.parse(deletes[0].init.body)
  assert.equal(body.sessionId, SESSION_ID)
  assert.equal(body.mode, 'step')
  assert.equal(body.turn, 1)
  assert.equal(body.step, 1)
  assert.equal(controller.getSnapshot().dialog, null)

  render(snapshot)
  env.flushFrames()
  assert.equal(row.getAttribute('data-dshdt-stats-state'), 'deleted', 'the row flips to deleted immediately')
  assert.equal(row.querySelectorAll('.dshdt-stats-badge')[0].textContent, '已删除')
  assert.equal(statsDeleteButton(row).hasAttribute('hidden'), true)
  // The neighbouring steps stay deletable; this was a selective step delete.
  assert.equal(rows.get('step:1:2').getAttribute('data-dshdt-stats-state'), 'deletable')
  assert.equal(rows.get('step:1:3').getAttribute('data-dshdt-stats-state'), 'deleted')
  assert.equal(rows.get('step:2:1').getAttribute('data-dshdt-stats-state'), 'deletable')
})

test('统计页：勾选没有独立模式，勾第一行就出现多选浮条，全部取消后自动退出', async () => {
  const { env, render, controller } = mountOverlay({ payload: STATS_PAYLOAD })
  const { rows } = addStatsTable(env, [
    { turn: 1, steps: [{ step: 1 }, { step: 2 }, { step: 3 }] },
    { turn: 2, steps: [{ step: 1 }] },
  ])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)
  assert.equal(controller.getSnapshot().selecting, false, 'no selection mode exists up front')

  const first = rows.get('step:1:1')
  const second = rows.get('step:1:2')
  const otherTurn = rows.get('step:2:1')

  click(statsCheckButton(first))
  assert.equal(controller.getSnapshot().selecting, true, 'checking a step opens the batch bar')
  assert.deepEqual([...controller.getSnapshot().selected.keys()], ['step:t1:s1'])
  let tree = render(snapshot)
  env.flushFrames()
  assert.ok(selectionBarTree(tree) !== null, 'the SelectionBar is rendered once something is selected')
  assert.equal(selectionBarTree(tree).props.children[0].props.children, '已选 1项')
  assert.equal(first.querySelectorAll('.dshdt-stats-host')[0].getAttribute('data-dshdt-stats-select'), '1', 'the tick stays visible')
  assert.equal(statsCheckButton(first).getAttribute('aria-label'), '已选中，再点一次取消')
  assert.equal(statsCheckButton(first).getAttribute('aria-pressed'), 'true')
  assert.equal(first.querySelectorAll('.dshdt-stats-host')[0].classList.contains('dshdt-stats-checked'), true)
  assert.equal(statsCheckButton(second).getAttribute('aria-pressed'), 'false')

  click(statsCheckButton(second))
  assert.deepEqual([...controller.getSnapshot().selected.keys()], ['step:t1:s1', 'step:t1:s2'], 'each step has its own selection key')
  assert.equal(controller.getSnapshot().selecting, true)

  // Unchecking every step leaves the selection mode, so the floating bar goes
  // away; the per-row checkboxes remain, ready for the next choice.
  click(statsCheckButton(first))
  click(statsCheckButton(second))
  assert.equal(controller.getSnapshot().selected.size, 0)
  assert.equal(controller.getSnapshot().selecting, false, 'no marks means no mode')
  tree = render(snapshot)
  env.flushFrames()
  assert.equal(selectionBarTree(tree), null, 'the selection bar disappears when the last mark is cleared')
  assert.equal(first.querySelectorAll('.dshdt-stats-host')[0].getAttribute('data-dshdt-stats-select'), '1', 'row checkboxes stay')
  assert.equal(statsCheckButton(first).getAttribute('aria-pressed'), 'false')

  // Other turns are untouched and carry their own keys.
  click(statsCheckButton(otherTurn))
  assert.deepEqual([...controller.getSnapshot().selected.keys()], ['step:t2:s1'])
})

test('统计页：多选一次请求发出不同的 turn+step 目标并全部标为已删除', async () => {
  const { env, render, controller } = mountOverlay({
    payload: STATS_PAYLOAD,
    deleteResponses: [
      {
        status: 200,
        body: {
          ok: true,
          replacementSeq: 41,
          replacements: [41],
          hidden: [
            { seq: 6, mode: 'batch' },
            { seq: 7, mode: 'batch' },
            { seq: 8, mode: 'batch' },
          ],
          lastSeq: 41,
        },
      },
    ],
  })
  const { rows } = addStatsTable(env, [
    { turn: 1, steps: [{ step: 1 }, { step: 2 }, { step: 3 }] },
    { turn: 2, steps: [{ step: 1 }] },
  ])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)

  const first = rows.get('step:1:1')
  const second = rows.get('step:1:2')
  click(statsCheckButton(first))
  click(statsCheckButton(second))
  let tree = render(snapshot)
  env.flushFrames()
  assert.equal(selectionBarTree(tree).props.children[0].props.children, '已选 2项')

  controller.requestBatch()
  assert.deepEqual(controller.getSnapshot().dialog, { mode: 'batch', count: 2 })
  await controller.confirm()

  const deletes = deleteCalls(env)
  assert.equal(deletes.length, 1, 'one request carries the whole batch')
  assert.deepEqual(JSON.parse(deletes[0].init.body).targets, [
    { mode: 'step', turn: 1, step: 1 },
    { mode: 'step', turn: 1, step: 2 },
  ], 'both step numbers survive serialization, in selection order')
  assert.equal(controller.getSnapshot().selecting, false)
  assert.equal(controller.getSnapshot().selected.size, 0)
  assert.equal(controller.getSnapshot().stepStates.get('1:1').state, 'deleted')
  assert.equal(controller.getSnapshot().stepStates.get('1:2').state, 'deleted')
  assert.equal(controller.getSnapshot().stepStates.get('1:3').state, 'deleted', 'an already deleted step is unchanged')
  assert.equal(controller.getSnapshot().stepStates.get('2:1').state, 'deletable', 'unselected steps stay deletable')

  tree = render(snapshot)
  env.flushFrames()
  assert.equal(selectionBarTree(tree), null, 'a landed batch leaves the selection mode')
  assert.equal(first.getAttribute('data-dshdt-stats-state'), 'deleted')
  assert.equal(second.getAttribute('data-dshdt-stats-state'), 'deleted')
  assert.equal(rows.get('step:2:1').getAttribute('data-dshdt-stats-state'), 'deletable')
})

test('统计页：一次强制确认的删除先报告夹带内容，再带 force 重试', async () => {
  const { env, render, controller } = mountOverlay({
    payload: { ...STATS_PAYLOAD, surface: [] },
    deleteResponses: [
      { status: 409, body: { ok: false, code: 'range-not-clean', details: { foreign: 2 } } },
      { status: 200, body: { ok: true, replacementSeq: 43, hidden: [{ seq: 6, mode: 'step' }, { seq: 7, mode: 'step' }], lastSeq: 43 } },
    ],
  })
  const { rows } = addStatsTable(env, [{ turn: 1, steps: [{ step: 1 }] }])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)

  click(statsDeleteButton(rows.get('step:1:1')))
  await controller.confirm()
  assert.equal(controller.getSnapshot().failure, 'range-not-clean')
  assert.equal(controller.getSnapshot().foreignCount, 2)
  assert.notEqual(controller.getSnapshot().dialog, null, 'the dialog stays open for the forced retry')

  await controller.confirm({ force: true })
  assert.equal(controller.getSnapshot().dialog, null)
  assert.equal(controller.getSnapshot().failure, null)
  const deletes = deleteCalls(env)
  assert.equal(deletes.length, 2)
  assert.equal(JSON.parse(deletes[0].init.body).force, undefined, 'the first attempt never forces')
  assert.equal(JSON.parse(deletes[1].init.body).force, true, 'the retry forces')
  render(snapshot)
  env.flushFrames()
  assert.equal(rows.get('step:1:1').getAttribute('data-dshdt-stats-state'), 'deleted')
})

test('多选状态跨标签页保留：切离统计页后浮条仍在，可由取消/标题栏退出', async () => {
  const { env, render, controller } = mountOverlay({ payload: STATS_PAYLOAD })
  const { table, rows } = addStatsTable(env, [{ turn: 1, steps: [{ step: 1 }, { step: 2 }] }])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)

  click(statsCheckButton(rows.get('step:1:1')))
  click(statsCheckButton(rows.get('step:1:2')))
  assert.equal(controller.getSnapshot().selecting, true)
  assert.equal(controller.getSnapshot().selected.size, 2)
  // The host's store publishes synchronously; this stub re-renders the overlay
  // explicitly so the scheduler holds the same view the live client would.
  render(snapshot)
  env.flushFrames()

  // The host removes the stats table when the user switches back to chat.
  table.remove()
  env.deliver([{ type: 'childList', target: env.document.body, addedNodes: [], removedNodes: [table] }])
  env.flushFrames()
  assert.equal(controller.getSnapshot().selecting, true, 'multi-select is session-global again')
  assert.equal(controller.getSnapshot().selected.size, 2, 'the stats marks survive a tab switch')
  let tree = render(snapshot)
  env.flushFrames()
  assert.equal(selectionBarTree(tree).props.children[0].props.children, '已选 2项', 'the floating bar stays with the selection')

  controller.setSelecting(false)
  assert.equal(controller.getSnapshot().selecting, false)
  assert.equal(controller.getSnapshot().selected.size, 0)
  tree = render(snapshot)
  env.flushFrames()
  assert.equal(selectionBarTree(tree), null, 'cancelling clears the bar')
})

test('统计页：类名被哈希掉时仍能按本地化步骤标签识别，且空闲 pass 不写 DOM', async () => {
  const { env, render } = mountOverlay({ payload: STATS_PAYLOAD })
  const { rows } = addStatsTable(env, [
    {
      turn: 1,
      steps: [
        { step: 1, label: '第 1 步' },
        { step: 2, label: 'Step 2', className: 'x9f3a' },
      ],
    },
  ])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)
  assert.equal(rows.get('step:1:2').getAttribute('data-dshdt-stats-state'), 'deletable', 'fallback label detection still finds the row')
  assert.equal(rows.get('step:1:2').querySelectorAll('.dshdt-stats-delete').length, 1)

  env.writeCounter().reset()
  env.deliver([])
  env.flushFrames()
  assert.equal(env.writeCounter().attributes, 0, 'an idle forced pass over the statistics table writes nothing')
})

test('统计页：React 重绘移除了注入的宿主后，下一次 pass 会把它补回同一个首列', async () => {
  const { env, render } = mountOverlay({ payload: STATS_PAYLOAD })
  const { rows } = addStatsTable(env, [{ turn: 1, steps: [{ step: 1 }] }])
  const snapshot = env.snapshotFor([])
  await settleStats(env, render, snapshot)
  const row = rows.get('step:1:1')
  const host = row.querySelector('.dshdt-stats-host')
  const cell = row.querySelectorAll('td')[0]
  host.remove()
  // A hand-driven pass (the same entry the safety tick uses) restores the host.
  env.deliver([])
  env.flushFrames()
  const restored = row.querySelectorAll('.dshdt-stats-host')
  assert.equal(restored.length, 1)
  assert.equal(restored[0].parentElement, cell)
})

// --- settings card and preferences stay available -----------------------------

test('插件设置卡仍挂在包页面上，只保留「删除时询问」选项', () => {
  const env = mount()
  const entry = rowConfigEntry(env)
  assert.ok(entry, 'the settings page must register a plugins.bundle.config entry')
  assert.equal(entry.spec.key, 'dsh-delete-turn')
  const dict = env.locales.get('dsh-delete-turn')
  const t = (key) => (dict && dict.zh[key]) || key
  assert.equal(entry.Component({ view: 'summary', t }), '删除前询问')

  const tree = entry.Component({ view: 'page', t })
  assert.equal(tree.props.children.length, 2, 'checkbox + hint only; the obsolete action-anchor textarea is gone')
  const checkbox = tree.props.children[0]
  assert.equal(typeof checkbox.type, 'function')
  assert.equal(checkbox.props.label, '删除时询问')
  checkbox.props.onChange(false)
  assert.equal(env.module.getPrefs().ask, false)
  assert.equal(entry.Component({ view: 'summary', t }), '直接删除')
  checkbox.props.onChange(true)
  assert.equal(env.module.getPrefs().ask, true)
})

test('导出设置卡与偏好读取函数供组合包复用，且源码不包含 Web 专有的绝对来源', () => {
  const env = createEnv()
  assert.equal(typeof env.module.ConfigCard, 'function')
  assert.equal(env.module.ConfigCard.name, 'AskBeforeDeleteOption')
  assert.equal(typeof env.module.getPrefs, 'function')
  assert.equal(SOURCE.includes('window.open('), false, 'the client half opens no windows')
  assert.equal(SOURCE.includes('http://127.0.0.1'), false, 'routes stay relative')
})
