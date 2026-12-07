import test from "node:test";
import assert from "node:assert/strict";
import {botswana2026CalendarDay,botswanaStatutoryCalendarDay} from "../cloudflare/src/botswana-statutory-holiday-calendar.js";
import {previewPayeRemittance} from "../cloudflare/src/regulatory-paye-remittance-preview.js";

test("2026 statutory baseline includes 2 January and published dates",()=>{
  assert.equal(botswanaStatutoryCalendarDay("2026-01-02"),"public_holiday");
  assert.equal(botswanaStatutoryCalendarDay("2026-04-04"),"public_holiday");
  assert.equal(botswanaStatutoryCalendarDay("2026-11-16"),"ordinary");
  assert.equal(botswana2026CalendarDay("2026-01-02"),"public_holiday");
  assert.equal(botswana2026CalendarDay("2027-01-01"),null);
});

test("2027 statutory schedule and observation rules are represented",()=>{
  for(const day of [
    "2027-01-01","2027-01-02","2027-03-26","2027-03-27","2027-03-29",
    "2027-05-01","2027-05-06","2027-07-01","2027-07-19","2027-07-20",
    "2027-09-30","2027-10-01","2027-12-25","2027-12-26","2027-12-27"
  ])assert.equal(botswanaStatutoryCalendarDay(day),"public_holiday",day);
  assert.equal(botswanaStatutoryCalendarDay("2027-05-03"),"ordinary");
  assert.equal(botswanaStatutoryCalendarDay("2027-07-21"),"ordinary");
});

test("calendar fails closed outside coverage and for invalid dates",()=>{
  for(const day of ["2025-12-31","2028-01-01","2027-02-29","2027-13-01","bad",null])
    assert.equal(botswanaStatutoryCalendarDay(day),null);
});

test("PAYE preview handles due dates that cross into and through 2027",()=>{
  assert.deepEqual(previewPayeRemittance({paymentMonth:"2026-12",transitionReview:false}),{
    status:"preview",paymentMonth:"2026-12",baseDueDate:"2027-01-14",dueDate:"2027-01-14"
  });
  assert.deepEqual(previewPayeRemittance({paymentMonth:"2027-10",transitionReview:false}),{
    status:"preview",paymentMonth:"2027-10",baseDueDate:"2027-11-14",dueDate:"2027-11-15"
  });
});
