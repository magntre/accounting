# Payroll

Magntre Payroll is separate from the accounting part: it has its own address,
its own users and its own sign-in. It runs without accounting.

**It is not released yet.** So far its pages keep people, hours and leave and
work out pay runs for simple hourly pay.

## Signing in

The person who runs your server adds you as an owner or a clerk and gives you a
one-time code. It works once, and by default only for 30 minutes.

1. Open the address of your payroll server.
2. The first time, type the code in **One-time code (first time only)**.
3. Press the **Sign in with** button for the provider you were added with.
4. Sign in at the provider. It brings you back to Payroll.

After that, leave the code empty.

## People

**People** lists everyone on record with their roles. A clerk sees only codes,
names and roles. An owner can also:

- **Add a person.** Give them a short code of your own, their name and date of
  birth, and say whether they have given their IRD number and their bank
  account. Of each number only the last digits are stored, with a note of where
  you keep the full one.
- **Add a role.** Press the person's name, then type the role and the first day.
- **Change their details.** On the person's page, press **Change name, date of
  birth or numbers**. A date of birth after the start of a role is refused.
- **A date of birth that was wrong.** Where the right one gives a different age
  for a minimum wage or KiwiSaver check on approved pay, the page lists those pay
  runs before anything is saved. Press **Save the new date of birth**, then
  calculate a correction of each, the oldest first. The person's page and each
  run say so until the correction is approved, even where no money changes. A run
  still waiting for approval says to calculate it again.
- **Record the last day.** Press **Record the last day** under the role, give
  the day and why they left. To put it right, press **Correct the last day**: change
  it, or press **They have not left: remove it**. A day that final pay rests on
  cannot be changed.
- **A last day recorded late.** A pay run approved before the last day was
  recorded has no final pay, such as holiday pay owed. While that is so, the
  person's page and the run say it for a run whose period holds the last day or
  ends on it, and for a run of days after it. If the period holds the day,
  calculate a correction of the run. A run not approved yet only has to be
  calculated again.
- **Paid for days after the last day.** Check the day first. A correction of
  that run brings the pay to $0.00 and asks what happened to the money. It is
  refused while hours or leave are still recorded after the last day, and names
  the days. To take such a day off the record, choose “Change” on the Hours or
  Leave page and enter 0 hours, or correct the last day. Taking paid leave off
  gives the balance back. If the last day falls in the period of an earlier run, correct
  that run first, so the final pay is in it. Leave paid or earned after the last
  day is not counted against the final pay.

A person's page says what is still missing before they can be paid. Their tax
and KiwiSaver declaration and pay terms are still added by CSV import, by the
person who runs your server. So are changes to a person's code and to a role or
its first day, until there are pages for them.

## Hours

The first page shows the hours of one week, Monday to Sunday, for everyone
employed in it. **Earlier week** and **Later week** move between weeks.

- **To enter a day**, press **Enter** in that person's column for the day, type
  the ordinary and overtime hours, such as `8`, `7.5` or `7:20`, and press
  **Save**. Hours are kept to the whole minute and nothing is rounded: `7.33`
  hours is not a whole minute, so you are asked for `7:19` or `7:20`.
- **To correct a day**, press **Change**. The new hours replace the old ones and
  wait for approval again. To take a day's hours
  away, save it with both boxes empty. It shows as 0 and is approved like any
  other correction.
- **To approve**, an owner checks the week and presses the **Approve** button
  under it. The button says how many days it approves: those of that week that
  are waiting and that you may approve, up to 500 at a time. While there is
  another owner, you do not approve what you entered.

A day can be entered once it has been worked, inside the person's employment,
and from the day your payroll was switched to this system.

## Leave

**Leave** at the top of the page lists the leave of eight weeks. **Earlier
weeks** and **Later weeks** move between them.

- **To add leave**, press **Add leave**, choose the person, the day, the kind of
  leave and type the hours. Leave may be added ahead of the day. A record is one
  day, and a day holds one kind of leave.
- **To correct leave**, press **Change** on its line. To take it away, save it
  with the hours empty. It shows as 0 hours and waits for approval.
- **To approve**, an owner presses the **Approve** button, as for hours.

