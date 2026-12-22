import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, tagsFor, passesGate, dedupe, splitPublisher, num, parseFiling, clean } from '../lib.mjs';

test('parses RSS with CDATA and entities', () => {
  const [i] = parseFeed('<rss><channel><item><title><![CDATA[Oil &amp; gas rally]]></title><link>https://a.example/1</link><pubDate>Fri, 30 Oct 2026 05:00 GMT</pubDate></item></channel></rss>');
  assert.equal(i.title, 'Oil & gas rally');
  assert.equal(i.url, 'https://a.example/1');
  assert.equal(i.t, Date.UTC(2026, 9, 30, 5));
});

test('parses Atom links from attributes', () => {
  const [i] = parseFeed('<feed><entry><title>Hi</title><link rel="alternate" href="https://a.example/2"/><updated>2026-10-30T00:00:00Z</updated></entry></feed>');
  assert.equal(i.url, 'https://a.example/2');
});

test('drops items with non-web links and strips markup from titles', () => {
  assert.equal(parseFeed('<rss><item><title>Bad</title><link>javascript:alert(1)</link></item></rss>').length, 0);
  assert.equal(clean('&lt;b&gt;Bold&lt;/b&gt; move'), 'Bold move');
});

test('leaves undated items without a time', () => {
  assert.equal(parseFeed('<rss><item><title>A</title><link>https://a.example/</link></item></rss>')[0].t, null);
});

test('tags headlines by keyword on top of feed tags', () => {
  assert.deepEqual(tagsFor('BOJ holds rates as yen slides', ['us']).sort(), ['asia', 'cb', 'us']);
  assert.ok(tagsFor('Iran tension lifts Brent').includes('mideast'));
});

test('dedupe merges near-identical headlines and credits the other source', () => {
  const t = Date.now();
  const out = dedupe([
    { title: 'Nikkei falls 2% as chip stocks tumble', t, source: 'A', tags: ['asia'] },
    { title: 'Nikkei falls 2% as chip stocks tumble in Tokyo', t: t - 1000, source: 'B', tags: ['energy'] },
    { title: 'Gold climbs on haven demand', t: t - 2000, source: 'C', tags: [] },
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].also, ['B']);
  assert.deepEqual(out[0].tags.sort(), ['asia', 'energy']);
});

test('splits the publisher from Google News titles', () => {
  assert.deepEqual(splitPublisher('Stocks slide on jobs data - Reuters'), { title: 'Stocks slide on jobs data', publisher: 'Reuters' });
});

test('reads formatted numbers', () => {
  assert.equal(num('7,614.50'), 7614.5);
  assert.equal(num('-1.80%'), -1.8);
  assert.equal(num('UNCH'), 0);
  assert.equal(num(undefined), null);
});

test('parses SEC filing entries', () => {
  const x = parseFiling({ title: '8-K - Acme Corp (0000123) (Filer)', url: 'https://sec.gov/x', t: 1, summary: 'Filed: 2026-10-30 Item 2.02: Results of Operations Item 9.01: Exhibits' });
  assert.equal(x.company, 'Acme Corp');
  assert.deepEqual(x.items.map((i) => i.code), ['2.02', '9.01']);
});

test('reads bare feed timestamps as UTC', () => {
  const [i] = parseFeed('<rss><item><title>A</title><link>https://a.example/</link><pubDate>2026-10-31 16:18:20</pubDate></item></rss>');
  assert.equal(i.t, Date.UTC(2026, 9, 31, 16, 18, 20));
});

test('market gate keeps market and world news and drops lifestyle pieces', () => {
  assert.ok(passesGate('FSB says US warned Russia of possible Moscow attack'));
  assert.ok(passesGate('Middle East tensions keep oil markets on edge'));
  assert.ok(!passesGate('Beyond St. Andrews: The Purest Golf in Scotland Is Hidden in the Hebrides'));
  assert.ok(!passesGate('Minecraft Creator Lists Beverly Hills Mansion for $70 Million'));
});
