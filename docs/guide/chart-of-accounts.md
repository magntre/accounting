# Chart of accounts

The **chart of accounts** is the list of headings your money is sorted under,
such as your bank account, sales and rent. Each account has a code, a name and a
type. New books can start with a ready-made chart. You can also add accounts one
at a time, or bring a list in as a CSV file, a plain table that a spreadsheet can
save.

## Start with a ready-made chart

For a small business in New Zealand whose books have no accounts yet.

1. Open **Settings**, then **Chart of accounts**.
2. Under **Start with a ready-made chart**, press **Self-employed** or
   **Company**. The accounts are listed. Nothing is added yet.
3. Press **Add these accounts** above the list. The button says how many there
   are.
4. [Add your bank account](bank-accounts.md), and choose **Business bank
   account** for it.

The accounts come with their report lines, and those the books use for GST and
for money owed to and by you are already chosen. You can rename any of them and
add your own.

## Bring the chart from your old system

Save its chart of accounts as **CSV UTF-8** and choose it under **Chart file
(CSV)**, as [below](#import-it). The page asks which row has the headings, which
columns are the code, the name and the type, and what each type word in the file
is here. Common words such as **Revenue** or **Overheads** are filled in: look at them
before you go on. Choose **Leave these rows out** for rows that are not accounts.
A meaning you choose is kept for the next file on the same page, but leaving
rows out is asked again.
The page shows every account as it reads it. The file is read in your browser,
and only the code, name and type of each account are sent. A file the page
cannot read is not sent.

## Make the file yourself

The first row must be `code,name,type`, and each row after it is one account:

```
code,name,type
100,Everyday account,asset
200,GST,liability
300,Owner funds,equity
400,Sales,income
500,Rent,expense
```

- A **code** is 1 to 20 characters: the letters A to Z, digits, dots and hyphens.
  Each code is used once.
- A **name** is up to 100 characters.
- A **type** is one of these:
  - `asset`: what the business has, such as money in the bank.
  - `liability`: what it owes, such as a loan or GST to pay.
  - `equity`: what the owners have put in or left in the business.
  - `income`: what it earns.
  - `expense`: what it spends to earn that.

Save it as **CSV UTF-8**. A file can hold up to 500 accounts. Empty rows,
including those a spreadsheet saves as `,,`, are skipped.

## Import it

1. Open **Settings**, then **Chart of accounts**.
2. If the file chooser is not showing, press **Import a chart**.
3. Choose your file under **Chart file (CSV)**.
4. Press **Check file**. Nothing changes yet. The page says how many accounts are
   new, renamed or unchanged, or which rows have a mistake.
5. Press the **Import** button. If the page says nothing would change, there is
   no button and nothing to do.

The list also shows an account called **Opening balances**. The books add it
themselves, for [opening balances](opening-balances.md). It is counted in
owners' equity and needs no report line.

## Give each account its report line

A **report line** is where an account is counted in the profit and loss or the
balance sheet, and so which box of the IR10 it fills. An account with no line
chosen is counted in a general one, such as **Other expenses**, and the figures
can be in the wrong box until you choose. Do this once after importing a chart,
and again for accounts you add.

1. Open **Settings**, then **Report lines**. Accounts with no line are listed
   first.
2. Choose a line for each account, also where the general line it is counted in
   is right. Where the account's name points to a line, a **Use** button picks
   that one. Elsewhere a **Keep** button picks the line it is counted in now.
   After either, the cursor moves to the next account, so you can go down the
   list with **Enter**. For another line, choose it in the list beside the
   account. An account you added whose line was only proposed from its name
   says **Taken from its name**: press **Keep it** if that is right.
3. Press **Save**. Nothing is saved before that.

An account whose line comes from what it is, such as a bank account or GST,
says **By its use** and needs nothing from you. So add your
[bank accounts](bank-accounts.md) first. If the general line for its type was
chosen for an account that then becomes a bank account, or is given a use such
as GST, that choice is taken off and the use decides. Any other line you chose
stays.

## Changing it later

Import a file again. A new code is added, and a code you already have takes the
new name. Accounts that are not in the file stay. A file cannot change
the type of an account.

## Add one account

1. On **Settings**, **Chart of accounts**, press **Add an account**.
2. Give the name, the type and a code no other account has.
3. Look at **Report line**. A line is proposed where the name points to one.
4. Press **Add account**.

## Rename an account

1. Press **Rename** beside the account.
2. Change the name and press **Save**.

The type can be changed in the same place while the account is not used and
nothing is booked on it. A new type drops the report line you chose for it.

## Stop using an account

A chart brought in from another system often has accounts nobody uses any more.
You can take them out of the lists where an account is picked. Nothing is
deleted.

1. Open **Settings**, then **Chart of accounts**.
2. Press **Stop using** beside the account. If it has a balance, the question
   says how much.
3. Press **Stop using** again.

The account moves under the closed heading **accounts not in use**, below the
others. It is offered in no list, and takes no new entry from the screens, an
assistant or a file. It stays in the reports and lists where it has figures, and
what is already in the books stays as it is. A credit note, or an undo, of
something booked to it is still booked to it, and so is an invoice, bill or
credit note entered before, if the books refused it and you book it again.

The page says why an account stays in use. Change that first:

- the books need it for something, such as sales or GST. While nothing is
  booked to it, you can choose another account under **Accounts the books need**;
- it is a bank account, or money from a payment gateway is booked to it;
- pay runs book to it: choose another account on **Settings**, **Payroll
  accounts**;
- a repeating bill names it;
- a bill or an invoice not yet approved names it;
- a typed [year-end line](reports.md) names it: remove the line.

**Use again** takes an account back. Importing a chart does not: the page says
how many accounts in the file are not in use.
