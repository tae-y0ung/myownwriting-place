import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAnalysis, sections } from '../worker/mow-analysis.ts';

test('splits without losing characters or cutting emoji at a boundary', () => {
  const text = '가'.repeat(13999) + '🌊' + '나'.repeat(30000);
  const parts = sections(text);
  assert(parts.every(part => part.length <= 14000));
  assert.equal(parts.join(''), text);
  assert.notEqual(parts[0].at(-1)?.charCodeAt(0), 0xd83c);
});

test('rejects invented names, deduplicates existing names and retains review labels', async t => {
  const env = { BAZE_API_BASE: 'https://analysis.example.invalid', BAZE_API_KEY: 'test-only' };
  const claim = { id: 'test', attempt: 'test', known: ['수진'], body: '수진은 다온과 부두에서 만났다.' };
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
    summary: '부두에서 만났다.', names: [{ name: '수진', needsReview: true }, { name: ' 수진 ', needsReview: false }, { name: '다온', needsReview: true }, { name: '없는이름', needsReview: false }],
  }) } }] }));
  assert.deepEqual((await runAnalysis(env, claim)).names, [{ name: '수진', needsReview: false }, { name: '다온', needsReview: true }]);
  mock.mock.mockImplementation(async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }));
  await assert.rejects(runAnalysis(env, claim), /response/);
  mock.mock.mockImplementation(async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"summary":"기록","names":"수진"}' } }] }));
  await assert.rejects(runAnalysis(env, claim), /names/);
});
