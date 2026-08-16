# Ledger

A ledger for money between friends. One page, no build step, no dependencies,
no server — six files that a browser opens directly.

## First run

It starts empty, on purpose. No balances are baked into this repo — paste your
list into **Import** once and it lives in your browser from then on, not here.

## Running it

**Locally:** double-click `index.html`.

**On GitHub Pages:** Settings → Pages → Deploy from branch → `main` / root.
Every path is relative, so it works from `username.github.io/ledger/` with no
configuration.

**Checking the maths:** open `tests.html` in a browser, or run `node tests.js`
in a terminal. Same 192 assertions either way.

## The sign convention

```
amount > 0   they are owed money   (money to be paid to them)
amount < 0   they owe money
```

Every balance added together is the **discrepancy**, and it should be zero. If
it isn't, somebody's number is wrong.

## The ledger is read only

Nothing on the page edits a balance directly. Exactly four things move a
number, and all four are symmetrical — one person's gain is another's loss, so
the discrepancy can never drift on its own:

1. **Import** — replaces the whole ledger with a pasted list
2. **Record a payment** — sender, receiver, amount
3. **Settling a plan line** — a payment with the fields already filled in
4. **Adding a poker night** — which is only allowed once that night sums to zero

## Import / export

One person per line, then the checksum:

```
Ana 1092
Ben 1021
Nia -1515
Discrepancy = 0
```

Export writes exactly that, to the clipboard or a `.txt`. Import reads it back
and shows how many people it found and what they add up to **before** anything
is committed. Bad lines are listed and skipped rather than failing silently.

The `Discrepancy` line is a checksum, not a person. If it disagrees with what
the names add up to, the import says so — and the names win.

It also tolerates `₹`, thousands commas, colons, tabs, `#` comments and
multi-word names, and adds up anyone listed twice.

**Import replaces the whole ledger** and deletes the saved plan. A half-merged
import would be worse than a clean slate.

## Suggest payment plan

1. **Who is paying** — only people who currently owe money can be picked.
2. **Who is paid first** — optional. Anyone named here is paid in full, in the
   order given, until the money runs out. Everything left over is spread
   automatically.
3. **The plan** — the transfers, plus the ledger as it will stand once they're
   all paid.

Saved plans sit at the bottom of the ledger. Lines are ticked off one at a time
with **Mark paid**, or all at once with **Clear**; **Delete** throws the plan
away and leaves the ledger alone. Recording a payment by hand that matches a
line ticks that line off too. If the ledger moves for any other reason the plan
is marked stale, because its amounts are no longer trustworthy.

Only one plan is kept at a time.

### The fewest transactions

The plan always uses the smallest number of transfers that will do the job.

Once the priority order fixes *how much* each person receives, the smallest
number of transfers is

```
people − (largest number of disjoint groups that each add up to zero)
```

because a group of *m* people with no zero-sum group inside it needs exactly
*m − 1* transfers and never fewer. `minimalTransfers` maximises that group
count with a DP over subsets, then settles inside each group.

Two smaller decisions feed it. When the money doesn't stretch to everyone, the
*fewest* people absorb the remainder rather than it being spread thinly — and
among equally small sets, one that fits exactly is preferred so nobody is left
part-paid. Both keep the transfer count down.

Above 18 people in a single plan the exact search is skipped for a greedy pass,
and the screen says "close to the fewest possible" instead.

`tests.js` checks the solver against an independent brute-force search on 400
random ledgers, because "the fewest possible" is the one claim on screen a
reader cannot check by eye.

## Poker tab

A night at the table. The buy-in defaults to ₹100 and can be changed until the
first player sits down, after which it locks — a buy-in that moved halfway
through the night would make every earlier number a lie.

Players are picked **from the ledger**, which is the point: a list to choose
from is what stops the same person being entered twice under two spellings.
Someone genuinely new gets their own section, and joins the ledger when the
night does. Typing a name that already exists quietly seats the ledger's
spelling instead of making a second person.

Everyone starts one buy-in down. **+** and **−** add and return buy-ins, each
one worth the buy-in value — that is what runs the tally while the game is on.

**−** keeps going past zero. A negative buy-in is chips handed back rather than
taken, for when there are none left to give one out with, and it is how someone
goes up on the counter alone: −1 buy-in is that person up ₹100.

**Cash out** is the result itself, not a chip count. `-80` means 80 down, full
stop, whatever was bought in along the way; it *replaces* the buy-in tally
rather than being counted against it. It is the number people say out loud at
the end of a night, so it is the number they type.

**±** flips it between up and down. A phone's number pad has no minus key, so
the sign gets a button of its own rather than depending on the keyboard having
one — type the amount, then press ± if it was a loss.

```
no cash-out yet    net = −(buy-ins × buy-in)
cash-out entered   net = the cash-out
```

Below the table: what the winners are up, what the losers are down, and the
**discrepancy** between them.

- **Balance** closes that gap by moving only the people who are up, in
  proportion to how much they are up. Whole rupees, with the odd leftover
  rupee going to the largest fraction rather than being spread as paise.
  Buy-ins are never touched — they are the number everyone watched being
  counted, so a mismatch belongs on the cash-out side. More won than lost and
  the winners come down; more lost than won and they go up. It cannot push a
  winner below zero, because the excess can never exceed what the winners hold
  between them.
- **Add to ledger** folds the night in — winners' balances rise, losers' fall,
  anyone new is appended. It is only enabled at a discrepancy of zero, which is
  what stops a miscounted night from quietly corrupting the ledger. The table
  is cleared afterwards.

### Handing the table over

**Export** and **Import** in the header act on whichever tab you are looking
at, so the table travels the same way the ledger does. Whoever is keeping score
exports it, sends the text on, and the next person imports it and carries the
night — which matters, because a session lives in one browser and that browser
can leave early.

```
Buy-in = 100
Ana 3 -80
Ben -1 -
Cal 1 -
Discrepancy = -80
```

Three fields per player: name, buy-ins, cash-out. `-` means they haven't
settled yet. Export always writes all three, which is what keeps a multi-word
name — or one ending in a number — unambiguous: the name is everything except
the last two fields.

The two formats are not interchangeable and neither will accept the other. A
session pasted into the ledger would arrive as a person called "Buy-in =" and a
set of names with buy-in counts stuck on the end, so that import is refused
outright rather than half-understood.

## Data

The browser remembers where you left off, in `localStorage`. That is the only
storage — it is a totalling tool, not a system of record. **Export** hands you
the numbers as text whenever you want them.

## Files

| File | What it is |
| --- | --- |
| `ledger.js` | All the money logic — parsing, totals, the solver, sessions. No DOM. |
| `app.js` | State, rendering, persistence. |
| `index.html` | The shell. |
| `styles.css` | Mobile first; the desktop rules are one media query at the bottom. |
| `tests.js` | 192 assertions. Runs in node or the browser. |
| `tests.html` | The same assertions, rendered. |

## Adding a tab later

`app.js` renders two tabs. A third is a `<button>` in the `.tabs` nav and a
branch in `render()` — each tab is one render function, `renderLedger()` and
`renderPoker()`.
