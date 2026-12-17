// opencode-edge-boost / 分层候选生成（R1）
//
// 「当前 pin / 历史有效 IP → 系统解析与外部候选（并行、各自限时）→ Cloudflare
// 15 个段并行轮换采样」在同一个总预算内完成，避免旧实现串行等待 DNS 后无限扫描。
// 候选只包含 Cloudflare IPv4；非 Cloudflare 的系统解析结果（代理 fake-IP、hosts
// 指向别处等）会记录下来作为绕过诊断线索，但绝不会被拿去固定。
import dns from 'node:dns'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CF_V4, classifyIp, isCloudflareIp, ipToInt, intToIp } from './probe.js'
import { resolveNativeAll } from './resolver.js'

export const CANDIDATE_SOURCES = Object.freeze({
  PIN: 'pin',
  HISTORY: 'history',
  SYSTEM_NATIVE: 'system-native',
  SYSTEM_RESOLVE4: 'system-resolve4',
  OTHER_PLUGIN: 'other-plugin',
  SEGMENT: 'cf-segment',
})

function fnv1a(key) {
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  return hash >>> 0
}

export function cidrRange(cidr) {
  const [base, bits] = String(cidr).split('/')
  const start = ipToInt(base)
  if (start == null) return null
  const size = 2 ** (32 - Number(bits))
  return { start, end: start + size - 1, size }
}

function rangeIndex(ip) {
  const value = ipToInt(ip)
  if (value == null) return -1
  return CF_V4.findIndex((cidr) => {
    const zone = cidrRange(cidr)
    return zone && value >= zone.start && value <= zone.end
  })
}

/**
 * 单个 Cloudflare 段内的轮换采样：seed 决定本轮起点，perRange 决定取几个。
 * 跳过 .0/.255；返回最多 perRange 个互不重复的地址。
 */
export function sampleSegmentRange(cidr, { perRange = 2, seed = '' } = {}) {
  const zone = cidrRange(cidr)
  if (!zone || zone.size < 4) return []
  const count = Math.max(1, Math.min(4, Math.floor(Number(perRange) || 1)))
  const usables = zone.size - 2
  const stride = Math.max(1, Math.floor(usables / count))
  const startOffset = fnv1a(`${cidr}:${seed}`) % Math.max(1, Math.min(stride, usables))
  const out = []
  const seen = new Set()
  for (let k = 0; k < count; k++) {
    let offset = 1 + startOffset + k * stride
    for (let bump = 0; bump < 3 && offset < zone.size - 1; bump++, offset++) {
      const ip = intToIp(zone.start + offset)
      if (ip.endsWith('.0') || ip.endsWith('.255')) continue
      if (!seen.has(ip) && isCloudflareIp(ip)) {
        seen.add(ip)
        out.push(ip)
      }
      break
    }
  }
  return out
}

/** 同步合并 15 段：先每段第 1 个，再每段第 2 个……保证低预算时也覆盖所有段。 */
export function mergeSegmentsRoundRobin(groups, limit = 32) {
  const budget = Math.max(1, Math.floor(Number(limit) || 0))
  const out = []
  const seen = new Set()
  const maxLen = Math.max(0, ...groups.map((group) => (Array.isArray(group) ? group.length : 0)))
  for (let round = 0; round < maxLen; round++) {
    for (const group of groups) {
      const ip = Array.isArray(group) ? group[round] : ''
      if (!ip || seen.has(ip)) continue
      seen.add(ip)
      out.push(ip)
      if (out.length >= budget) return out
    }
  }
  return out
}

/** 同步封装：便于单测/兼容旧调用；内部仍是 15 段各自独立采样后轮转合并。 */
export function sampleCloudflareSegments({ perRange = 2, limit = 32, seed = '' } = {}) {
  const budget = Math.max(1, Math.floor(Number(limit) || 0))
  const count = Math.min(4, Math.max(2, Math.ceil(budget / CF_V4.length), Math.floor(Number(perRange) || 2)))
  const groups = CF_V4.map((cidr) => sampleSegmentRange(cidr, { perRange: count, seed }))
  return mergeSegmentsRoundRobin(groups, budget)
}

const HISTORY_NUMERIC = ['p50', 'p90', 'ewma', 'samples', 'ok', 'fail', 'tcpMs', 'tlsMs', 'traceMs']

