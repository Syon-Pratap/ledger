/**
 * ledger.js — every bit of money logic, and nothing else.
 *
 * No DOM, no storage, no globals beyond `L`. Loaded as a plain <script> in the
 * browser (window.L) and required directly by tests.js under node, which is why
 * it is written as a UMD-ish wrapper and sticks to ES5.
 *
 * The sign convention, used everywhere:
 *
 *     amount > 0   they are owed money  (money to be paid to them)
 *     amount < 0   they owe money       (money they must pay)
 *
 * The sum of every balance is the discrepancy, and should be 0.
 */
;(function (root, factory) {
  var built = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = built
  else root.L = built
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict'

  // Beyond this many people in one plan the exact solver stops being instant,
  // and we fall back to a greedy pass that says so on screen.
  var EXACT_LIMIT = 18

  // Hard stop on the solver's submask walk, in case a pathological set of
  // numbers produces far more zero-sum subsets than any real ledger would.
  var STEP_BUDGET = 40000000

  // ── small helpers ─────────────────────────────────────────────────────────

  function key(name) {
    return String(name).trim().toLowerCase()
  }

  function groupDigits(n) {
    // Indian grouping: 12,34,567 — the last three digits, then pairs.
    var s = String(n)
    if (s.length <= 3) return s
    var head = s.slice(0, -3)
    var tail = s.slice(-3)
    return head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail
  }

  function rupees(n) {
    return '₹' + groupDigits(Math.abs(n))
  }

  function signed(n) {
    return (n < 0 ? '-' : '') + rupees(n)
  }

  /**
   * Whole rupees only. Decimals are rejected rather than rounded, because a
   * silently rounded import is a discrepancy nobody can trace later.
   */
  function parseAmount(raw) {
    var text = String(raw).trim().replace(/[₹$,\s]/g, '')
    if (text === '') return { ok: false, reason: 'empty' }
    if (/^[+-]?\d+\.\d+$/.test(text)) return { ok: false, reason: 'decimal' }
    if (!/^[+-]?\d+$/.test(text)) return { ok: false, reason: 'not a number' }
    var value = parseInt(text, 10)
    if (!isFinite(value)) return { ok: false, reason: 'not a number' }
    return { ok: true, value: value }
  }

  // ── the ledger itself ─────────────────────────────────────────────────────

  function totals(entries) {
    var receivable = 0
    var payable = 0
    entries.forEach(function (e) {
      if (e.amount > 0) receivable += e.amount
      else if (e.amount < 0) payable += -e.amount
    })
    return {
      receivable: receivable,
      payable: payable,
      discrepancy: receivable - payable,
    }
  }

  /** Biggest creditor first, biggest debtor last, ties broken by name. */
  function sortEntries(entries) {
    return entries.slice().sort(function (a, b) {
      return b.amount - a.amount || a.name.localeCompare(b.name, 'en')
    })
  }

  function find(entries, name) {
    var k = key(name)
    for (var i = 0; i < entries.length; i++) {
      if (key(entries[i].name) === k) return entries[i]
    }
    return null
  }

  // ── plain text interchange ────────────────────────────────────────────────

  /**
   * The one and only interchange format:
   *
   *     Ana 1092
   *     Ben 1021
   *     Nia -1515
   *     Discrepancy = 0
   *
   * The trailing line is a checksum, not a person. Export always writes it;
   * import validates it against what the names actually add up to.
   */
  function formatLedger(entries) {
    var lines = sortEntries(entries).map(function (e) {
      return e.name + ' ' + e.amount
    })
    lines.push('Discrepancy = ' + totals(entries).discrepancy)
    return lines.join('\n')
  }

  var DISCREPANCY_LINE = /^discrepancy\b\s*[:=]?\s*(.*)$/i

  /**
   * Parses the format above. Bad lines are collected and reported rather than
   * throwing, so an import can be reviewed before it is committed. Tolerates
   * ₹, thousands commas, colons, tabs, `#` comments and multi-word names; the
   * amount is the last whitespace-separated token, so "big Ben -120" works.
   */
  function parseLedger(text) {
    var entries = []
    var errors = []
    var seen = {}
    var stated = null
    var looksLikeSession = false

    String(text)
      .split(/\r?\n/)
      .forEach(function (raw, i) {
        var line = raw.trim()
        if (!line || line.charAt(0) === '#') return

        // A pasted poker session would otherwise land here as a person called
        // "Buy-in =" worth 100, and its player lines would read as people whose
        // names end in a buy-in count. One of these is enough to refuse the
        // whole import — a half-understood session is worse than none.
        if (BUYIN_LINE.test(line)) {
          looksLikeSession = true
          errors.push({ line: i + 1, text: raw, reason: 'that is a poker session, not a ledger' })
          return
        }

        var footer = line.match(DISCREPANCY_LINE)
        if (footer) {
          var claim = parseAmount(footer[1])
          if (claim.ok) stated = claim.value
          else errors.push({ line: i + 1, text: raw, reason: 'discrepancy is not a number' })
          return
        }

        // Strip thousands separators before splitting, or "1,021" becomes
        // "1" and "021" and the amount silently comes out as 21.
        line = line.replace(/(\d),(?=\d)/g, '$1')
        line = line.replace(/[:,\t]+/g, ' ').replace(/\s+/g, ' ')

        var parts = line.split(' ')
        if (parts.length < 2) {
          errors.push({ line: i + 1, text: raw, reason: 'needs a name and an amount' })
          return
        }

        var parsed = parseAmount(parts.pop())
        var name = parts.join(' ').trim()

        if (!name) {
          errors.push({ line: i + 1, text: raw, reason: 'no name' })
          return
        }
        if (!parsed.ok) {
          errors.push({
            line: i + 1,
            text: raw,
            reason: parsed.reason === 'decimal' ? 'whole rupees only' : 'not a number',
          })
          return
        }

        var k = key(name)
        if (seen[k] !== undefined) {
          // Someone listed twice is added up, not dropped.
          entries[seen[k]].amount += parsed.value
          return
        }
        seen[k] = entries.length
        entries.push({ name: name, amount: parsed.value })
      })

    var total = entries.reduce(function (t, e) {
      return t + e.amount
    }, 0)

    return {
      entries: entries,
      errors: errors,
      total: total,
      stated: stated,
      statedOk: stated === null ? null : stated === total,
      looksLikeSession: looksLikeSession,
    }
  }

  // ── payments ──────────────────────────────────────────────────────────────

  /**
   * One person hands cash to another. The sender's balance rises (they owe
   * less), the receiver's falls (they are owed less), so the discrepancy is
   * untouched — a payment can never make the books worse.
   *
   * Returns a new array; the input is not mutated.
   */
  function applyPayment(entries, fromName, toName, amount) {
    if (!(amount > 0)) return { ok: false, reason: 'amount must be more than 0' }
    if (Math.floor(amount) !== amount) return { ok: false, reason: 'whole rupees only' }
    if (key(fromName) === key(toName)) return { ok: false, reason: 'pick two different people' }

    var from = find(entries, fromName)
    var to = find(entries, toName)
    if (!from) return { ok: false, reason: 'not in the ledger: ' + fromName }
    if (!to) return { ok: false, reason: 'not in the ledger: ' + toName }

    var next = entries.map(function (e) {
      if (key(e.name) === key(from.name)) return { name: e.name, amount: e.amount + amount }
      if (key(e.name) === key(to.name)) return { name: e.name, amount: e.amount - amount }
      return { name: e.name, amount: e.amount }
    })
    return { ok: true, entries: next }
  }

  // ── plan: who can take part ───────────────────────────────────────────────

  /** Only people who are down can pay; only people who are up can be paid. */
  function splitSides(entries) {
    var debtors = []
    var creditors = []
    sortEntries(entries).forEach(function (e) {
      if (e.amount < 0) debtors.push({ name: e.name, amount: -e.amount })
      else if (e.amount > 0) creditors.push({ name: e.name, amount: e.amount })
    })
    debtors.sort(function (a, b) {
      return b.amount - a.amount || a.name.localeCompare(b.name, 'en')
    })
    return { debtors: debtors, creditors: creditors }
  }

  // ── plan: how much each side moves ────────────────────────────────────────

  /**
   * Picks the *fewest* people from `pool` who between them can absorb `target`,
   * because every extra person in a plan is at least one extra transfer.
   *
   * Largest-first gives the smallest possible count k. Among sets of that same
   * size k we prefer one that hits `target` exactly, since then nobody is left
   * part-paid. If no exact set of size k exists we take the largest k and let
   * the last one be partial.
   *
   * The exhaustive search is capped; above the cap it is largest-first only.
   */
  function chooseAbsorbers(pool, target) {
    if (target <= 0) return []

    var sorted = pool.slice().sort(function (a, b) {
      return b.amount - a.amount || a.name.localeCompare(b.name, 'en')
    })

    var running = 0
    var k = 0
    while (k < sorted.length && running < target) {
      running += sorted[k].amount
      k++
    }
    // Not enough to go round: everyone in, everyone full.
    if (running < target) {
      return sorted.map(function (p) {
        return { name: p.name, amount: p.amount, short: 0 }
      })
    }

    var exact = smallestExactSubset(sorted, target, k)
    if (exact) {
      return exact.map(function (p) {
        return { name: p.name, amount: p.amount, short: 0 }
      })
    }

    var chosen = sorted.slice(0, k)
    var head = chosen.slice(0, k - 1).reduce(function (t, p) {
      return t + p.amount
    }, 0)
    var last = chosen[k - 1]
    return chosen.map(function (p, i) {
      if (i < k - 1) return { name: p.name, amount: p.amount, short: 0 }
      return { name: p.name, amount: target - head, short: last.amount - (target - head) }
    })
  }

  /** Any subset of exactly `size` summing to `target`, or null. */
  function smallestExactSubset(sorted, target, size) {
    var n = sorted.length
    if (n > 20) return null

    var found = null
    var suffix = new Array(n + 1)
    suffix[n] = 0
    for (var i = n - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + sorted[i].amount

    function walk(i, picked, left) {
      if (found) return
      if (left === 0 && picked.length === size) {
        found = picked.slice()
        return
      }
      if (i >= n || picked.length >= size || left <= 0) return
      if (suffix[i] < left) return // not enough left in the pool
      picked.push(sorted[i])
      walk(i + 1, picked, left - sorted[i].amount)
      picked.pop()
      walk(i + 1, picked, left)
    }
    walk(0, [], target)
    return found
  }

  /**
   * Turns a chosen set of payers and an ordered list of priority payees into
   * the exact amount each side moves.
   *
   * Priority payees are filled completely, in the order given, until the money
   * runs out. Whatever is left over goes to the rest — and *which* of the rest
   * absorb it is chosen to keep the transfer count down, rather than being
   * spread thinly across everyone.
   */
  function allocate(payers, creditors, priorityNames) {
    var available = payers.reduce(function (t, p) { return t + p.amount }, 0)
    var demand = creditors.reduce(function (t, c) { return t + c.amount }, 0)

    // More cash offered than anyone is owed. Only possible when the ledger has
    // a discrepancy; the extra simply has nowhere to go.
    if (available > demand) {
      var payerSide = chooseAbsorbers(payers, demand)
      return {
        payers: payerSide,
        targets: creditors.map(function (c) {
          return { name: c.name, amount: c.amount, short: 0 }
        }),
        available: available,
        allocated: demand,
        residual: available - demand,
      }
    }

    var left = available
    var targets = []
    var taken = {}

    ;(priorityNames || []).forEach(function (name) {
      if (taken[key(name)]) return
      var c = null
      for (var i = 0; i < creditors.length; i++) {
        if (key(creditors[i].name) === key(name)) c = creditors[i]
      }
      if (!c) return
      taken[key(c.name)] = true
      var give = Math.min(left, c.amount)
      left -= give
      if (give > 0) targets.push({ name: c.name, amount: give, short: c.amount - give })
    })

    var rest = creditors.filter(function (c) { return !taken[key(c.name)] })
    chooseAbsorbers(rest, left).forEach(function (t) { targets.push(t) })

    return {
      payers: payers.map(function (p) {
        return { name: p.name, amount: p.amount, short: 0 }
      }),
      targets: targets,
      available: available,
      allocated: available,
      residual: 0,
    }
  }

  // ── plan: the fewest possible transfers ───────────────────────────────────

  /**
   * Given fixed amounts on both sides, the smallest number of transfers is
   *
   *     people − (largest number of disjoint groups that each sum to zero)
   *
   * because a group of size m with no zero-sum group inside it always needs
   * exactly m − 1 transfers, and never fewer. So this maximises the group
   * count with a DP over subsets, then settles inside each group.
   *
   * Only zero-sum masks are ever expanded, which is why the 3^n worst case
   * doesn't show up on real ledgers. `exact` reports whether the answer is
   * proven minimal or came from the greedy fallback.
   */
  function minimalTransfers(nodes) {
    var live = nodes.filter(function (n) { return n.value !== 0 })
    if (live.length === 0) return { lines: [], exact: true }

    var direct = []

    // Above the cap, cancel equal pairs first — always part of some optimal
    // answer, and it usually shrinks the problem into exact-solver range.
    if (live.length > EXACT_LIMIT) {
      var used = {}
      for (var a = 0; a < live.length; a++) {
        if (used[a] || live[a].value >= 0) continue
        for (var b = 0; b < live.length; b++) {
          if (used[b] || live[b].value <= 0) continue
          if (live[a].value + live[b].value === 0) {
            direct.push({ from: live[a].name, to: live[b].name, amount: live[b].value })
            used[a] = used[b] = true
            break
          }
        }
      }
      live = live.filter(function (_, i) { return !used[i] })
      if (live.length === 0) return { lines: direct, exact: true }
    }

    if (live.length > EXACT_LIMIT) {
      return { lines: direct.concat(greedySettle(live)), exact: false }
    }

    var n = live.length
    var size = 1 << n
    var sums = new Int32Array(size)
    for (var mask = 1; mask < size; mask++) {
      var low = mask & -mask
      var idx = Math.log2(low) | 0
      sums[mask] = sums[mask ^ low] + live[idx].value
    }

    var dp = new Int32Array(size).fill(-1)
    var pick = new Int32Array(size)
    dp[0] = 0
    var steps = 0

    for (var m = 1; m < size; m++) {
      if (sums[m] !== 0) continue
      var lowest = m & -m
      for (var sub = m; sub > 0; sub = (sub - 1) & m) {
        if (++steps > STEP_BUDGET) {
          return { lines: direct.concat(greedySettle(live)), exact: false }
        }
        if (!(sub & lowest)) continue
        if (sums[sub] !== 0) continue
        var rest = m ^ sub
        if (dp[rest] < 0) continue
        if (dp[rest] + 1 > dp[m]) {
          dp[m] = dp[rest] + 1
          pick[m] = sub
        }
      }
    }

    var full = size - 1
    if (dp[full] < 0) {
      // Only reachable if the two sides don't add up, which allocate() prevents.
      return { lines: direct.concat(greedySettle(live)), exact: false }
    }

    var lines = direct.slice()
    var remaining = full
    while (remaining > 0) {
      var group = pick[remaining]
      var members = []
      for (var i = 0; i < n; i++) {
        if (group & (1 << i)) members.push({ name: live[i].name, value: live[i].value })
      }
      greedySettle(members).forEach(function (l) { lines.push(l) })
      remaining ^= group
    }

    return { lines: lines, exact: true }
  }

  /**
   * Settles a set that sums to zero, largest against largest. Inside a group
   * with no zero-sum subgroup this is optimal by construction: every transfer
   * but the last empties exactly one person.
   */
  function greedySettle(nodes) {
    var state = nodes.map(function (n) { return { name: n.name, value: n.value } })
    var lines = []

    for (var guard = 0; guard < 1000; guard++) {
      var giver = null
      var taker = null
      state.forEach(function (s) {
        if (s.value < 0 && (!giver || s.value < giver.value)) giver = s
        if (s.value > 0 && (!taker || s.value > taker.value)) taker = s
      })
      if (!giver || !taker) break

      var amount = Math.min(-giver.value, taker.value)
      lines.push({ from: giver.name, to: taker.name, amount: amount })
      giver.value += amount
      taker.value -= amount
    }
    return lines
  }

  // ── plan: the whole thing ─────────────────────────────────────────────────

  /**
   * payerNames    people who will pay — must all currently owe money
   * priorityNames people to be paid first, in order — must all be owed money
   */
  function generatePlan(entries, payerNames, priorityNames) {
    var sides = splitSides(entries)

    var payers = []
    ;(payerNames || []).forEach(function (name) {
      for (var i = 0; i < sides.debtors.length; i++) {
        if (key(sides.debtors[i].name) === key(name)) payers.push(sides.debtors[i])
      }
    })

    if (payers.length === 0) return { ok: false, reason: 'pick at least one person to pay' }
    if (sides.creditors.length === 0) return { ok: false, reason: 'nobody is owed anything' }

    var priority = (priorityNames || []).filter(function (name) {
      for (var i = 0; i < sides.creditors.length; i++) {
        if (key(sides.creditors[i].name) === key(name)) return true
      }
      return false
    })

    var plan = allocate(payers, sides.creditors, priority)

    var nodes = []
    plan.payers.forEach(function (p) {
      if (p.amount > 0) nodes.push({ name: p.name, value: -p.amount })
    })
    plan.targets.forEach(function (t) {
      if (t.amount > 0) nodes.push({ name: t.name, value: t.amount })
    })

    var settled = minimalTransfers(nodes)

    var shortfalls = []
    sides.creditors.forEach(function (c) {
      var paid = 0
      plan.targets.forEach(function (t) {
        if (key(t.name) === key(c.name)) paid = t.amount
      })
      if (paid < c.amount) shortfalls.push({ name: c.name, amount: c.amount - paid, of: c.amount })
    })

    var unpaid = []
    plan.payers.forEach(function (p) {
      var source = null
      for (var i = 0; i < payers.length; i++) {
        if (key(payers[i].name) === key(p.name)) source = payers[i]
      }
      if (source && p.amount < source.amount) {
        unpaid.push({ name: p.name, amount: source.amount - p.amount, of: source.amount })
      }
    })

    return {
      ok: true,
      lines: settled.lines.sort(function (a, b) {
        return b.amount - a.amount || a.from.localeCompare(b.from, 'en')
      }),
      exact: settled.exact,
      available: plan.available,
      allocated: plan.allocated,
      residual: plan.residual,
      shortfalls: shortfalls,
      unpaid: unpaid,
      payers: payerNames.slice(),
      priority: priority,
    }
  }

  /** The ledger as it would stand once every line of a plan is paid. */
  function previewPlan(entries, lines) {
    var next = entries.map(function (e) { return { name: e.name, amount: e.amount } })
    lines.forEach(function (line) {
      var applied = applyPayment(next, line.from, line.to, line.amount)
      if (applied.ok) next = applied.entries
    })
    return next
  }

  // ── poker sessions ────────────────────────────────────────────────────────

  /**
   * A session is a night at the table.
   *
   * Buy-ins run the tally while the game is on: one buy-in is 100 down, two is
   * 200 down. A cash-out then *replaces* that with the result itself — −80
   * means 80 down, full stop, whatever was bought in along the way. It is the
   * number people say out loud at the end of a night, so it is the number they
   * type, rather than a chip count the app subtracts buy-ins from.
   *
   *     no cash-out yet   net = −(buy-ins × buy-in value)
   *     cash-out entered  net = the cash-out
   */
  function newSession(buyIn) {
    return { buyIn: buyIn || 100, players: [] }
  }

  function settled(p) {
    return p.cashOut !== null && p.cashOut !== undefined
  }

  function sessionNets(session) {
    return session.players.map(function (p) {
      return {
        name: p.name,
        net: settled(p) ? p.cashOut : -p.buyIns * session.buyIn,
      }
    })
  }

  function sessionTotals(session) {
    var up = 0
    var down = 0
    sessionNets(session).forEach(function (n) {
      if (n.net > 0) up += n.net
      else if (n.net < 0) down += -n.net
    })
    return {
      up: up,
      down: down,
      discrepancy: up - down,
      pending: session.players.filter(function (p) { return !settled(p) }).length,
    }
  }

  /**
   * Closes the gap between the money that went in and the chips that came out
   * by moving only the people who are up, in proportion to how much they are
   * up. Buy-ins are never touched — they are the number everyone watched being
   * counted, so a mismatch belongs on the cash-out side.
   *
   * Whole rupees throughout. The proportional shares rarely divide evenly, so
   * the leftover single rupees go to the largest fractions first.
   *
   * When there is too much money on the table the winners come down; when
   * there is too little they go up. Either way the rule is the same one, and
   * either way it cannot push a winner below zero, because the excess can
   * never be larger than what the winners are up between them.
   */
  function balanceSession(session) {
    var nets = sessionNets(session)
    var discrepancy = nets.reduce(function (t, n) { return t + n.net }, 0)
    if (discrepancy === 0) return { ok: false, reason: 'already balanced' }

    var winners = nets.filter(function (n) { return n.net > 0 })
    var totalUp = winners.reduce(function (t, n) { return t + n.net }, 0)
    if (totalUp === 0) {
      return { ok: false, reason: 'nobody is up, so there is nothing to move' }
    }

    var move = Math.abs(discrepancy)
    var sign = discrepancy > 0 ? -1 : 1

    var exact = winners.map(function (n) { return (n.net * move) / totalUp })
    var whole = exact.map(function (e) { return Math.floor(e) })
    var spare = move - whole.reduce(function (t, w) { return t + w }, 0)

    exact
      .map(function (e, i) { return { i: i, frac: e - Math.floor(e) } })
      .sort(function (a, b) { return b.frac - a.frac || a.i - b.i })
      .slice(0, spare)
      .forEach(function (r) { whole[r.i]++ })

    var delta = {}
    winners.forEach(function (n, i) { delta[key(n.name)] = sign * whole[i] })

    return {
      ok: true,
      moved: move,
      direction: sign < 0 ? 'down' : 'up',
      // The adjustment lands on the cash-out, which is the result itself, so a
      // balanced player's number is simply their net after the move.
      players: session.players.map(function (p, i) {
        var d = delta[key(p.name)] || 0
        if (!d) return { name: p.name, buyIns: p.buyIns, cashOut: p.cashOut }
        return { name: p.name, buyIns: p.buyIns, cashOut: nets[i].net + d }
      }),
      adjustments: winners.map(function (n, i) {
        return { name: n.name, amount: sign * whole[i] }
      }).filter(function (a) { return a.amount !== 0 }),
    }
  }

  /**
   * Folds a finished session into the ledger. Winning at poker means people
   * owe you, so a positive net raises that person's balance. Anyone new to the
   * ledger is appended.
   *
   * Only ever called on a session whose nets sum to zero, which is what keeps
   * the ledger's own discrepancy where it was.
   */
  function mergeIntoLedger(entries, deltas) {
    var next = entries.map(function (e) { return { name: e.name, amount: e.amount } })
    deltas.forEach(function (d) {
      if (!d.amount) return
      var existing = find(next, d.name)
      if (existing) existing.amount += d.amount
      else next.push({ name: d.name, amount: d.amount })
    })
    return next
  }

  // ── sessions as plain text ────────────────────────────────────────────────

  /**
   * A whole night, in the same spirit as the ledger format — something you can
   * paste into a chat and somebody else can paste back in:
   *
   *     Buy-in = 100
   *     Ana 3 -80
   *     Ben 1 200
   *     Cal 1 -
   *     Discrepancy = 120
   *
   * Three fields per player: name, buy-ins, cash-out. A cash-out of `-` means
   * they haven't settled yet. Export always writes all three, which is what
   * keeps a multi-word name unambiguous — the name is simply everything except
   * the last two tokens.
   */
  function formatSession(session) {
    var lines = ['Buy-in = ' + session.buyIn]
    session.players.forEach(function (p) {
      lines.push(p.name + ' ' + p.buyIns + ' ' + (settled(p) ? p.cashOut : '-'))
    })
    lines.push('Discrepancy = ' + sessionTotals(session).discrepancy)
    return lines.join('\n')
  }

  var BUYIN_LINE = /^buy-?\s?in\b\s*[:=]?\s*(.*)$/i

  function parseSession(text) {
    var players = []
    var errors = []
    var seen = {}
    var buyIn = null
    var stated = null

    String(text)
      .split(/\r?\n/)
      .forEach(function (raw, i) {
        var line = raw.trim()
        if (!line || line.charAt(0) === '#') return

        var head = line.match(BUYIN_LINE)
        if (head) {
          var value = parseAmount(head[1])
          if (value.ok && value.value > 0) buyIn = value.value
          else errors.push({ line: i + 1, text: raw, reason: 'buy-in must be a whole number above 0' })
          return
        }

        var foot = line.match(DISCREPANCY_LINE)
        if (foot) {
          var claim = parseAmount(foot[1])
          if (claim.ok) stated = claim.value
          else errors.push({ line: i + 1, text: raw, reason: 'discrepancy is not a number' })
          return
        }

        line = line.replace(/(\d),(?=\d)/g, '$1')
        line = line.replace(/[:,\t]+/g, ' ').replace(/\s+/g, ' ')
        var parts = line.split(' ')
        if (parts.length < 2) {
          errors.push({ line: i + 1, text: raw, reason: 'needs a name and a buy-in count' })
          return
        }

        var buyIns = null
        var cashOut = null

        // Both trailing fields present is the shape export writes, and the only
        // shape that stays unambiguous when a name itself ends in a number.
        if (parts.length >= 3) {
          var last = parts[parts.length - 1]
          var lastOk = last === '-' || last === '—' ? { ok: true, value: null } : parseAmount(last)
          if (lastOk.ok) {
            var prev = parseAmount(parts[parts.length - 2])
            if (prev.ok) {
              cashOut = lastOk.value
              buyIns = prev.value
              parts = parts.slice(0, -2)
            } else if (prev.reason === 'decimal') {
              // A number, just not a whole one — say so, rather than falling
              // through and complaining there is no buy-in count at all.
              errors.push({ line: i + 1, text: raw, reason: 'whole numbers only' })
              return
            }
            // Anything else there is part of the name, so let it fall through.
          }
        }

        if (buyIns === null) {
          var only = parseAmount(parts[parts.length - 1])
          if (!only.ok) {
            errors.push({
              line: i + 1,
              text: raw,
              reason: only.reason === 'decimal' ? 'whole numbers only' : 'no buy-in count',
            })
            return
          }
          buyIns = only.value
          parts = parts.slice(0, -1)
        }

        var name = parts.join(' ').trim()
        if (!name) {
          errors.push({ line: i + 1, text: raw, reason: 'no name' })
          return
        }

        var k = key(name)
        if (seen[k] !== undefined) {
          // Same player twice: buy-ins add up, and a stated cash-out wins over
          // a blank one, on the grounds that somebody bothered to write it.
          players[seen[k]].buyIns += buyIns
          if (cashOut !== null) players[seen[k]].cashOut = cashOut
          return
        }
        seen[k] = players.length
        players.push({ name: name, buyIns: buyIns, cashOut: cashOut })
      })

    if (buyIn === null) {
      return {
        ok: false,
        reason: 'no "Buy-in = " line, so this is not a session. A ledger goes in the Ledger tab.',
        errors: errors,
      }
    }

    var session = { buyIn: buyIn, players: players }
    var totals = sessionTotals(session)

    return {
      ok: true,
      session: session,
      errors: errors,
      totals: totals,
      stated: stated,
      statedOk: stated === null ? null : stated === totals.discrepancy,
    }
  }

  // No opening balances live in this file, deliberately. The app starts empty
  // and the ledger arrives by import, so nobody's numbers are in the repo.

  return {
    newSession: newSession,
    sessionNets: sessionNets,
    sessionTotals: sessionTotals,
    balanceSession: balanceSession,
    mergeIntoLedger: mergeIntoLedger,
    formatSession: formatSession,
    parseSession: parseSession,
    key: key,
    rupees: rupees,
    signed: signed,
    groupDigits: groupDigits,
    parseAmount: parseAmount,
    totals: totals,
    sortEntries: sortEntries,
    find: find,
    formatLedger: formatLedger,
    parseLedger: parseLedger,
    applyPayment: applyPayment,
    splitSides: splitSides,
    chooseAbsorbers: chooseAbsorbers,
    allocate: allocate,
    minimalTransfers: minimalTransfers,
    generatePlan: generatePlan,
    previewPlan: previewPlan,
    EXACT_LIMIT: EXACT_LIMIT,
  }
})
