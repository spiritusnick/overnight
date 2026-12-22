import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKETS, zoned, usClock, nightWindow, marketStatus, earningsDates, spans, CT } from '../public/sessions.js';

const iso = (t) => new Date(t).toISOString();
const m = (id) => MARKETS.find((x) => x.id === id);
const SAT = Date.parse('2026-10-31T17:15:00Z'); // Saturday 12:15 PM CT

test('converts exchange local time to UTC across zones', () => {
  assert.equal(iso(zoned('2026-11-02', '09:30', 'America/New_York')), '2026-11-02T14:30:00.000Z');
  assert.equal(iso(zoned('2026-10-30', '09:30', 'America/New_York')), '2026-10-30T13:30:00.000Z');
  assert.equal(iso(zoned('2026-11-02', '09:00', 'Asia/Tokyo')), '2026-11-02T00:00:00.000Z');
});

test('on Saturday the US is closed, next open Monday, last close Friday', () => {
  const c = usClock(SAT);
  assert.equal(c.phase, 'closed');
  assert.equal(iso(c.nextOpen), '2026-11-02T14:30:00.000Z');
  assert.equal(iso(c.lastClose), '2026-10-30T20:00:00.000Z');
});

test('US phases on a weekday', () => {
  assert.equal(usClock(Date.parse('2026-11-02T12:00:00Z')).phase, 'pre');
  assert.equal(usClock(Date.parse('2026-11-02T15:00:00Z')).phase, 'regular');
  assert.equal(usClock(Date.parse('2026-11-02T22:00:00Z')).phase, 'post');
  assert.equal(usClock(Date.parse('2026-11-03T03:00:00Z')).phase, 'closed');
});

test('Thanksgiving is closed and the day after closes early', () => {
  assert.equal(usClock(Date.parse('2026-11-26T16:00:00Z')).phase, 'closed');
  assert.equal(usClock(Date.parse('2026-11-27T19:00:00Z')).phase, 'post');
});

test('futures are shut Saturday and reopen Sunday 5 PM Central, after the clocks change', () => {
  const st = marketStatus(m('fut'), SAT);
  assert.equal(st.current, null);
  assert.equal(iso(st.next.start), '2026-11-01T23:00:00.000Z');
});

test('futures daily break at 4 PM Central', () => {
  assert.equal(marketStatus(m('fut'), Date.parse('2026-11-03T22:30:00Z')).current, null);
  assert.ok(marketStatus(m('fut'), Date.parse('2026-11-03T23:30:00Z')).current);
});

test('weekend window jumps ahead to Sunday 3 PM Central', () => {
  assert.equal(iso(nightWindow(SAT).start), '2026-11-01T21:00:00.000Z');
  assert.equal(iso(nightWindow(Date.parse('2026-10-30T22:00:00Z')).start), '2026-11-01T21:00:00.000Z');
});

test('weekday window starts at that day\'s US close', () => {
  assert.equal(iso(nightWindow(Date.parse('2026-11-03T22:00:00Z')).start), '2026-11-03T21:00:00.000Z');
  assert.equal(iso(nightWindow(Date.parse('2026-11-03T15:00:00Z')).start), '2026-11-02T21:00:00.000Z');
});

test('Tokyo lunch break is respected', () => {
  assert.equal(spans(m('tyo'), Date.parse('2026-11-02T00:00:00Z'), Date.parse('2026-11-02T08:00:00Z')).length, 2);
  assert.equal(marketStatus(m('tyo'), Date.parse('2026-11-02T03:00:00Z')).current, null);
});

test('earnings dates skip weekends and holidays', () => {
  assert.deepEqual(earningsDates(SAT), { last: '2026-10-30', next: '2026-11-02' });
  assert.deepEqual(earningsDates(Date.parse('2026-11-25T22:00:00Z')), { last: '2026-11-25', next: '2026-11-27' });
});