function asTime(value, fallback = 0) {
  if (value == null || value === '') return fallback
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function normalizeHistory(raw, settings, now = Date.now()) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const maxAge = Number(settings?.historyMaxAgeMs) || 7 * 24 * 60 * 60 * 1000
  const entries = []
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue
    const ip = String(value.ip || key || '').trim()
    if (!isCloudflareIp(ip)) continue
    const lastSeen = asTime(value.lastSeen, 0) || asTime(value.lastOk, 0) || 0
    const lastOk = asTime(value.lastOk, 0) || 0
    if (lastSeen && now - lastSeen > maxAge) continue
    const entry = {
      ip,
      colo: String(value.colo || '').toUpperCase().slice(0, 8),
      source: String(value.source || 'history').slice(0, 32),
      ok: Math.max(0, Math.floor(Number(value.ok) || 0)),
      fail: Math.max(0, Math.floor(Number(value.fail) || 0)),
      samples: Math.max(0, Math.floor(Number(value.samples) || 0)),
      lastSeen: lastSeen || now,
      lastOk: lastOk || 0,
      lastFail: asTime(value.lastFail, 0) || 0,
    }
    for (const key2 of HISTORY_NUMERIC) {
      if (value[key2] != null && Number.isFinite(Number(value[key2]))) entry[key2] = Number(value[key2])
    }
    if (value.lastError) entry.lastError = String(value.lastError).slice(0, 80)
    entries.push(entry)
  }
  const maxEntries = Math.max(16, Number(settings?.maxHistoryEntries) || 64)
  entries.sort((a, b) => b.lastSeen - a.lastSeen)
  for (const entry of entries.slice(0, maxEntries)) out[entry.ip] = entry
  return out
}

/**
 * 从 v1 的 state.results / state.pin 迁移历史，或在已有 history 时做归一化。
 * assumeFresh 用于基准回放：把快照里的旧时间视作刚刚测过，保证前后对比公平。
 */
export function historyFromState(state, settings, { now = Date.now(), assumeFresh = false } = {}) {
  if (!state || typeof state !== 'object') return {}
  if (state.history && typeof state.history === 'object' && Object.keys(state.history).length) {
    return normalizeHistory(state.history, settings, now)
  }
  const raw = {}
  const stamp = assumeFresh ? now : (asTime(state.lastRun, now) || now)
  const add = (ip, fields = {}) => {
    if (!isCloudflareIp(ip)) return
    const existing = raw[ip] || {
      ip, colo: fields.colo || '', source: 'legacy-results',
      ok: 0, fail: 0, samples: 0, lastSeen: stamp, lastOk: 0,
    }
    existing.ok += 1
    existing.samples += 1
    existing.lastSeen = Math.max(existing.lastSeen, stamp)
    existing.lastOk = Math.max(existing.lastOk, stamp)
    if (fields.colo) existing.colo = fields.colo
    if (fields.p50 != null) {
      existing.p50 = fields.p50
      existing.ewma = fields.ewma ?? fields.p50
    }
    if (fields.p90 != null) existing.p90 = fields.p90
    raw[ip] = existing
  }
  for (const item of Array.isArray(state.results) ? state.results : []) {
    if (!item || !item.ip) continue
    const ms = item.p50 ?? item.firstByte ?? item.firstByteMs ?? null
    add(item.ip, {
      colo: item.colo || '',
      p50: Number.isFinite(Number(ms)) ? Number(ms) : null,
      p90: Number.isFinite(Number(item.p90)) ? Number(item.p90) : (Number.isFinite(Number(ms)) ? Number(ms) : null),
    })
  }
  if (state.pin?.ip) {
    const pinMs = state.pin.p50 ?? state.pin.firstByteMs ?? null
    add(state.pin.ip, {
      colo: state.pin.colo || '',
      p50: Number.isFinite(Number(pinMs)) ? Number(pinMs) : null,
      p90: Number.isFinite(Number(state.pin.p90)) ? Number(state.pin.p90) : (Number.isFinite(Number(pinMs)) ? Number(pinMs) : null),
    })
  }
  return normalizeHistory(raw, settings, now)
}

