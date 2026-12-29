# AI assistants

You can let an AI assistant read your books, so that you can ask it about them.
You can also let it prepare how bank lines are coded. It cannot book or change
anything itself.

**What an assistant reads leaves your server.** It goes to whoever runs the
assistant, and their terms apply to it.

This is off unless the person who runs the server has turned it on. You also
need your own [authenticator](authenticator.md).

## Connect one

1. Open **Settings**, then **Assistants**. The page shows the address to give
   your assistant.
2. In the assistant, add that address as a connector that signs in. Where to do
   that depends on the assistant.
3. The assistant opens a page of your accounting server. Sign in if it asks you
   to.
4. Check what the page says about who is asking. An assistant chooses its own
   name, so look at where the name comes from and where the answer goes.
5. Tick what it may do, type the code from your authenticator app and press
   **Allow**. **Cancel** allows nothing.

Continue only if you started this yourself just now. If the page appears when
you did not, press **Cancel**.

The page keeps a request for 10 minutes. After that, start again from the
assistant.

## What it may do

| Tick | What the assistant can do | To begin with |
|---|---|---|
| Reports and the chart of accounts | Read profit and loss, balance sheet, trial balance, the accounts, the dates and amounts on each account without their text, bookings the books did not take, and the year marked final. | Ticked |
| Bank lines and the text on invoices and bills | Read bank accounts and their lines, and the descriptions, names and notes behind each amount. | Not ticked |
| Prepare bookings for you to confirm | Propose how a bank line that is still to be coded is coded, with the open invoices and bills and the GST codes. Or propose one booking for money moved between your own accounts in two currencies. Needs the second tick. | Not ticked |

To change what an assistant may do, end that connection and connect again. One
you allowed before the third tick existed does not have it.

A connection keeps what its ticks meant when you allowed it. When a later
version adds something to a tick you gave, **Assistants** says what the
assistant can now also read or do. It gets that only after you press **See and
allow**, type the code and press **Allow**. The connection ends on the same
day as before. **Cancel** leaves it as it was. A new tick is not added this
way: connect again.

Think before you tick the second one. Other people wrote much of that text. It
can name people and bank accounts, and it can hold instructions written to
steer an assistant.

## Confirm what it prepared

1. Open **Bank**, then **Waiting for you**. Each entry shows the bank line, what
   would be booked to each account and as tax, and which assistant prepared it.
   Money moved between your own accounts in two currencies shows both lines, what
   left and what arrived, and the rate.
2. Check it. Then press **Confirm and book**, or **Reject**. If the books are
   closed on the line's date, the entry says so, and the button reads **Confirm
   and book on** the first open day. See [a date the books are closed
   for](journals.md#a-date-the-books-are-closed-for).

You see only what was prepared over your own connections. Nothing is booked
before you press **Confirm and book**. If the books changed since it was
prepared, the page says so and you can only reject it. A proposal you leave
alone goes away after 7 days.

## End it

Open **Settings**, then **Assistants**, and press **End** beside the assistant.
It can read nothing more from then on, and what it prepared and you have not
confirmed is removed. What it has already read stays with it.

A connection also ends by itself after 90 days, or after 30 days without use.
You can have five at a time.
