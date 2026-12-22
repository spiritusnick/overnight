import test from 'node:test';
import assert from 'node:assert/strict';
import { impliedOpen, futuresHours, rangePct, barAtOrBefore, parseEstimate, scoreboard, dueReason, createEstimator } from '../estimate.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SAT = Date.parse('2026-10-31T17:15:00Z');
const MON_OPEN = Date.parse('2026-11-02T14:30:00Z');
const TUE_NIGHT = Date.parse('2026-11-04T02:00:00Z');

test('applies the futures move since the close to SPY', () => {
  assert.equal(impliedOpen(755.72, 7614.5, 7616.25), 755.55);
});

test('counts only futures trading hours before the open', () => {
  assert.equal(futuresHours(SAT, MON_OPEN), 15.5);
});

test('range follows the VIX and shrinks as the open nears', () => {
  assert.ok(Math.abs(rangePct(19.42, 15.5) - 1.004) < 0.01);
  assert.ok(rangePct(19.42, 1) < rangePct(19.42, 15.5));
  assert.ok(rangePct(40, 15.5) > rangePct(20, 15.5));
});

test('finds the futures bar at the close and rejects a stale one', () => {
  const bars = [[1000, 1], [2000, 2], [3000, 3]];
  assert.deepEqual(barAtOrBefore(bars, 2500), [2000, 2]);
  assert.equal(barAtOrBefore(bars, 1e9), null);
});

test('clamps a model estimate into the range and caps its text', () => {
  const e = parseEstimate(`Here: {"estimate": 900, "confidence": "certain", "summary": "${'x'.repeat(900)}", "reasons_higher": ["a", 5, "b"]}`, 750, 760);
  assert.equal(e.estimate, 760);
  assert.equal(e.clamped, true);
  assert.equal(e.confidence, 'low');
  assert.equal(e.summary.length, 400);
  assert.deepEqual(e.up, ['a', 'b']);
});

test('rejects unusable model output', () => {
  assert.throws(() => parseEstimate('no json here', 1, 2));
  assert.throws(() => parseEstimate('{"estimate":"soon","summary":"x"}', 1, 2));
  assert.throws(() => parseEstimate('{"estimate":1.5}', 1, 2));
});

test('scoreboard compares AI, futures and the last close', () => {
  const s = scoreboard([
    { estimate: 101, implied: 102, close: 95, low: 99, high: 103, actual: 100 },
    { estimate: 100, implied: 100, close: 110, low: 90, high: 95, actual: 100 },
    { estimate: 1, implied: 1, close: 1, low: 0, high: 2, actual: null },
  ]);
  assert.deepEqual(s, { count: 2, ai: 0.5, futures: 1, close: 7.5, inRange: 1 });
  assert.equal(scoreboard([]), null);
});

test('schedule: runs for a new session, never during the regular session', () => {
  assert.equal(dueReason({ latest: null }, SAT, null), 'new session');
  assert.equal(dueReason({ latest: null }, Date.parse('2026-11-02T15:00:00Z'), null), null);
});

test('schedule: a recent failure backs off for 30 minutes', () => {
  assert.equal(dueReason({ latest: null }, SAT, null, SAT - 6e4), null);
  assert.equal(dueReason({ latest: null }, SAT, null, SAT - 31 * 6e4), 'new session');
});

test('schedule: weekend every 6 hours, overnight on age or a futures move, plus a final run', () => {
  const tgt = MON_OPEN;
  assert.equal(dueReason({ latest: { target: tgt, at: SAT - 3600e3, esNow: 7600 } }, SAT, 7600), null);
  assert.equal(dueReason({ latest: { target: tgt, at: SAT - 361 * 6e4, esNow: 7600 } }, SAT, 7600), 'weekend refresh');
  const wed = Date.parse('2026-11-04T14:30:00Z');
  const base = { target: wed, esNow: 7600 };
  assert.equal(dueReason({ latest: { ...base, at: TUE_NIGHT - 10 * 6e4 } }, TUE_NIGHT, 7700), null);
  assert.equal(dueReason({ latest: { ...base, at: TUE_NIGHT - 20 * 6e4 } }, TUE_NIGHT, 7700), 'futures moved');
  assert.equal(dueReason({ latest: { ...base, at: TUE_NIGHT - 20 * 6e4 } }, TUE_NIGHT, 7601), null);
  assert.equal(dueReason({ latest: { ...base, at: TUE_NIGHT - 121 * 6e4 } }, TUE_NIGHT, 7601), 'scheduled refresh');
  const t = wed - 20 * 6e4;
  assert.equal(dueReason({ latest: { ...base, at: wed - 40 * 6e4 } }, t, 7601), 'final before open');
});

test('estimator survives a model failure and keeps the baseline', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'est-')), 'e.json');
  const b = { close: 100, esNow: 10, esAtClose: 10, implied: 100, low: 99, high: 101 };
  const est = createEstimator({ file, baseline: () => b, context: () => ({}), refreshData: async () => {}, spyQuote: () => null, ask: async () => { throw new Error('auth'); } });
  const realError = console.error; console.error = () => {};
  await est.tick();
  console.error = realError;
  const v = est.view(SAT);
  assert.equal(v.ai, null);
  assert.deepEqual(v.baseline, b);
  assert.match(v.error, /retries in 30 minutes/);
});

test('estimator stores an estimate, then scores it at the open', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'est-')), 'e.json');
  const b = { close: 100, esNow: 10, esAtClose: 10, implied: 100, low: 99, high: 101 };
  let quote = null;
  const make = () => createEstimator({ file, baseline: () => b, context: () => ({}), refreshData: async () => {}, spyQuote: () => quote, ask: async () => '{"estimate":100.5,"confidence":"medium","summary":"Because."}' });
  const est = make();
  await est.tick(SAT);
  assert.equal(est.view(SAT).ai.estimate, 100.5);
  assert.equal(est.view(SAT).ai.target, MON_OPEN);

  // Friday's quote is still showing, so nothing gets scored.
  const after = MON_OPEN + 5 * 6e4;
  quote = { open: 99, time: '2026-10-30' };
  await est.tick(after);
  assert.equal(est.view(after).scoreboard, null);

  quote = { open: 101.25, time: '2026-11-02T09:35:00.000-0500' };
  await est.tick(after);
  const v = est.view(after);
  assert.equal(v.history[0].actual, 101.25);
  assert.equal(v.scoreboard.ai, 0.75);

  // Counted once, and still there after a restart.
  await est.tick(after + 6e4);
  assert.equal(make().view(after).scoreboard.count, 1);
});