/** 历史候选：只用成功过的、未过期的地址；新鲜且实测更低的优先。 */
export function historyCandidates(history, settings, { now = Date.now(), limit } = {}) {
  const max = Math.max(0, Math.min(Number(limit ?? settings?.historyLimit) || 0, 24))
  if (!max) return []
  const freshMs = Number(settings?.historyFreshMs) || 60 * 60 * 1000
  const maxAgeMs = Number(settings?.historyMaxAgeMs) || 7 * 24 * 60 * 60 * 1000
  const rows = Object.values(history || {})
    .filter((entry) => entry && entry.ip && entry.ok > 0 && isCloudflareIp(entry.ip))
    .map((entry) => {
      const lastOk = asTime(entry.lastOk, asTime(entry.lastSeen, now)) || now
      const lastSeen = asTime(entry.lastSeen, lastOk) || lastOk
      const lastFail = asTime(entry.lastFail, 0)
      return {
        entry,
        ageMs: Math.max(0, now - lastOk),
        fresh: now - lastOk <= freshMs,
        lastSeen,
        recentlyFailed: lastFail > lastOk,
      }
    })
    .filter((row) => now - row.lastSeen <= maxAgeMs)
    .sort((a, b) => {
      if (a.fresh !== b.fresh) return a.fresh ? -1 : 1
      if (a.recentlyFailed !== b.recentlyFailed) return a.recentlyFailed ? 1 : -1
      const av = Number.isFinite(Number(a.entry.ewma)) ? Number(a.entry.ewma) : (Number.isFinite(Number(a.entry.p50)) ? Number(a.entry.p50) : Number.POSITIVE_INFINITY)
      const bv = Number.isFinite(Number(b.entry.ewma)) ? Number(b.entry.ewma) : (Number.isFinite(Number(b.entry.p50)) ? Number(b.entry.p50) : Number.POSITIVE_INFINITY)
      if (av !== bv) return av - bv
      return a.ageMs - b.ageMs
    })
  return rows.slice(0, max).map(({ entry, ageMs, fresh, recentlyFailed }) => ({
    ip: entry.ip,
    source: CANDIDATE_SOURCES.HISTORY,
    history: { ageMs, fresh, recentlyFailed, colo: entry.colo || '', ewma: entry.ewma ?? null, p50: entry.p50 ?? null, ok: entry.ok, fail: entry.fail },
  }))
}

function readOtherPluginCandidates(host) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dsh', 'dsh-best-ip', 'state.json'), 'utf8'))
    const out = []
    for (const entry of Object.values(raw.hosts || {})) {
      if (!entry || entry.hostname !== host) continue
      for (const candidate of entry.candidates || []) {
        if (candidate && isCloudflareIp(candidate.ip)) out.push(candidate.ip)
      }
    }
    return out
  } catch { return [] }
}

function withTimeout(promise, ms, fallback) {
  let timer = null
  const guarded = Promise.resolve(promise).catch(() => fallback)
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(value)
    }
    timer = setTimeout(() => finish(fallback), Math.max(0, ms))
    guarded.then((value) => finish(value))
  })
}

function resolveDns4(host) {
  return new Promise((resolve) => {
    try {
      dns.resolve4(host, (err, ips) => resolve(err || !Array.isArray(ips) ? [] : ips))
    } catch { resolve([]) }
  })
}

/**
 * 并行生成候选。依赖均可注入，便于单测与基准回放。
 * 返回的 candidates 顺序：pin → history → system → other → segments（段覆盖不足时
 * 会保留 history/system 的位置，不会像旧实现那样先塞满再截断）。
 */
