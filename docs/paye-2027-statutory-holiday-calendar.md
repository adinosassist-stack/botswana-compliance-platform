# Botswana statutory PAYE business-day calendar

## Governing rule

Section 75(1) of the Tax Administration Act, 2026 moves a tax-payment or tax-document due date that falls on a Saturday, Sunday or public holiday to the next following business day.

## Calendar sources

- The Public Holidays Act, Cap. 03:07, Schedule, supplies the recurring statutory holidays and the observation rules. The Government of Botswana text is reproduced in the linked legal source; verify against the official consolidated text and any later Gazette notices before regulatory publication: https://natlex.ilo.org/dyn/natlex2/natlex2/files/download/76156/BWA76156.pdf
- Government of Botswana's published annual table currently lists 2026: https://gov.bw/public-holidays
- Tax Administration Act, 2026, section 75: https://lmisbotswana.org.bw/index.php/tax/2026-tax-laws?download=841%3Avol75-extraordinary-gazette#page=165
- 2027 third-party calendar cross-check (not legal authority; dates may be preliminary): https://www.timeanddate.com/holidays/botswana/2027

## 2027 statutory baseline

The 2027 dates below are calculated from the recurring Schedule and its express observance rules:

| Date | Statutory holiday |
|---|---|
| 1 January | New Year's Day |
| 2 January | 2nd January |
| 26 March | Good Friday |
| 27 March | Saturday following Good Friday |
| 29 March | Easter Monday |
| 1 May | Labour Day |
| 6 May | Ascension Day |
| 1 July | Sir Seretse Khama Day |
| 19 July | President's Day (third Monday in July) |
| 20 July | Tuesday following President's Day |
| 30 September | Botswana Day |
| 1 October | 1st October |
| 25 December | Christmas Day |
| 26 December | Boxing Day |
| 27 December | Monday observed because Boxing Day falls on Sunday |

The Act moves scheduled holidays falling on Sunday to the following Monday. It specifically moves 2 January, 1 October or Boxing Day to Tuesday when that named day falls on Monday, and moves Botswana Day to Monday when Botswana Day falls on Saturday. It does not provide a Monday-in-lieu rule for Labour Day falling on Saturday. Accordingly, 3 May 2027 is ordinary unless a separate Gazette proclamation declares it a public holiday.

## Coverage guardrails

- Runtime coverage is deliberately limited to 2026 and 2027. Invalid dates and dates outside those years return no calendar result, causing PAYE preview to fail closed.
- The Government annual page has not yet published a 2027 table in the current retrieval. The 2027 set is a statutory baseline derived from the Act, not a claim that no additional presidential proclamation will occur.
- Any later presidential Gazette declaration must be independently checked, added with provenance, and tested before extending calendar coverage or publishing the PAYE rule.
- The Government 2026 page omits 2 January 2026, although the Public Holidays Act Schedule names 2 January. This implementation follows the Act for that date; independent checker confirmation is required.
- This code change does not approve or publish PAYE rule draft v2 and does not enable production scheduling.
