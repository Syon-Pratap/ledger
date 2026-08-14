/**
 * app.js — state, rendering, persistence. All money maths lives in ledger.js.
 *
 * The ledger is deliberately read-only. Nothing on screen edits a balance
 * directly; the only three things that can move a number are:
 *
 *   1. Import      — replaces the whole ledger with a pasted list
 *   2. Payment     — sender pays receiver, both sides move, total unchanged
 *   3. Settling a plan line — which is just a payment with the fields filled in
 */
;(function () {
  'use strict'

  var STORE = 'ledger.v1'

  var S = { entries: [], plan: null }

  var ui = {
    tab: 'ledger',
    modal: null, // 'export' | 'import' | 'payment' | 'plan'
    step: 1,
    payers: {}, // name -> true, while the plan wizard is open
    priority: [], // names, in the order they were added
    draft: null, // the generated but not yet saved plan
    importText: '',
    importPreview: null,
    error: '',
    flash: '',
  }

  // ── persistence ───────────────────────────────────────────────────────────

  function load() {
    try {
      var raw = localStorage.getItem(STORE)
      if (!raw) return { entries: [], plan: null }
      var parsed = JSON.parse(raw)
      if (!parsed || !Array.isArray(parsed.entries)) return { entries: [], plan: null }
      return { entries: parsed.entries, plan: parsed.plan || null }
    } catch (e) {
      return { entries: [], plan: null }
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORE, JSON.stringify(S))
    } catch (e) {
      /* private browsing, a full disk — the screen still works, just forgets */
    }
  }

  // ── little helpers ────────────────────────────────────────────────────────

  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    })
  }

  function names() {
    return L.sortEntries(S.entries).map(function (e) { return e.name })
  }

  function when(iso) {
    var d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) +
      ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  }

  function flash(message) {
    ui.flash = message
    render()
    setTimeout(function () {
      if (ui.flash === message) { ui.flash = ''; render() }
    }, 2600)
  }

  /**
   * A plan is stale when the ledger has moved for some reason other than the
   * lines already ticked off it — a manual payment, or an import. Rather than
   * guessing, the plan remembers the ledger it was built on and we replay it.
   */
  function planStale() {
    if (!S.plan || !S.plan.basis) return false
    var basis = L.parseLedger(S.plan.basis).entries
    var settled = S.plan.lines.filter(function (l) { return l.settled })
    return L.formatLedger(L.previewPlan(basis, settled)) !== L.formatLedger(S.entries)
  }

  // ── render ────────────────────────────────────────────────────────────────

  function render() {
    var t = L.totals(S.entries)

    var h = ''
    h += '<header class="top"><h1>Ledger</h1>'
    h += '<button class="ghost" data-a="export">Export</button>'
    h += '<button class="ghost" data-a="import">Import</button>'
    h += '</header>'

    // One tab today. Adding another is a case in this list plus a branch below.
    h += '<nav class="tabs">'
    h += '<button class="' + (ui.tab === 'ledger' ? 'active' : '') + '" data-a="tab" data-v="ledger">Ledger</button>'
    h += '</nav>'

    h += '<main>'
    h += ui.tab === 'ledger' ? renderLedger(t) : ''
    h += '</main>'

    if (ui.flash) h += '<div class="flash">' + esc(ui.flash) + '</div>'

    document.getElementById('app').innerHTML = h
    document.getElementById('modal').innerHTML = renderModal()
    persist()
  }

  function renderLedger(t) {
    var h = ''

    // Nothing is baked into this app — the first ledger arrives by import.
    if (!S.entries.length) {
      h += '<section class="panel empty">'
      h += '<h2>No ledger yet</h2>'
      h += '<p class="note">Paste a list to start. One person per line, name then ' +
        'amount — positive if they are owed money, negative if they owe it.</p>'
      h += '<pre class="sample">Ana 1200\nBen 450\nCal -1650\nDiscrepancy = 0</pre>'
      h += '<p class="note">It stays in this browser. Export hands it back to you as text.</p>'
      h += '<div class="row"><button class="primary" data-a="import">Import a ledger</button></div>'
      h += '</section>'
      return h
    }

    h += '<section class="cards">'
    h += card('Money to be paid', L.rupees(t.receivable), 'up', 'owed to people')
    h += card('Money owed', L.rupees(t.payable), 'down', 'owed by people')
    h += card(
      'Discrepancy',
      L.signed(t.discrepancy),
      t.discrepancy === 0 ? 'flat' : 'warn',
      t.discrepancy === 0 ? 'the books agree' : 'the two sides do not match'
    )
    h += '</section>'

    h += '<section class="actions">'
    h += '<button class="primary" data-a="plan">Suggest payment plan</button>'
    h += '<button data-a="payment">Record a payment</button>'
    h += '</section>'

    h += '<section class="panel"><table class="people"><tbody>'
    L.sortEntries(S.entries).forEach(function (e) {
      var cls = e.amount > 0 ? 'up' : e.amount < 0 ? 'down' : 'flat'
      h += '<tr><td class="name">' + esc(e.name) + '</td>'
      h += '<td class="amt ' + cls + '">' + L.signed(e.amount) + '</td></tr>'
    })
    h += '</tbody></table>'
    h += '<p class="note">Read only. Balances move by recording a payment, settling a plan, or importing a list.</p>'
    h += '</section>'

    h += renderSavedPlan()
    return h
  }

  function card(label, value, tone, sub) {
    return (
      '<div class="card ' + tone + '"><span class="label">' + label + '</span>' +
      '<span class="value">' + value + '</span>' +
      '<span class="sub">' + sub + '</span></div>'
    )
  }

  function renderSavedPlan() {
    if (!S.plan) return ''
    var plan = S.plan
    var open = plan.lines.filter(function (l) { return !l.settled })
    var done = plan.lines.length - open.length
    var stale = planStale()

    var h = '<section class="panel plan">'
    h += '<div class="plan-head"><h2>Saved payment plan</h2>'
    h += '<span class="when">' + esc(when(plan.createdAt)) + '</span></div>'

    h += '<p class="note">'
    h += plan.lines.length + ' transaction' + (plan.lines.length === 1 ? '' : 's')
    h += plan.exact ? ', the fewest possible' : ', close to the fewest possible'
    if (done) h += ' · ' + done + ' already paid'
    h += '</p>'

    if (stale) {
      h += '<p class="warn-box">The ledger has changed since this plan was made, so the ' +
        'amounts below may no longer be right. Generate a new one.</p>'
    }

    h += '<ul class="lines">'
    plan.lines.forEach(function (line) {
      h += '<li class="' + (line.settled ? 'settled' : '') + '">'
      h += '<span class="who"><b>' + esc(line.from) + '</b> pays <b>' + esc(line.to) + '</b></span>'
      h += '<span class="amt">' + L.rupees(line.amount) + '</span>'
      h += line.settled
        ? '<span class="tick">paid</span>'
        : '<button class="tiny" data-a="settle-line" data-v="' + line.id + '">Mark paid</button>'
      h += '</li>'
    })
    h += '</ul>'

    if (plan.shortfalls && plan.shortfalls.length) {
      h += '<p class="note">Still short afterwards: '
      h += plan.shortfalls.map(function (s) {
        return esc(s.name) + ' ' + L.rupees(s.amount)
      }).join(' · ')
      h += '</p>'
    }

    h += '<div class="plan-actions">'
    h += '<button class="primary" data-a="plan-clear"' + (open.length ? '' : ' disabled') + '>'
    h += 'Clear — settle ' + (open.length || 'all') + ' remaining</button>'
    h += '<button class="danger" data-a="plan-delete">Delete</button>'
    h += '</div>'
    h += '</section>'
    return h
  }

  // ── render: modals ────────────────────────────────────────────────────────

  function renderModal() {
    if (!ui.modal) return ''
    var body =
      ui.modal === 'export' ? modalExport()
        : ui.modal === 'import' ? modalImport()
          : ui.modal === 'payment' ? modalPayment()
            : ui.modal === 'plan' ? modalPlan()
              : ''
    return '<div class="scrim" data-a="close"></div><div class="sheet" role="dialog">' + body + '</div>'
  }

  function modalHead(title, sub) {
    return (
      '<div class="sheet-head"><div><h2>' + title + '</h2>' +
      (sub ? '<p class="note">' + sub + '</p>' : '') +
      '</div><button class="ghost" data-a="close">Close</button></div>'
    )
  }

  function modalExport() {
    var text = L.formatLedger(S.entries)
    var h = modalHead('Export', 'The whole ledger, in the format Import reads back.')
    h += '<textarea id="export-text" readonly rows="16" spellcheck="false">' + esc(text) + '</textarea>'
    h += '<div class="row">'
    h += '<button class="primary" data-a="copy">Copy</button>'
    h += '<button data-a="download">Download .txt</button>'
    h += '</div>'
    return h
  }

  function modalImport() {
    var h = modalHead('Import', 'One person per line, then the discrepancy. This replaces the whole ledger.')
    h += '<textarea id="import-text" rows="12" spellcheck="false" placeholder="Ana 1092&#10;Ben 1021&#10;Nia -1515&#10;Discrepancy = 0">' + esc(ui.importText) + '</textarea>'

    var p = ui.importPreview
    if (p) {
      h += '<div class="preview">'
      h += '<p><b>' + p.entries.length + '</b> ' + (p.entries.length === 1 ? 'person' : 'people') +
        ' read · discrepancy <b>' + L.signed(p.total) + '</b></p>'

      if (p.stated !== null && !p.statedOk) {
        h += '<p class="bad">The list says the discrepancy is ' + L.signed(p.stated) +
          ', but the names add up to ' + L.signed(p.total) + '. The names win.</p>'
      }
      if (p.errors.length) {
        h += '<p class="bad">' + p.errors.length + ' line' + (p.errors.length === 1 ? '' : 's') +
          ' skipped:</p><ul class="errors">'
        p.errors.slice(0, 6).forEach(function (e) {
          h += '<li>line ' + e.line + ': ' + esc(e.text.slice(0, 40)) + ' — ' + e.reason + '</li>'
        })
        if (p.errors.length > 6) h += '<li>…and ' + (p.errors.length - 6) + ' more</li>'
        h += '</ul>'
      }
      if (S.plan) h += '<p class="bad">The saved payment plan will be deleted.</p>'
      h += '</div>'
    }

    if (ui.error) h += '<p class="bad">' + esc(ui.error) + '</p>'

    h += '<div class="row">'
    h += '<button data-a="import-check">Check</button>'
    h += '<button class="primary" data-a="import-commit"' +
      (p && p.entries.length ? '' : ' disabled') + '>Replace ledger</button>'
    h += '</div>'
    return h
  }

  function modalPayment() {
    var people = names()
    var options = function (id) {
      return people.map(function (n) {
        return '<option value="' + esc(n) + '">' + esc(n) + '</option>'
      }).join('')
    }

    var h = modalHead('Record a payment', 'Cash has actually changed hands. Both balances move; the discrepancy does not.')
    h += '<label class="field"><span>Sender — the one handing over money</span>'
    h += '<select id="pay-from">' + options() + '</select></label>'
    h += '<label class="field"><span>Receiver</span>'
    h += '<select id="pay-to">' + options() + '</select></label>'
    h += '<label class="field"><span>Amount</span>'
    h += '<input id="pay-amount" type="number" inputmode="numeric" step="1" min="1" placeholder="0" /></label>'

    if (ui.error) h += '<p class="bad">' + esc(ui.error) + '</p>'

    h += '<div class="row"><button class="primary" data-a="pay-commit">Record payment</button></div>'
    return h
  }

  function modalPlan() {
    return ui.step === 1 ? planStep1() : ui.step === 2 ? planStep2() : planStep3()
  }

  function planStep1() {
    var debtors = L.splitSides(S.entries).debtors
    var h = modalHead('Who is paying?', 'Step 1 of 3 — only people who owe money can pay.')

    if (!debtors.length) {
      h += '<p class="note">Nobody owes anything. There is nothing to settle.</p>'
      return h
    }

    var total = 0
    h += '<ul class="picks">'
    debtors.forEach(function (d) {
      var on = !!ui.payers[L.key(d.name)]
      if (on) total += d.amount
      h += '<li><label><input type="checkbox" data-pick="' + esc(d.name) + '"' + (on ? ' checked' : '') + ' />'
      h += '<span class="who">' + esc(d.name) + '</span>'
      h += '<span class="amt down">' + L.rupees(d.amount) + '</span></label></li>'
    })
    h += '</ul>'

    h += '<p class="note"><button class="tiny" data-a="pick-all">Everyone</button> '
    h += '<button class="tiny" data-a="pick-none">Nobody</button></p>'
    h += '<div class="running">Paying <b id="pick-total">' + L.rupees(total) + '</b></div>'

    if (ui.error) h += '<p class="bad">' + esc(ui.error) + '</p>'
    h += '<div class="row"><button class="primary" data-a="plan-next">Next</button></div>'
    return h
  }

  function planStep2() {
    var creditors = L.splitSides(S.entries).creditors
    var chosen = ui.priority.slice()

    var h = modalHead(
      'Anyone to be paid first?',
      'Step 2 of 3 — optional. Whoever you name here is paid in full, in this order. Everything left over is spread automatically.'
    )

    if (chosen.length) {
      h += '<ol class="priority">'
      chosen.forEach(function (name, i) {
        h += '<li><span class="rank">' + (i + 1) + '</span><span class="who">' + esc(name) + '</span>'
        h += '<span class="grow"></span>'
        h += '<button class="tiny" data-a="pri-up" data-v="' + i + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>'
        h += '<button class="tiny" data-a="pri-down" data-v="' + i + '"' + (i === chosen.length - 1 ? ' disabled' : '') + '>↓</button>'
        h += '<button class="tiny" data-a="pri-remove" data-v="' + i + '">×</button></li>'
      })
      h += '</ol>'
    }

    var rest = creditors.filter(function (c) {
      return chosen.indexOf(c.name) === -1
    })
    if (rest.length) {
      h += '<p class="note">Add to the priority list:</p><ul class="picks">'
      rest.forEach(function (c) {
        h += '<li><button class="rowbtn" data-a="pri-add" data-v="' + esc(c.name) + '">'
        h += '<span class="who">' + esc(c.name) + '</span>'
        h += '<span class="amt up">' + L.rupees(c.amount) + '</span></button></li>'
      })
      h += '</ul>'
    }

    if (ui.error) h += '<p class="bad">' + esc(ui.error) + '</p>'
    h += '<div class="row"><button data-a="plan-back">Back</button>'
    h += '<button class="primary" data-a="plan-generate">Generate plan</button></div>'
    return h
  }

  function planStep3() {
    var plan = ui.draft
    var h = modalHead(
      'The plan',
      plan.lines.length + ' transaction' + (plan.lines.length === 1 ? '' : 's') +
        (plan.exact ? ' — the fewest possible.' : ' — close to the fewest possible (too many people for an exact answer).')
    )

    h += '<ul class="lines">'
    plan.lines.forEach(function (line) {
      h += '<li><span class="who"><b>' + esc(line.from) + '</b> pays <b>' + esc(line.to) + '</b></span>'
      h += '<span class="amt">' + L.rupees(line.amount) + '</span></li>'
    })
    h += '</ul>'

    if (plan.priority.length) {
      h += '<p class="note">Paid first: ' + plan.priority.map(esc).join(' → ') + '</p>'
    }
    if (plan.shortfalls.length) {
      h += '<p class="note">Not enough to go round. Still owed afterwards: '
      h += plan.shortfalls.map(function (s) {
        return esc(s.name) + ' ' + L.rupees(s.amount) + ' of ' + L.rupees(s.of)
      }).join(' · ')
      h += '</p>'
    }
    if (plan.unpaid.length) {
      h += '<p class="note">Nobody to pay it to, so this stays owed: '
      h += plan.unpaid.map(function (u) {
        return esc(u.name) + ' ' + L.rupees(u.amount)
      }).join(' · ')
      h += '</p>'
    }

    h += '<details><summary>The ledger once it is all paid</summary>'
    h += '<textarea readonly rows="10" spellcheck="false">' +
      esc(L.formatLedger(L.previewPlan(S.entries, plan.lines))) + '</textarea></details>'

    h += '<div class="row"><button data-a="plan-back2">Back</button>'
    h += '<button class="primary" data-a="plan-save">Save plan</button></div>'
    return h
  }

  // ── actions ───────────────────────────────────────────────────────────────

  function close() {
    ui.modal = null
    ui.error = ''
    ui.importText = ''
    ui.importPreview = null
    ui.draft = null
    render()
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { flash('Copied') }, fallback)
    } else fallback()

    function fallback() {
      var area = document.getElementById('export-text')
      if (!area) return
      area.focus()
      area.select()
      try {
        document.execCommand('copy')
        flash('Copied')
      } catch (e) {
        flash('Select the text and copy it')
      }
    }
  }

  function download(text) {
    var blob = new Blob([text], { type: 'text/plain' })
    var url = URL.createObjectURL(blob)
    var a = document.createElement('a')
    a.href = url
    a.download = 'ledger.txt'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  }

  function recordPayment(from, to, amount) {
    var result = L.applyPayment(S.entries, from, to, amount)
    if (!result.ok) return result

    S.entries = result.entries

    // If this payment is exactly a line of the saved plan, tick that line off
    // rather than leaving it looking outstanding.
    if (S.plan) {
      for (var i = 0; i < S.plan.lines.length; i++) {
        var line = S.plan.lines[i]
        if (
          !line.settled &&
          L.key(line.from) === L.key(from) &&
          L.key(line.to) === L.key(to) &&
          line.amount === amount
        ) {
          line.settled = true
          break
        }
      }
    }
    return result
  }

  function act(a, v) {
    switch (a) {
      case 'tab':
        ui.tab = v
        render()
        break

      case 'close':
        close()
        break

      case 'export':
        ui.modal = 'export'
        render()
        break

      case 'copy':
        copyText(L.formatLedger(S.entries))
        break

      case 'download':
        download(L.formatLedger(S.entries))
        break

      case 'import':
        ui.modal = 'import'
        ui.importText = ''
        ui.importPreview = null
        ui.error = ''
        render()
        break

      case 'import-check': {
        ui.importText = document.getElementById('import-text').value
        var checked = L.parseLedger(ui.importText)
        ui.importPreview = checked
        ui.error = checked.entries.length ? '' : 'Nothing readable in there.'
        render()
        break
      }

      case 'import-commit': {
        var preview = ui.importPreview
        if (!preview || !preview.entries.length) break
        if (!confirm(
          'Replace the whole ledger with these ' + preview.entries.length + ' people?' +
          (S.plan ? '\n\nThe saved payment plan will be deleted.' : '')
        )) break
        S.entries = preview.entries
        S.plan = null
        close()
        flash('Ledger replaced')
        break
      }

      case 'payment':
        ui.modal = 'payment'
        ui.error = ''
        render()
        break

      case 'pay-commit': {
        var from = document.getElementById('pay-from').value
        var to = document.getElementById('pay-to').value
        var parsed = L.parseAmount(document.getElementById('pay-amount').value)

        if (!parsed.ok) {
          ui.error = parsed.reason === 'decimal' ? 'Whole rupees only.' : 'Enter an amount.'
          render()
          break
        }
        var done = recordPayment(from, to, parsed.value)
        if (!done.ok) {
          ui.error = done.reason
          render()
          break
        }
        close()
        flash(from + ' paid ' + to + ' ' + L.rupees(parsed.value))
        break
      }

      case 'plan':
        ui.modal = 'plan'
        ui.step = 1
        ui.payers = {}
        ui.priority = []
        ui.draft = null
        ui.error = ''
        render()
        break

      case 'pick-all': {
        L.splitSides(S.entries).debtors.forEach(function (d) { ui.payers[L.key(d.name)] = true })
        render()
        break
      }

      case 'pick-none':
        ui.payers = {}
        render()
        break

      case 'plan-next': {
        var picked = L.splitSides(S.entries).debtors.filter(function (d) {
          return ui.payers[L.key(d.name)]
        })
        if (!picked.length) {
          ui.error = 'Pick at least one person to pay.'
          render()
          break
        }
        ui.error = ''
        ui.step = 2
        render()
        break
      }

      case 'plan-back':
        ui.step = 1
        ui.error = ''
        render()
        break

      case 'pri-add':
        if (ui.priority.indexOf(v) === -1) ui.priority.push(v)
        render()
        break

      case 'pri-remove':
        ui.priority.splice(parseInt(v, 10), 1)
        render()
        break

      case 'pri-up': {
        var i = parseInt(v, 10)
        var moved = ui.priority.splice(i, 1)[0]
        ui.priority.splice(i - 1, 0, moved)
        render()
        break
      }

      case 'pri-down': {
        var j = parseInt(v, 10)
        var shifted = ui.priority.splice(j, 1)[0]
        ui.priority.splice(j + 1, 0, shifted)
        render()
        break
      }

      case 'plan-generate': {
        var payerNames = L.splitSides(S.entries).debtors
          .filter(function (d) { return ui.payers[L.key(d.name)] })
          .map(function (d) { return d.name })

        var generated = L.generatePlan(S.entries, payerNames, ui.priority)
        if (!generated.ok) {
          ui.error = generated.reason
          render()
          break
        }
        if (!generated.lines.length) {
          ui.error = 'That produces no transfers.'
          render()
          break
        }
        ui.draft = generated
        ui.step = 3
        ui.error = ''
        render()
        break
      }

      case 'plan-back2':
        ui.step = 2
        render()
        break

      case 'plan-save': {
        if (S.plan && S.plan.lines.some(function (l) { return l.settled })) {
          if (!confirm('The saved plan has lines already marked paid. Replace it?')) break
        }
        var seq = 0
        S.plan = {
          createdAt: new Date().toISOString(),
          basis: L.formatLedger(S.entries),
          exact: ui.draft.exact,
          priority: ui.draft.priority,
          payers: ui.draft.payers,
          shortfalls: ui.draft.shortfalls,
          lines: ui.draft.lines.map(function (line) {
            return {
              id: 'l' + seq++,
              from: line.from,
              to: line.to,
              amount: line.amount,
              settled: false,
            }
          }),
        }
        close()
        flash('Plan saved')
        break
      }

      case 'settle-line': {
        var target = null
        S.plan.lines.forEach(function (l) { if (l.id === v) target = l })
        if (!target || target.settled) break
        if (!confirm(target.from + ' paid ' + target.to + ' ' + L.rupees(target.amount) + '?')) break

        var applied = recordPayment(target.from, target.to, target.amount)
        if (!applied.ok) { flash(applied.reason); break }
        target.settled = true

        if (S.plan.lines.every(function (l) { return l.settled })) {
          S.plan = null
          render()
          flash('Plan settled in full')
          break
        }
        render()
        break
      }

      case 'plan-clear': {
        var open = S.plan.lines.filter(function (l) { return !l.settled })
        if (!open.length) break
        var sum = open.reduce(function (t, l) { return t + l.amount }, 0)
        if (!confirm(
          'Settle the remaining ' + open.length + ' transaction' + (open.length === 1 ? '' : 's') +
          ' (' + L.rupees(sum) + ') and clear the plan?\n\nThis moves the balances.'
        )) break

        var failures = 0
        open.forEach(function (line) {
          var res = recordPayment(line.from, line.to, line.amount)
          if (res.ok) line.settled = true
          else failures++
        })
        if (failures) { flash(failures + ' line(s) could not be applied'); render(); break }
        S.plan = null
        render()
        flash('Plan settled and cleared')
        break
      }

      case 'plan-delete': {
        if (!confirm('Delete this plan? The ledger is left exactly as it is.')) break
        S.plan = null
        render()
        flash('Plan deleted')
        break
      }
    }
  }

  // ── wiring ────────────────────────────────────────────────────────────────

  document.addEventListener('click', function (event) {
    var el = event.target.closest ? event.target.closest('[data-a]') : null
    if (!el) return
    if (el.disabled) return
    event.preventDefault()
    act(el.getAttribute('data-a'), el.getAttribute('data-v'))
  })

  // Payer checkboxes update the running total in place. A full re-render here
  // would be simpler but would fight the browser over the checkbox itself.
  document.addEventListener('change', function (event) {
    var box = event.target
    if (!box.hasAttribute || !box.hasAttribute('data-pick')) return
    ui.payers[L.key(box.getAttribute('data-pick'))] = box.checked

    var total = L.splitSides(S.entries).debtors.reduce(function (t, d) {
      return t + (ui.payers[L.key(d.name)] ? d.amount : 0)
    }, 0)
    var out = document.getElementById('pick-total')
    if (out) out.textContent = L.rupees(total)
  })

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && ui.modal) close()
  })

  var stored = load()
  S.entries = stored.entries
  S.plan = stored.plan
  render()
})()
