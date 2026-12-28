# Chart of accounts

The **chart of accounts** is the list of headings your money is sorted under,
such as your bank account, sales and rent. Each account has a code, a name and a
type. You bring the list in as a CSV file, a plain table that a spreadsheet can
save.

## Make the file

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
themselves, for [opening balances](opening-balances.md).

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
   account.
3. Press **Save**. Nothing is saved before that.

An account whose line comes from what it is, such as a bank account or GST,
says **By its use** and needs nothing from you. So add your
[bank accounts](bank-accounts.md) first. If the general line for its type was
chosen for an account that then becomes a bank account, or is given a use such
as GST, that choice is taken off and the use decides. Any other line you chose
stays.

## Changing it later

Import a file again. A new code is added, and a code you already have takes the
new name. Accounts that are not in the file stay. The type of an account cannot
change.