export async function generateCandidates({
  host = 'opencode.ai',
  settings,
  pinnedIp = '',
  history = {},
  otherCandidates,
  resolveNative = resolveNativeAll,
  resolveDns = resolveDns4,
  readOther = readOtherPluginCandidates,
  now = Date.now(),
  seed,
} = {}) {
  const startedAt = now
  const t0 = Number(process.hrtime.bigint()) / 1e6
  const elapsed = () => Math.round(Number(process.hrtime.bigint()) / 1e6 - t0)
  const maxCandidates = Math.max(8, Number(settings?.maxCandidates) || 32)
  const budgetMs = Math.max(100, Number(settings?.candidateBudgetMs) || 1800)
  const dnsTimeoutMs = Math.min(budgetMs, Math.max(100, Number(settings?.dnsTimeoutMs) || 1200))
  const runSeed = seed != null ? String(seed) : `${now.toString(36)}:${Math.random().toString(36).slice(2, 8)}`

  const candidates = []
  const skipped = []
  const seen = new Set()
  const add = (ip, source, extra = {}) => {
    const value = String(ip || '').trim()
    if (!value || seen.has(value)) return false
    if (!isCloudflareIp(value)) {
      skipped.push({ ip: value, source, reason: classifyIp(value) })
      return false
    }
    if (candidates.length >= maxCandidates) {
      skipped.push({ ip: value, source, reason: 'candidate-limit' })
      return false
    }
    seen.add(value)
    candidates.push({ ip: value, source, ...extra })
    return true
  }

  // 1) 当前 pin 永远第一个（最新状态优先于历史）。
  if (pinnedIp) add(pinnedIp, CANDIDATE_SOURCES.PIN)

  // 2) 历史有效 IP（同步，零网络等待）。
  let historyAdded = 0
  for (const row of historyCandidates(history, settings, { now })) {
    if (add(row.ip, row.source, { history: row.history })) historyAdded++
  }

  // 3) 并行启动系统解析与外部插件；各自有独立超时，随后按剩余总预算等待。
  const systemPromise = Promise.all([
    withTimeout(Promise.resolve().then(() => resolveNative(host)), dnsTimeoutMs, { __timeout: true, rows: [] }),
    withTimeout(Promise.resolve().then(() => resolveDns(host)), dnsTimeoutMs, { __timeout: true, rows: [] }),
  ]).then(([native, dns4]) => ({
    native: Array.isArray(native) ? native : (Array.isArray(native?.rows) ? native.rows : []),
    resolve4: Array.isArray(dns4) ? dns4 : (Array.isArray(dns4?.rows) ? dns4.rows : []),
    timedOut: { native: !!(native && native.__timeout), resolve4: !!(dns4 && dns4.__timeout) },
  }))
  const otherPromise = withTimeout(Promise.resolve().then(() => {
    if (Array.isArray(otherCandidates)) return otherCandidates
    return readOther(host)
  }), dnsTimeoutMs, { __timeout: true, rows: [] }).then((rows) => ({
    rows: Array.isArray(rows) ? rows : (Array.isArray(rows?.rows) ? rows.rows : []),
    timedOut: !!(rows && rows.__timeout),
  }))

  // 4) Cloudflare 15 个段并行采样（每段独立哈希）；合并时轮转，保证段覆盖。
  const segmentBudget = Math.max(0, maxCandidates - candidates.length)
  const segmentPerRange = Math.min(4, Math.max(2, Number(settings?.segmentPerRange) || 2, Math.ceil(segmentBudget / CF_V4.length) || 1))
  const segmentGroups = segmentBudget > 0
    ? await Promise.all(CF_V4.map((cidr) => Promise.resolve().then(() => sampleSegmentRange(cidr, { perRange: segmentPerRange, seed: runSeed }))))
    : []
  const segmentPool = segmentBudget > 0 ? mergeSegmentsRoundRobin(segmentGroups, segmentBudget) : []

  // 5) 在候选总预算内等待系统/外部来源；超时就放弃补充，不阻塞优选。
  const remainingBudget = Math.max(0, budgetMs - elapsed())
  let supplementary = null
  if (remainingBudget > 0) {
    supplementary = await withTimeout(Promise.all([systemPromise, otherPromise]), remainingBudget, null)
  }
  let system = { native: [], resolve4: [], timedOut: { native: true, resolve4: true } }
  let other = { rows: [], timedOut: true }
  if (Array.isArray(supplementary)) {
    system = supplementary[0]
    other = supplementary[1]
  }

  const systemLimit = Math.max(0, Math.min(8, Number(settings?.systemLimit ?? 4) || 0))
  let systemAdded = 0
  const systemNonCf = []
  for (const [label, list] of [['native', system.native], ['resolve4', system.resolve4]]) {
    for (const raw of Array.isArray(list) ? list : []) {
      const ip = String(raw || '').trim()
      if (!ip) continue
      if (!isCloudflareIp(ip)) {
        systemNonCf.push({ ip, source: `system-${label}`, kind: classifyIp(ip) })
        continue
      }
      if (systemAdded >= systemLimit) continue
      if (add(ip, label === 'native' ? CANDIDATE_SOURCES.SYSTEM_NATIVE : CANDIDATE_SOURCES.SYSTEM_RESOLVE4)) systemAdded++
    }
  }
  const otherLimit = Math.max(0, Math.min(4, Number(settings?.otherPluginLimit ?? 2) || 0))
  let otherAdded = 0
  for (const raw of other.rows) {
    if (otherAdded >= otherLimit) break
    const ip = String(raw || '').trim()
    if (isCloudflareIp(ip) && add(ip, CANDIDATE_SOURCES.OTHER_PLUGIN)) otherAdded++
  }

  // 6) 段候选补足剩余位置。
  let segmentAdded = 0
  const coveredRanges = new Set()
  for (const ip of segmentPool) {
    if (candidates.length >= maxCandidates) break
    if (add(ip, CANDIDATE_SOURCES.SEGMENT)) {
      segmentAdded++
      const index = rangeIndex(ip)
      if (index >= 0) coveredRanges.add(index)
    }
  }

  return {
    candidates,
    skipped,
    history: normalizeHistory(history, settings, now),
    info: {
      host,
      generatedAt: new Date(startedAt).toISOString(),
      seed: runSeed,
      generationMs: elapsed(),
      candidateBudgetMs: budgetMs,
      budgetExceeded: !supplementary,
      maxCandidates,
      counts: {
        total: candidates.length,
        pin: candidates.filter((c) => c.source === CANDIDATE_SOURCES.PIN).length,
        history: historyAdded,
        system: systemAdded,
        other: otherAdded,
        segments: segmentAdded,
        segmentRangesCovered: coveredRanges.size,
      },
      system: {
        native: system.native.filter(isCloudflareIp),
        resolve4: system.resolve4.filter(isCloudflareIp),
        nonCf: systemNonCf,
        timedOut: system.timedOut,
        rawNativeCount: system.native.length,
        rawResolve4Count: system.resolve4.length,
      },
      other: { added: otherAdded, timedOut: other.timedOut },
      segmentSampling: { requested: segmentBudget, perRange: segmentPerRange, sampledRanges: segmentGroups.filter((group) => group.length > 0).length },
      skipped: skipped.slice(0, 32),
    },
  }
}