Family violence leave is entered and approved by an owner. A clerk sees only
that the day is for an owner to sort out.

## Pay runs

Only an owner sees **Pay runs**. A run works out the pay of everyone paid on one
cycle for one period, from hours that are approved.

1. Press **Calculate a run**, choose the pay cycle, the first day of the period
   and the pay date, and press **Calculate**. The period must have ended.
2. Check the run that opens: each person's payslip, and anyone left out because
   they have no hours. **No hours entered** names anyone with a day their terms
   say they work that has neither hours nor leave, leaving out public holidays
   and days answered under **Would the day have been worked?** as not worked.
   Where their terms set no days, it names anyone with no hours in the period,
   and says which days have leave. If they did work, enter the hours and press
   **Calculate again**. If they did not, tick them.
3. Another owner presses **Approve this run**. If you are the only owner, you
   approve it yourself.

An approved run has **Paid on** and **Filed with Inland Revenue on**. Enter the
day you paid the people, and the day you filed the pay day, and press
**Record**. Neither pays or files anything. **Take back** takes back a date
recorded by mistake; the record of it is kept.

Beside accounting, an approved run can wait there before it is in the books. Its
page then says so, and accounting's **Summary** says if somebody must act.

**Overtime** hours are paid at the overtime rate of the person's terms. Terms
without one make the run refuse overtime, and **Hours** tells an owner so as
soon as such overtime is entered. Paid leave and public holidays not worked are
paid without overtime unless you say the person would have worked it: answer
**Would the day have been worked?** for that day, give the overtime hours, and
calculate the run. Where overtime was worked in the four weeks before such a
day, the run says so under that person's pay, on the screen and not on the
payslip. Where overtime was paid in the four weeks before annual holidays (or in
the last pay period, if that is longer), the usual week they are compared with
is the agreed week or the average of those four weeks, whichever is more. For
someone paid monthly, a run does not work out holidays after recent overtime.

Where a rate changes within the period, each day is paid at the rate dated on or
before it, and annual holidays at the terms of their first day. A change of pay
cycle within a period is not worked out.

A pay run works out public holidays where the terms fix the person's days and
hours. A holiday not worked is paid the usual hours of that day at the ordinary
rate. A holiday worked is paid at time and a half, and earns an alternative
holiday, which the run shows, if it would otherwise have been a working day. For a
person whose days are not fixed, someone has first to confirm whether the day would
have been worked, also when hours were worked on it, and for a day not worked how
many hours it would have had. They can choose average daily pay instead. The law
allows that only where the day's pay cannot be worked out from those hours or
differs within the pay period, and the app leaves that judgement to you.

An owner confirms it under **Leave**, at **Would the day have been worked?**:

1. Choose who and which day, and press **Look up**. The app says what the terms,
   or the last 13 of that weekday, suggest.
2. Choose **Yes** or **No** and say why. Where the answer is yes but the day was
   not actually worked, you can also give the hours it would have had and the
   overtime hours, or tick average daily pay. Overtime cannot go with average
   daily pay, which already counts what was paid. Press **Confirm**.

To change an answer, look the day up again, state the whole answer and press
**Change the answer**.

Average daily pay is the gross earnings of the 52 weeks before the pay period,
divided by the days worked or on paid leave in them. It is taken from the pay
brought over and from approved runs, and is refused while either has a gap.

Sick, bereavement and family violence leave and alternative holidays you have
approved are paid for the days that would otherwise have been worked, which you confirm the
same way for a person whose days are not fixed. A day that would not have been
worked is paid nothing and uses no leave. The payslip calls sick, bereavement and
family violence leave all **Paid leave** and shows no balance. A run is refused
for leave that is more than is left or not yet earned, and for part days, except
sick leave on a day partly worked.

The Act counts sick leave in days; how a part-worked day counts is for employer
and employee to agree. When someone works part of a day and goes home sick, enter
the hours they worked and the sick leave, then answer **Would the day have been
worked?** for that day with **Yes** and choose how the rest is paid:

- **Count it as a day of sick leave.** The hours worked are paid, and the rest up
  to relevant daily pay. One day comes off the balance. It is offered when there
  is a day of sick leave to take.
