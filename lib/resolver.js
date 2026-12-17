// opencode-edge-boost / 把选定的边缘 IP 交给 DSH 进程，而不是交给整个系统。
//
// 做法沿用 yueguangwangzuo/opencode-go-boost：在进程内劫持 dns.lookup /
// dns.promises.lookup，只对受管主机名生效，卸载时还原。不写系统 hosts，
// 不需要管理员权限；插件停用或移除后立刻恢复系统解析。
import dns from 'node:dns'

const RUNTIME = Symbol.for('dsh.opencode-edge-boost.dns')
const NATIVE = (globalThis[RUNTIME] ??= {
  lookup: dns.lookup,
  promise: dns.promises.lookup,
})

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/
const pins = new Map()
let restore = null
const stats = {
  installed: false,
  installedAt: 0,
  lookups: 0,
  pinnedLookups: 0,
  hits: 0,
  familySkipped: 0,
  lastHit: null,
}

function clearStats() {
  stats.installed = false
  stats.installedAt = 0
  stats.lookups = 0
  stats.pinnedLookups = 0
  stats.hits = 0
  stats.familySkipped = 0
  stats.lastHit = null
}

export function pin(host, ip, colo = '') {
  const key = String(host || '').toLowerCase()
  if (!key || !IPV4.test(String(ip || ''))) return false
  pins.set(key, { ip: String(ip), colo: String(colo || '') })
  return true
}

export function unpin(host) {
  pins.delete(String(host || '').toLowerCase())
}

export function pinnedOf(host) {
  const hit = pins.get(String(host || '').toLowerCase())
  return hit ? hit.ip : ''
}

export function pinCount() {
  return pins.size
}

/** 诊断用：当前安装状态与 hook 命中计数（只读副本）。 */
export function statsSnapshot() {
  return {
    installed: stats.installed,
    installedAt: stats.installedAt,
    lookups: stats.lookups,
    pinnedLookups: stats.pinnedLookups,
    hits: stats.hits,
    familySkipped: stats.familySkipped,
    misses: Math.max(0, stats.pinnedLookups - stats.hits),
    lastHit: stats.lastHit ? { ...stats.lastHit } : null,
    pinCount: pins.size,
  }
}

export function resetStats() {
  clearStats()
}

function noteLookup(hostname, options, family) {
  stats.lookups++
  const ip = pinnedOf(hostname)
  if (!ip) return
  stats.pinnedLookups++
  if (family && family !== 4) {
    stats.familySkipped++
    return
  }
  stats.hits++
  stats.lastHit = { hostname: String(hostname).toLowerCase(), ip, at: Date.now(), all: !!(options && options.all), family }
}

/** 装钩子；重复调用安全，返回的 dispose 会还原原生实现。 */
export function install() {
  if (restore) return restore
  clearStats()
  stats.installed = true
  stats.installedAt = Date.now()
  const patchedLookup = function lookup(hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {} }
    const ip = pinnedOf(hostname)
    if (!ip || IPV4.test(String(hostname))) {
      stats.lookups++
      return NATIVE.lookup.call(dns, hostname, options, callback)
    }
    const family = typeof options === 'number' ? options : Number(options && options.family) || 0
    noteLookup(hostname, options, family)
    if (family && family !== 4) return NATIVE.lookup.call(dns, hostname, options, callback)
    const all = !!(options && options.all)
    process.nextTick(() => {
      try {
        if (all) callback(null, [{ address: ip, family: 4 }])
        else callback(null, ip, 4)
      } catch { /* 调用方已经走了 */ }
    })
    return {}
  }
  const patchedPromise = async function lookup(hostname, options) {
    const ip = pinnedOf(hostname)
    if (!ip || IPV4.test(String(hostname))) {
      stats.lookups++
      return NATIVE.promise.call(dns.promises, hostname, options)
    }
    const family = typeof options === 'number' ? options : Number(options && options.family) || 0
    noteLookup(hostname, options, family)
    if (family && family !== 4) return NATIVE.promise.call(dns.promises, hostname, options)
    if (options && options.all) return [{ address: ip, family: 4 }]
    return { address: ip, family: 4 }
  }
  dns.lookup = patchedLookup
  dns.promises.lookup = patchedPromise
  restore = () => {
    if (dns.lookup === patchedLookup) dns.lookup = NATIVE.lookup
    if (dns.promises.lookup === patchedPromise) dns.promises.lookup = NATIVE.promise
    stats.installed = false
    restore = null
  }
  return restore
}

export function uninstall() {
  if (restore) restore()
}

/** 绕过钩子看真实解析结果（包含系统 hosts）；用来把系统当前路线也纳入候选。 */
export function resolveNativeAll(host) {
  return new Promise((resolve) => {
    try {
      NATIVE.promise.call(dns.promises, host, { all: true })
        .then((rows) => {
          const list = Array.isArray(rows) ? rows : [rows]
          resolve(list.filter((row) => row && row.family === 4).map((row) => row.address))
        })
        .catch(() => resolve([]))
    } catch { resolve([]) }
  })
}

/** 只拿第一个原生 IPv4 地址。 */
export async function resolveNative(host) {
  const all = await resolveNativeAll(host)
  return all[0] || ''
}