/**
 * 记录探测观察，更新历史。ok=true 的地址进入历史候选；失败只累加计数。
 * 历史只保留 Cloudflare IPv4，避免把 fake-IP/内网地址带进来。
 */
export function recordHistory(history, observations, settings, { now = Date.now() } = {}) {
  const next = normalizeHistory(history, settings, now)
  const list = Array.isArray(observations) ? observations : []
  const alpha = Math.min(0.9, Math.max(0.1, Number(settings?.ewmaAlpha) || 0.4))
  for (const obs of list) {
    if (!obs || !isCloudflareIp(obs.ip)) continue
    const ip = String(obs.ip)
    const entry = next[ip] || {
      ip, colo: '', source: 'probe', ok: 0, fail: 0, samples: 0,
      lastSeen: now, lastOk: 0, lastFail: 0,
    }
    entry.lastSeen = now
    if (obs.ok) {
      entry.ok = (entry.ok || 0) + 1
      entry.lastOk = now
      entry.colo = String(obs.colo || entry.colo || '').toUpperCase().slice(0, 8)
      entry.source = String(obs.source || entry.source || 'probe').slice(0, 32)
      if (Number.isFinite(Number(obs.p50))) entry.p50 = Math.round(Number(obs.p50))
      if (Number.isFinite(Number(obs.p90))) entry.p90 = Math.round(Number(obs.p90))
      if (Number.isFinite(Number(obs.tcpMs))) entry.tcpMs = Math.round(Number(obs.tcpMs))
      if (Number.isFinite(Number(obs.tlsMs))) entry.tlsMs = Math.round(Number(obs.tlsMs))
      if (Number.isFinite(Number(obs.traceMs))) entry.traceMs = Math.round(Number(obs.traceMs))
      entry.samples = (entry.samples || 0) + Math.max(1, Math.floor(Number(obs.samples) || 1))
      const ewma = Number.isFinite(Number(obs.ewma))
        ? Number(obs.ewma)
        : (Number.isFinite(Number(obs.p50)) ? Number(obs.p50) : null)
      if (ewma != null) entry.ewma = entry.ewma != null ? Math.round(entry.ewma * (1 - alpha) + ewma * alpha) : Math.round(ewma)
      delete entry.lastError
    } else {
      entry.fail = (entry.fail || 0) + 1
      entry.lastFail = now
      if (obs.error) entry.lastError = String(obs.error).slice(0, 80)
    }
    next[ip] = entry
  }
  return normalizeHistory(next, settings, now)
}

export const __internals = { withTimeout, rangeIndex }