- **Pay the rest without taking leave.** The same pay, and the balance does not
  change.
- **Leave the rest unpaid.** Only the hours worked are paid. Where the person has
  sick leave to take, it is their entitlement to ask for it, so ask them first.

The hours and overtime asked for on that page are then those of the whole day,
with the ones already worked, not only the rest of it.

The payslip says which was chosen, and so does the Leave page to those who may
approve leave. A run is refused until you have answered.

The app does not count bereavements, so check how many days apply before you
approve the leave. Family violence leave taken before you switched to this app is
not counted either.

**Annual holidays** are paid in the pay of the period only for someone who has
agreed to that, and the agreement and its date have to be on record first.
There is no page for recording it yet. Their terms also have to say how many
days an agreed week is. A run is refused for holidays taken before they are
earned, where the pay of the past year is not all on record, where there is
unpaid leave on record and where the days of the agreed week have changed.

A holiday that runs into the next pay period is worked out from the figures of
its start, and the payslip says the date they are as at. Approve the runs in
order: the earlier one first.

A run that cannot be worked out says why for each person, and one such person
stops the whole run until you fix it or leave that person out. Where a reason
says “This person cannot be paid here yet”, the app cannot work their pay out.
It does not yet work out pay that is not by the hour.

### The anniversary day

Each person's regional anniversary day is a public holiday for them. It follows
`holiday_region` in their terms, the region where they work, so two people in one
run can have different days. The dates are the ones Employment New Zealand
[publishes](https://www.employment.govt.nz/leave-and-holidays/public-holidays/public-holidays-and-anniversary-dates).
Where a region has no single day, or your council keeps another one, the app
still uses the published date. A period in a year with no dates entered is
refused.

### Leaving a person out

To pay everyone else, tick the person under **Leave out of this run** and
calculate again. A note on why is optional. Hours or leave waiting for approval
cannot be left out: approve or correct them. Somebody the old run paid cannot be
left out of its correction either: the page says why, with links to their Hours,
Leave and own page, so that it can be put right.

The run holds no pay for someone left out. **Pay them another way, and file that
pay with Inland Revenue another way too**: they are in neither what the run books
nor what it gives you to file. The run, the list of pay runs and the export keep
saying who was left out. Whoever approves the run ticks each of them by name.

What they were paid instead can be put on record, so that later runs count it.
On the approved run, open **Record what was paid to** under their name. Someone
who may run pay can do this, until a later run has paid the person for the
period.

The page starts with the hours and leave already entered for the period, and
asks about each public holiday in it and about your regional anniversary day.
If they did not work such a day but were paid for it, enter its hours as paid
leave on that date, so that their average daily pay counts it.
Enter the pay before tax by kind, and any other day they worked or had leave.
For pay marked “Other pay” it asks two things:

- **Did their employment agreement require it?** A night allowance written into
  the agreement does; a gift you chose to give does not. Pay it does not require
  is left out of the holiday pay averages.
- **Is it a usual part of their pay?** Commission paid every week is; a one-off
  Christmas bonus is not.

Before you save, the page shows the total and the number of days. Saving books
nothing and files nothing with Inland Revenue. The record can be opened again
and corrected, or taken back if it was made by mistake, and the old figures stay
on record. After it is taken back the app no longer says they were paid another
way, and a correction can pay them. With it on record a correction keeps them
out. Sick, bereavement, family violence and alternative holidays taken in the
period then come off their balances. Annual holidays taken in it still cannot be
counted.

A run for a period that overlaps a recorded one without being the same period
does not pay the person.

Until it is on record the app does not know what they were paid, and counts no
leave taken in that period. Later runs pay them their hours, and
leave at the pay of the day, as usual. They refuse annual holidays, average daily
pay and final pay while these look back over that period, and a final pay whose
tax is worked from a pay older than it. If an annual or alternative holiday was
entered in that period, they also refuse to pay holidays of that kind. Until
the record answers for every public holiday and the regional anniversary day,
they refuse a final pay, and an alternative holiday they cannot otherwise find,
because one may have been earned in it.

A correction of the run works the person out once their records allow it. It
then asks, for each of them, whether they were paid for that period another way,
and cannot be approved until you answer. **No** means this run pays them. **Yes**
means you choose **Calculate again**, and they stay left out with that as the
reason. To change a yes, throw the correction away and make a new one, or, once it is
approved, correct it again: each new correction asks again.

When someone leaves, the run of the period their last day is in works out their
final pay: alternative holidays and annual holidays not taken, public holidays
that fall within those holidays, and 8% of earnings since holidays last came due,
or since they started. These are taxed as a lump sum. Check them before you
approve. Where holidays came due partway through a pay period, its pay counts
towards the 8% in the share of its days from then on. It is not worked out, and
the run says so, where hours or leave are dated after the last day, where there
is unpaid leave on record, where the terms set no working pattern to place the
holidays left, where too few earlier pays are on record, or, for someone paid
monthly with holidays left, where no hours in a day are agreed or overtime was
paid lately.

If hours, leave or a pay rate change after a run is calculated, the run, the
list of pay runs, and the Hours and Leave pages over those days say so, and for
whom. They also name someone added after the run was calculated who has hours or
leave in its period. A change still waiting for approval counts. The note goes when the records are as the run used them
again. It does not watch tax codes, declarations or answers about working days,
so do not rely on it for those.

To work out the change, open the run.

- **A run that is not approved.** Press **Calculate again**. The new run takes its
  place at once.
- **An approved run.** Press **Calculate a correction**, then **Make the
  correction**. The correction is made beside the approved run, which stays in
  force, on the payslips and in the books, until the correction is approved. The
  correction shows for each person what differs. Someone the approved run paid
  who has no hours or leave left in the period is in it with a pay of nothing.
  **Throw this correction away** removes it and leaves the approved run as it was.

If an earlier run of the same pay is marked paid, the correction says so. If one
is marked filed, the correction says to
[amend that filing in myIR](https://www.ird.govt.nz/employing-staff/payday-filing/filing-employment-information-electronically/amend-an-employment-information-return),
with each person’s new figures rather than the differences. A person the return
does not have is added with “Add employee”. One whose pay is now nothing is
removed with “Remove employee: Yes”, unless they keep money they were paid too
much. It stops saying so once the correction has its own date.

**Still to pay** is what to pay a person on top of what the approved run gave
them. **Paid too much** is never taken off a later pay. Before you approve, the
page asks what has happened to that money, for each person it applies to:

| Answer | What the correction then shows as their pay |
|---|---|
| **Not paid out yet** | The lower figures |
| **Paid back** | The lower figures |
| **Has agreed to pay it back** | The lower figures. Agree with the person how |
| **Neither** | The pay as it was, with the hours and leave as corrected |

**Not paid out yet** is not offered while the run being corrected is marked
paid: if that pay has not gone out, take the date off that run first.

With **Paid back** or **Has agreed to pay it back** the books take the lower
figures. If accounting is connected and the higher pay has gone out from the
bank, the account for pay owed to employees then holds what the employee owes
the business. When the repayment arrives, code that bank line to the same
account.

With **Neither**, once the person has left, their page keeps a line saying how
much they were paid for days after their last day, not repaid and with no
agreement. If they later pay it back or agree to, calculate a correction of that
run and answer again.

With **Neither** the money still counts as pay for tax, so PAYE, KiwiSaver and
the books stay as they were paid. The run and the payslip say how much more was
paid than worked out. It counts in full until all of it is paid back. Averages
for holiday and leave pay use the worked-out figure, not the paid one.

**Print payslips** prints one payslip to a page, or saves them as a PDF from the
print window. Hand them out yourself: nothing is sent by email.

Each payslip shows the employer's name. The person who runs your server sets it,
and changes it.

## If it does not work

These are about signing in.

| The page says | What to do |
|---|---|
| That one-time code did not work | If you have signed in with this account before, leave the code out. If not, ask for a new code. |
| This account has not been added | If it is your first time, type your code. Otherwise check that you used the same account as before. |
| Your access has been turned off | Ask the person who runs your server. |
| Too many tries | Wait a minute. |

## Signing out

Press **Sign out** at the top of the page. You are also signed out after a while
without doing anything, and after a longer while even if you are working.
