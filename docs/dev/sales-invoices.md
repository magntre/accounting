# What a New Zealand invoice shows

The rules `apps/accounting/src/countries/nz/invoice.ts` holds, and where each
comes from. They are read from Inland Revenue's pages (December 2026); the
wording of the Act's sections was not checked.

| Rule | Source |
|---|---|
| Every invoice: the seller's name, the date, what was supplied, the amount | [how] |
| Registered for GST, over $200 with GST included: also the seller's GST number, and the GST shown | [how] |
| Registered for GST, over $1,000 with GST included: also the buyer's name and a way to reach them, such as an address, phone number or email | [how] |
| A credit note: the seller's name, its date, what it corrects and the correction; registered for GST, also the GST number and the change in GST | [correct]; GST Act 1985, s 19N |
| Not registered for GST: no GST is charged, so none is shown | [IR375] |

- [how] <https://www.ird.govt.nz/gst/tax-invoices-for-gst/how-tax-invoices-for-gst-work>
- [correct] <https://www.ird.govt.nz/gst/tax-invoices-for-gst/credit-and-debit-notes>
- [IR375] Inland Revenue's GST guide, form IR375, on <https://www.ird.govt.nz>

The buyer's details are required by the law where the buyer is registered for
GST. The books cannot know that, so they ask for them of every buyer over $1,000.
