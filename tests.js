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

    // ── poker sessions ──────────────────────────────────────────────────────

    describe('poker sessions', function () {
      function table(rows, buyIn) {
        var s = L.newSession(buyIn)
        s.players = rows.map(function (r) {
          return { name: r[0], buyIns: r[1], cashOut: r.length > 2 ? r[2] : null }
        })
        return s
      }

      eq('buy-in defaults to 100', L.newSession().buyIn, 100)
      eq('and can be set', L.newSession(500).buyIn, 500)

      var fresh = table([['Ana', 1]])
      eq('one buy-in is 100 down', L.sessionNets(fresh)[0].net, -100)

      eq('two buy-ins is 200 down', L.sessionNets(table([['Ana', 2]]))[0].net, -200)
      eq('handing one back is 100 down again', L.sessionNets(table([['Ana', 1]]))[0].net, -100)
      eq('a bigger buy-in scales', L.sessionNets(table([['Ana', 2]], 500))[0].net, -1000)

      // Handing chips back rather than taking them is a negative buy-in, and
      // it is how someone goes up on the counter alone.
      eq('buy-ins go past zero', L.sessionNets(table([['Ana', -1]]))[0].net, 100)
      eq('and keep scaling', L.sessionNets(table([['Ana', -3]]))[0].net, 300)
      eq('zero buy-ins is level', L.sessionNets(table([['Ana', 0]]))[0].net, 0)
      eq('a negative counter still totals up', L.sessionTotals(table([['Ana', -1], ['Ben', 1]])).discrepancy, 0)

      // The cash-out is the result itself. It replaces the buy-in tally rather
      // than being counted against it: -80 means 80 down, however many buy-ins
      // went in along the way.
      eq('a cash-out is the result, not a chip count', L.sessionNets(table([['Ana', 2, -80]]))[0].net, -80)
      eq('and buy-ins do not get subtracted again', L.sessionNets(table([['Ana', 5, -80]]))[0].net, -80)
      eq('a positive cash-out is a win of that much', L.sessionNets(table([['Ana', 2, 50]]))[0].net, 50)
      eq('zero is breaking even, not losing it all', L.sessionNets(table([['Ana', 2, 0]]))[0].net, 0)
      eq('blank is still down the buy-ins', L.sessionNets(table([['Ana', 2]]))[0].net, -200)

      var night = table([['Ana', 1, 100], ['Ben', 1, 50], ['Cal', 1, -100]])
      var t = L.sessionTotals(night)
      eq('total up', t.up, 150)
      eq('total down', t.down, 100)
      eq('discrepancy', t.discrepancy, 50)
      eq('nobody pending', t.pending, 0)
      eq('pending is counted', L.sessionTotals(table([['Ana', 1], ['Ben', 1, 0]])).pending, 1)

      // 50 too much on the table, taken off the two winners in proportion:
      // Ana is up 100 of the 150, Ben 50. 33.3 and 16.7 — the spare rupee goes
      // to Ben, who has the larger fraction.
      var fixed = L.balanceSession(night)
      eq('balance accepted', fixed.ok, true)
      eq('it came off the winners', fixed.direction, 'down')
      eq('50 moved', fixed.moved, 50)
      eq('Ana loses 33', fixed.adjustments[0].amount, -33)
      eq('Ben loses 17', fixed.adjustments[1].amount, -17)

      var after = { buyIn: 100, players: fixed.players }
      eq('the session now balances', L.sessionTotals(after).discrepancy, 0)
      eq('and everything is whole rupees', L.sessionNets(after).every(function (n) {
        return n.net === Math.floor(n.net)
      }), true)
      eq('buy-ins were not touched', after.players.map(function (p) { return p.buyIns }).join(), '1,1,1')
      eq('the loser was not touched', L.sessionNets(after)[2].net, -100)

      // Too little on the table instead: the winners come up.
      var short = L.balanceSession(table([['Ana', 1, 50], ['Ben', 1, -100]]))
      eq('shortfall accepted', short.ok, true)
      eq('it went onto the winners', short.direction, 'up')
      eq('Ana gains 50', short.adjustments[0].amount, 50)
      eq(
        'and that session balances too',
        L.sessionTotals({ buyIn: 100, players: short.players }).discrepancy,
        0
      )

      eq('a balanced session refuses', L.balanceSession(table([['Ana', 1, 100], ['Ben', 1, -100]])).ok, false)
      var noWinners = L.balanceSession(table([['Ana', 1, -100], ['Ben', 1, -50]]))
      eq('nobody up refuses', noWinners.ok, false)
      eq('and says why', noWinners.reason, 'nobody is up, so there is nothing to move')

      // The excess can never exceed what the winners hold, so nobody is pushed
      // below zero however lopsided the night was.
      var lopsided = L.balanceSession(table([['Ana', 1, 200], ['Ben', 1, -50]]))
      eq('a lopsided night still balances', L.sessionTotals({ buyIn: 100, players: lopsided.players }).discrepancy, 0)
      eq('and the winner stays above zero', L.sessionNets({ buyIn: 100, players: lopsided.players })[0].net, 50)

      // An awkward split: 100 across three winners is 33.33 each.
      var thirds = L.balanceSession(
        table([['Ana', 1, 100], ['Ben', 1, 100], ['Cal', 1, 100], ['Dev', 1, -100], ['Eve', 1, -100]])
      )
      eq('thirds still add up exactly', L.sessionTotals({ buyIn: 100, players: thirds.players }).discrepancy, 0)
      eq(
        'the odd rupee lands on one person, not everyone',
        thirds.adjustments.map(function (a) { return a.amount }).join(),
        '-34,-33,-33'
      )

      // ── handing the table to somebody else ────────────────────────────────

      var live = table([['Ana', 3, -80], ['Ben', 1, 200], ['Cal', 1]])
      var text = L.formatSession(live)

      eq('the buy-in leads', text.split('\n')[0], 'Buy-in = 100')
      eq('name, buy-ins, cash-out', text.split('\n')[1], 'Ana 3 -80')
      eq('an unsettled player is a dash', text.split('\n')[3], 'Cal 1 -')
      eq('the discrepancy closes', text.split('\n')[4], 'Discrepancy = 20')

      var back = L.parseSession(text)
      eq('it reads back', back.ok, true)
      eq('with no errors', back.errors.length, 0)
      eq('the buy-in survives', back.session.buyIn, 100)
      eq('everyone survives', back.session.players.length, 3)
      eq('buy-ins survive', back.session.players[0].buyIns, 3)
      eq('a cash-out survives', back.session.players[0].cashOut, -80)
      eq('a blank stays blank', back.session.players[2].cashOut, null)
      eq('and the checksum agrees', back.statedOk, true)
      eq('round trip is byte-identical', L.formatSession(back.session), text)

      var custom = L.parseSession(L.formatSession(table([['Ana', 2, 50]], 500)))
      eq('a different buy-in survives', custom.session.buyIn, 500)

      // Negative buy-ins are a real state, so they have to survive the trip.
      var handedBack = L.parseSession(L.formatSession(table([['Ana', -2], ['Ben', 2]])))
      eq('negative buy-ins survive', handedBack.session.players[0].buyIns, -2)
      eq('and still read as up', L.sessionNets(handedBack.session)[0].net, 200)

      // The name is everything but the last two fields, so a name that is
      // itself two words, or ends in a number, still comes back whole.
      var awkward = L.parseSession('Buy-in = 100\nbig Ben 2 -50\nPlayer 2 1 -')
      eq('a two-word name survives', awkward.session.players[0].name, 'big Ben')
      eq('its buy-ins are right', awkward.session.players[0].buyIns, 2)
      eq('a name ending in a number survives', awkward.session.players[1].name, 'Player 2')
      eq('its buy-ins are right too', awkward.session.players[1].buyIns, 1)

      var loose = L.parseSession('# mid-game\nBuy in: 100\nAna 2\nBen\t1\t-30\n')
      eq('a looser buy-in line is read', loose.session.buyIn, 100)
      eq('two fields means no cash-out yet', loose.session.players[0].cashOut, null)
      eq('tabs are tolerated', loose.session.players[1].cashOut, -30)
      eq('comments are skipped', loose.session.players.length, 2)

      var twice = L.parseSession('Buy-in = 100\nAna 1 -\nAna 2 -40')
      eq('a player listed twice adds up their buy-ins', twice.session.players[0].buyIns, 3)
      eq('and a stated cash-out beats a blank', twice.session.players[0].cashOut, -40)

      var junk = L.parseSession('Buy-in = 100\nlonely\nAna 1.5 -\nBen 1 -')
      eq('the good line still lands', junk.session.players.length, 1)
      eq('the bad ones are reported', junk.errors.length, 2)
      eq('and say why', junk.errors[1].reason, 'whole numbers only')

      var lyingFoot = L.parseSession('Buy-in = 100\nAna 1 50\nBen 1 -\nDiscrepancy = 0')
      eq('a lying checksum is caught', lyingFoot.statedOk, false)
      eq('and the players win', lyingFoot.totals.discrepancy, -50)

      // The two formats must not be swappable, in either direction.
      var notASession = L.parseSession(L.formatLedger(seed()))
      eq('a ledger is refused as a session', notASession.ok, false)
      ok('and says where it belongs', notASession.reason.indexOf('Ledger tab') !== -1, notASession.reason)

      var notALedger = L.parseLedger(text)
      eq('a session is refused as a ledger', notALedger.errors[0].reason, 'that is a poker session, not a ledger')
      eq('and no phantom person is created', L.find(notALedger.entries, 'Buy-in ='), null)
      eq('and the whole import is flagged', notALedger.looksLikeSession, true)
      eq('a real ledger is not flagged', L.parseLedger(L.formatLedger(seed())).looksLikeSession, false)

      // ── folding a session into the ledger ─────────────────────────────────

      var book = [{ name: 'Ana', amount: 500 }, { name: 'Ben', amount: -500 }]
      var merged = L.mergeIntoLedger(book, [
        { name: 'Ana', amount: 100 },
        { name: 'Ben', amount: -60 },
        { name: 'Zed', amount: -40 },
      ])
      eq('an existing person is added to', L.find(merged, 'Ana').amount, 600)
      eq('a losing existing person goes down', L.find(merged, 'Ben').amount, -560)
      eq('a new person is appended', L.find(merged, 'Zed').amount, -40)
      eq('the ledger keeps its discrepancy', L.totals(merged).discrepancy, 0)
      eq('the original is untouched', L.find(book, 'Ana').amount, 500)
      eq('a zero net adds nobody', L.mergeIntoLedger(book, [{ name: 'Zed', amount: 0 }]).length, 2)

      // The whole round trip: a balanced night lands in the ledger intact.
      var end = { buyIn: 100, players: fixed.players }
      var landed = L.mergeIntoLedger(
        [{ name: 'Ana', amount: 0 }, { name: 'Ben', amount: 0 }, { name: 'Cal', amount: 0 }],
        L.sessionNets(end).map(function (n) { return { name: n.name, amount: n.net } })
      )
      eq('the night lands in the ledger', L.formatLedger(landed), 'Ana 67\nBen 33\nCal -100\nDiscrepancy = 0')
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
