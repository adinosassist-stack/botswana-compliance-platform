# Botswana PAYE 2026 checker packet

Draft for independent review under #2766 and #1392.

## Proposed monthly remittance rule

Use rule key `bw.burs.paye.remittance.deadline`, effective from 1 July 2026 for the approved post-transition scope, with `operationalization: monthly_end_plus_days` and `dueDaysAfterPeriodEnd: 14`. Derive the reference month from the statutory payment event under section 135. Lodge the remittance return when paying under section 138(2). Apply the next-business-day rule under Tax Administration Act section 75, after validating the holiday inputs and runtime support.

Keep June wages paid or credited around commencement in checker review until the old-law and new-law boundary is confirmed. Preserve prior tax-year obligations and history. The annual withholding return under section 139 is a separate obligation with a base deadline 28 consecutive days after year-end.

## Source evidence

- [BURS-hosted Income Tax Act, 2026](https://www.burs.org.bw/index.php/tax/tax-laws-2026?download=954%3Aincome-tax-act-amendment-2026), sections 129, 135, 138, 139 and 144, and SI 93/2026.
- [Government e-Laws Act No. 13 copy](https://elaws.gov.bw/PDF/Bulletin/2026Actpdf/013.pdf). The [index](https://elaws.gov.bw/historical-legislation/2026act/) lists No. 8. Confirm original Gazette provenance through the governed source capture workflow.
- [Tax Administration Act, 2026](https://www.burs.org.bw/index.php/tax/tax-laws-2026?download=955%3Atax-administration-act-2026), section 75 and commencement order SI 91/2026.
- [BURS Payments](https://www.burs.org.bw/index.php/tax/payments) still gives 15 days with earlier statutory references. Preserve it as conflicting historical evidence.
- The supplied 1 July BURS public notice states the 14th-day withholding payment timing and 28-day annual filing period. Its 30 September date is for regularising withholding when employers could not immediately apply the new rates. Treat that date as a historical correction deadline without applying it to ordinary remittance or penalties. The supplied employee tax tables support withholding calculations from 1 July. These supplied copies still require governed provenance review.

## Date examples for checker and runtime testing

| Case | Expected draft result |
| --- | --- |
| Income paid 31 July 2026 | 14 August 2026 |
| Income paid 31 October 2026 | 16 November 2026 if that Monday is a business day |
| Same case with a synthetic Monday public holiday | 17 November 2026 |
| Income paid 31 December 2026 | 14 January 2027 |
| Tax year ending 30 June 2027 | Annual return base date 28 July 2027 |
| June wages credited in June and transferred in July | Checker decision required |
| June wages neither paid nor credited until July | Checker decision required for transition scope |

The four monthly date cases and annual base date passed a standalone calculation. Production integration, effective-period selection and the holiday data source still require verification. Before publishing, capture and independently approve the exact source snapshots and approve the exact versioned rule through maker/checker. This packet makes no regulatory record or production change.

## Runtime finding

At production source current on 6 December 2026, the [Worker recurring schedule](../cloudflare/src/worker.js) uses a raw UTC day addition for both monthly and annual fixed-period rules. The PAYE guard checks the monthly 14-day definition, but it does not apply the next-business-day adjustment. Publishing the draft definition alone would produce 14 November 2026 for October instead of advancing past Saturday. Verify the statutory payment-month reference, add the business-day adjustment with an approved Botswana holiday source, and cover the actual schedule path before enabling generated deadlines. Maintain historical deadlines and the current publication guard.

## Botswana holiday evidence

The [Government of Botswana public holidays calendar](https://gov.bw/public-holidays) lists dates for 2026. The reviewed page did not provide a verified 2027 schedule. The [Public Holidays Act](https://natlex.ilo.org/dyn/natlex2/natlex2/files/download/76156/BWA76156.pdf), sections 2 and 3, describes observed holidays and special appointments. Use a year-specific, governed holiday dataset incorporating applicable Gazette notices rather than extrapolating the 2026 dates. If calendar coverage is missing for any day checked while advancing a due date, hold that calculation for review. Confirm the source and amendment status before production use.

## Scheduler integration boundary

In the Worker, `buildRecurringOccurrences` forecasts calendar periods from the current UTC month and the look-ahead horizon. It does not read a payroll payment or credit event. `materializeRecurringRule` inserts those dates into persistent obligations, with an existing tenant/rule status for missing input. Distinguish a forward-looking calendar reminder from a liability driven by an actual or deemed payment under section 135. Use the existing needs-input status when holiday coverage is unavailable. Integration tests should prove that an uncovered period does not persist an unadjusted due date, a covered holiday advances the date, unrelated schedules retain their behavior, and existing obligation rows are preserved. The draft does not activate either behavior.
