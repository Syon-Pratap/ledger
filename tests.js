/**
 * tests.js — assertions against ledger.js.
 *
 *   node tests.js      in a terminal
 *   tests.html         in a browser, same assertions, no tooling
 *
 * The important one is the last block: the settlement solver is checked against
 * an independent brute-force search on hundreds of random ledgers, because
 * "minimum number of transactions" is the one claim on screen that a reader
 * cannot verify by eye.
 */
;(function (root, factory) {
  var built = factory(typeof require === 'function' ? require('./ledger.js') : root.L)
  if (typeof module !== 'undefined' && module.exports) module.exports = built
  else root.TESTS = built
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict'

  /**
   * A stand-in ledger for the assertions below. The names are made up on
   * purpose: this repo is public, and nobody's real balances belong in it.
   */
  function seed() {
    return [
      { name: 'Ana', amount: 1092 },
      { name: 'Ben', amount: 1021 },
      { name: 'Cal', amount: 516 },
      { name: 'Dev', amount: 300 },
      { name: 'Eve', amount: 169 },
      { name: 'Fay', amount: 126 },
      { name: 'Gil', amount: -18 },
      { name: 'Hal', amount: -50 },
      { name: 'Ivo', amount: -100 },
      { name: 'Jem', amount: -120 },
      { name: 'Kai', amount: -128 },
      { name: 'Lux', amount: -200 },
      { name: 'Mo', amount: -1093 },
      { name: 'Nia', amount: -1515 },
    ]
  }

  function run() {
    var results = []
    var group = '(none)'

    function describe(name, fn) {
      group = name
      fn()
    }

    function ok(name, condition, detail) {
      results.push({ group: group, name: name, pass: !!condition, detail: condition ? '' : detail || '' })
    }

    function eq(name, actual, expected) {
      var a = JSON.stringify(actual)
      var e = JSON.stringify(expected)
      results.push({
        group: group,
        name: name,
        pass: a === e,
        detail: a === e ? '' : 'got ' + a + ', wanted ' + e,
      })
    }

    // ── the fixture ledger ──────────────────────────────────────────────────

    describe('the fixture ledger', function () {
      var book = seed()
      eq('has 14 people', book.length, 14)

      var t = L.totals(book)
      eq('money to be paid', t.receivable, 3224)
      eq('money owed', t.payable, 3224)
      eq('discrepancy', t.discrepancy, 0)

      var sorted = L.sortEntries(book)
      eq('biggest creditor first', sorted[0].name, 'Ana')
      eq('biggest debtor last', sorted[13].name, 'Nia')

      var sides = L.splitSides(book)
      eq('6 people are owed', sides.creditors.length, 6)
      eq('8 people owe', sides.debtors.length, 8)
    })

    // ── the interchange format ──────────────────────────────────────────────

    describe('format', function () {
      var text = L.formatLedger(seed())
      var lines = text.split('\n')

      eq('one line per person plus the footer', lines.length, 15)
      eq('first line', lines[0], 'Ana 1092')
      eq('second line', lines[1], 'Ben 1021')
      eq('last person', lines[13], 'Nia -1515')
      eq('footer', lines[14], 'Discrepancy = 0')

      var off = L.formatLedger([{ name: 'a', amount: 10 }, { name: 'b', amount: -4 }])
      eq('footer carries a real discrepancy', off.split('\n')[2], 'Discrepancy = 6')
    })

    describe('parse', function () {
      var round = L.parseLedger(L.formatLedger(seed()))
      eq('round trip keeps everyone', round.entries.length, 14)
      eq('round trip has no errors', round.errors.length, 0)
      eq('round trip totals to zero', round.total, 0)
      eq('stated discrepancy read', round.stated, 0)
      eq('stated discrepancy agrees', round.statedOk, true)
      eq(
        'round trip is byte-identical',
        L.formatLedger(round.entries),
        L.formatLedger(seed())
      )

      var messy = L.parseLedger(
        '# a comment\n' +
          'Ben ₹1,021\n' +
          'big  Eve\t169\n' +
          'Nia: -1515\n' +
          '\n' +
          'Ben 100\n'
      )
      eq('multi-word names survive', messy.entries[1].name, 'big Eve')
      eq('thousands commas survive', messy.entries[0].amount, 1121)
      eq('duplicates are added up, not dropped', messy.entries.length, 3)
      eq('colons and tabs are tolerated', messy.entries[2].amount, -1515)

      var bad = L.parseLedger('good 10\nlonely\nfrac 1.5\nnope abc\nDiscrepancy = 10')
      eq('one good line', bad.entries.length, 1)
      eq('three bad lines', bad.errors.length, 3)
      eq('missing amount reported', bad.errors[0].reason, 'needs a name and an amount')
      eq('decimals refused', bad.errors[1].reason, 'whole rupees only')
      eq('junk refused', bad.errors[2].reason, 'not a number')
      eq('checksum agreeing is noticed', bad.statedOk, true)

      var lying = L.parseLedger('a 10\nb -4\nDiscrepancy = 0')
      eq('checksum lying is caught', lying.statedOk, false)
      eq('real total wins', lying.total, 6)

      var silent = L.parseLedger('a 10\nb -10')
      eq('no footer is not an error', silent.stated, null)
      eq('no footer means nothing to check', silent.statedOk, null)
    })

    describe('amounts', function () {
      eq('plain', L.parseAmount('120').value, 120)
      eq('negative', L.parseAmount('-1515').value, -1515)
      eq('rupee sign', L.parseAmount('₹1,092').value, 1092)
      eq('decimal refused', L.parseAmount('10.5').ok, false)
      eq('empty refused', L.parseAmount('   ').ok, false)
      eq('words refused', L.parseAmount('twelve').ok, false)
      eq('indian grouping', L.groupDigits(1234567), '12,34,567')
      eq('small numbers ungrouped', L.groupDigits(999), '999')
    })

    // ── payments ────────────────────────────────────────────────────────────

    describe('payments', function () {
      var book = seed()
      var paid = L.applyPayment(book, 'Nia', 'Ana', 500)

      eq('accepted', paid.ok, true)
      eq('sender owes less', L.find(paid.entries, 'Nia').amount, -1015)
      eq('receiver is owed less', L.find(paid.entries, 'Ana').amount, 592)
      eq('discrepancy untouched', L.totals(paid.entries).discrepancy, 0)
      eq('original untouched', L.find(book, 'Nia').amount, -1515)
      eq('bystanders untouched', L.find(paid.entries, 'Ben').amount, 1021)

      eq('zero refused', L.applyPayment(book, 'Nia', 'Ana', 0).ok, false)
      eq('negative refused', L.applyPayment(book, 'Nia', 'Ana', -5).ok, false)
      eq('decimal refused', L.applyPayment(book, 'Nia', 'Ana', 1.5).ok, false)
      eq('self payment refused', L.applyPayment(book, 'Nia', 'Nia', 10).ok, false)
      eq('unknown person refused', L.applyPayment(book, 'nobody', 'Ana', 10).ok, false)

      // A payment either way round is legal — someone up can pay someone down.
      var odd = L.applyPayment(book, 'Ana', 'Ben', 50)
      eq('creditor paying is allowed', odd.ok, true)
      eq('and still sums to zero', L.totals(odd.entries).discrepancy, 0)

      // Overpaying is allowed too: it flips who owes whom, which is real life.
      var over = L.applyPayment(book, 'Gil', 'Ana', 100)
      eq('overpaying flips the sign', L.find(over.entries, 'Gil').amount, 82)
      eq('overpaying still balances', L.totals(over.entries).discrepancy, 0)
    })

    // ── choosing who absorbs the money ──────────────────────────────────────

    describe('absorbers', function () {
      var pool = [
        { name: 'a', amount: 500 },
        { name: 'b', amount: 300 },
        { name: 'c', amount: 200 },
        { name: 'd', amount: 100 },
      ]

      var exact = L.chooseAbsorbers(pool, 500)
      eq('one person is enough', exact.length, 1)
      eq('and it is the exact fit', exact[0].name, 'a')

      var two = L.chooseAbsorbers(pool, 800)
      eq('two people for 800', two.length, 2)
      eq('nobody left part-paid', two[0].short + two[1].short, 0)

      // 700 is not any single amount, but 500+200 hits it exactly — that beats
      // 500+300 with 100 left over on b.
      var pair = L.chooseAbsorbers(pool, 700)
      eq('exact pair preferred', pair.length, 2)
      eq('nobody part-paid', pair[0].short + pair[1].short, 0)

      var partial = L.chooseAbsorbers(pool, 650)
      eq('no exact fit, so two people', partial.length, 2)
      eq('the smaller one is short', partial[1].short, 150)
      eq('the amounts still add up', partial[0].amount + partial[1].amount, 650)

      var everyone = L.chooseAbsorbers(pool, 5000)
      eq('more demanded than exists: everyone in', everyone.length, 4)
      eq('nothing requested: nobody in', L.chooseAbsorbers(pool, 0).length, 0)
    })

    // ── plans ───────────────────────────────────────────────────────────────

    describe('plans', function () {
      var book = seed()

      eq('no payers refused', L.generatePlan(book, [], []).ok, false)

      var everyone = L.generatePlan(
        book,
        ['Nia', 'Mo', 'Lux', 'Kai', 'Jem', 'Ivo', 'Hal', 'Gil'],
        []
      )
      eq('full settlement accepted', everyone.ok, true)
      eq('all the money is in play', everyone.available, 3224)
      eq('nothing left over', everyone.residual, 0)
      eq('nobody goes short', everyone.shortfalls.length, 0)
      eq('answer is proven minimal', everyone.exact, true)

      var after = L.previewPlan(book, everyone.lines)
      eq('the plan actually clears the ledger', L.totals(after).receivable, 0)
      eq('and leaves nobody owing', L.totals(after).payable, 0)

      // A full settlement of 8 debtors and 6 creditors can never need fewer
      // than 13 transfers minus one per zero-sum group beyond the first.
      ok(
        'fewer transfers than the naive 8x6',
        everyone.lines.length <= 13,
        'used ' + everyone.lines.length
      )

      var one = L.generatePlan(book, ['Nia'], [])
      eq('single payer accepted', one.ok, true)
      eq('pays exactly what they owe', one.available, 1515)
      ok(
        'every rupee is allocated',
        one.lines.reduce(function (t, l) { return t + l.amount }, 0) === 1515,
        JSON.stringify(one.lines)
      )
      ok('somebody goes short', one.shortfalls.length > 0, 'expected shortfalls')

      // Nia owes 1515. Ana (1092) + Cal (516) is 1608, so two people can
      // absorb it; the solver should not spread it over three or more.
      eq('Nia pays as few people as possible', one.lines.length, 2)

      var pri = L.generatePlan(book, ['Nia'], ['Eve', 'Fay'])
      eq('priority plan accepted', pri.ok, true)
      var paidTo = {}
      pri.lines.forEach(function (l) { paidTo[l.to] = (paidTo[l.to] || 0) + l.amount })
      eq('first priority paid in full', paidTo['Eve'], 169)
      eq('second priority paid in full', paidTo['Fay'], 126)
      ok('overflow went somewhere else', Object.keys(paidTo).length > 2, JSON.stringify(paidTo))
      eq(
        'and the overflow is exactly the remainder',
        pri.lines.reduce(function (t, l) { return t + l.amount }, 0),
        1515
      )

      // Priority beyond the money available: the first is paid, the rest are not.
      var tight = L.generatePlan(book, ['Gil'], ['Ana', 'Ben'])
      eq('tiny payer accepted', tight.ok, true)
      eq('one transfer only', tight.lines.length, 1)
      eq('to the first priority', tight.lines[0].to, 'Ana')
      eq('for everything they have', tight.lines[0].amount, 18)

      // Only people who owe can be picked to pay.
      var wrong = L.generatePlan(book, ['Ana'], [])
      eq('a creditor cannot be a payer', wrong.ok, false)

      // A ledger with a discrepancy: more owed than is owed back.
      var skewed = [{ name: 'a', amount: 100 }, { name: 'b', amount: -300 }]
      var over = L.generatePlan(skewed, ['b'], [])
      eq('skewed plan accepted', over.ok, true)
      eq('only the payable part moves', over.lines[0].amount, 100)
      eq('the rest has nowhere to go', over.residual, 200)
      eq('and is reported against the payer', over.unpaid[0].amount, 200)
    })

    // ── the claim that matters: minimum transactions ────────────────────────

    describe('minimum transactions', function () {
      // An independent answer, by exhaustive search over transfers rather than
      // over subsets — a different algorithm, so agreement means something.
      function brute(values) {
        var arr = values.filter(function (v) { return v !== 0 })
        function go(i) {
          while (i < arr.length && arr[i] === 0) i++
          if (i === arr.length) return 0
          var best = Infinity
          for (var j = i + 1; j < arr.length; j++) {
            if (arr[i] * arr[j] < 0) {
              var save = arr[i]
              arr[j] += save
              arr[i] = 0
              best = Math.min(best, 1 + go(i + 1))
              arr[i] = save
              arr[j] -= save
            }
          }
          return best
        }
        return go(0)
      }

      function solve(values) {
        var nodes = values.map(function (v, i) {
          return { name: 'n' + i, value: v }
        })
        return L.minimalTransfers(nodes)
      }

      function settles(values, lines) {
        var net = {}
        values.forEach(function (v, i) { net['n' + i] = v })
        lines.forEach(function (l) {
          net[l.from] += l.amount
          net[l.to] -= l.amount
          if (l.amount <= 0) net.__bad = 1
        })
        return Object.keys(net).every(function (k) { return net[k] === 0 })
      }

      eq('a matched pair is one transfer', solve([-50, 50]).lines.length, 1)
      eq('a chain of three needs two', solve([-100, 60, 40]).lines.length, 2)

      // Two independent pairs must not be chained into three transfers.
      eq('independent pairs stay independent', solve([-50, 50, -70, 70]).lines.length, 2)

      // Largest-first would pay 100→60, 100→40(→50), 50→10, 40→40: four
      // transfers. Splitting into {-50,50} and {-100,60,40} needs three.
      var trap = [-100, -50, 60, 40, 50]
      eq('greedy trap avoided', solve(trap).lines.length, 3)
      eq('and brute force agrees', brute(trap), 3)

      // Four transfers really is minimal here, so it must not claim fewer.
      var tight = [-30, -20, -10, 25, 25, 10]
      eq('no false economy', solve(tight).lines.length, brute(tight))

      // Deterministic pseudo-random ledgers, so a failure can be reproduced.
      var s = 20250814
      function rnd(n) {
        s = (s * 1103515245 + 12345) & 0x7fffffff
        return s % n
      }

      var checked = 0
      var mismatch = null
      var unsettled = null

      for (var trial = 0; trial < 400 && !mismatch && !unsettled; trial++) {
        var n = 4 + rnd(6) // 4..9 people, brute force stays quick
        var values = []
        var running = 0
        for (var i = 0; i < n - 1; i++) {
          var v = rnd(400) - 200
          if (v === 0) v = 7
          values.push(v)
          running += v
        }
        if (running === 0) continue
        values.push(-running)

        var got = solve(values)
        if (!settles(values, got.lines)) unsettled = values.slice()
        else if (got.exact && got.lines.length !== brute(values)) {
          mismatch = { values: values.slice(), got: got.lines.length, want: brute(values) }
        }
        checked++
      }

      ok('every plan actually settles', !unsettled, JSON.stringify(unsettled))
      ok(
        'matches brute force on ' + checked + ' random ledgers',
        !mismatch,
        JSON.stringify(mismatch)
      )
      ok('enough random ledgers were checked', checked > 300, 'only ' + checked)

      // The real ledger, checked against brute force in full.
      var sides = L.splitSides(seed())
      var real = []
      sides.debtors.forEach(function (d) { real.push(-d.amount) })
      sides.creditors.forEach(function (c) { real.push(c.amount) })
      var realSolved = solve(real)
      eq('a full 14-person ledger settles', settles(real, realSolved.lines), true)
      eq('a full 14-person ledger is solved exactly', realSolved.exact, true)
      eq('and in the proven minimum', realSolved.lines.length, brute(real))
    })

    var failed = results.filter(function (r) { return !r.pass })
    return { results: results, passed: results.length - failed.length, failed: failed.length }
  }

  return { run: run }
})

// Terminal runner: `node tests.js`. Ignored entirely in the browser.
if (typeof module !== 'undefined' && typeof require !== 'undefined' && require.main === module) {
  var report = module.exports.run()
  var lastGroup = null
  report.results.forEach(function (r) {
    if (r.group !== lastGroup) {
      lastGroup = r.group
      console.log('\n  ' + r.group)
    }
    console.log('    ' + (r.pass ? 'ok  ' : 'FAIL') + '  ' + r.name + (r.detail ? '  — ' + r.detail : ''))
  })
  console.log('\n  ' + report.passed + ' passed, ' + report.failed + ' failed\n')
  process.exit(report.failed ? 1 : 0)
}
