import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryDecision } from '../src/agent.ts';

test('per-minute 429 waits for the hinted delay', () => {
  assert.deepEqual(retryDecision(429, 'Quota exceeded for metric ... per minute. Please retry in 21.4s.', 0), { retry: true, waitMs: 21400 });
});

test('429 without a hint waits 30 seconds', () => {
  assert.deepEqual(retryDecision(429, 'You exceeded your current quota', 1), { retry: true, waitMs: 30000 });
});

test('daily quota is not retried', () => {
  const msg = 'Generate content requests per day limit exceeded on Free Tier. Please retry in 19h13m54.156354642s.';
  assert.deepEqual(retryDecision(429, msg, 0), { retry: false, type: 'quota_exhausted' });
});

test('a hinted wait above two minutes is not retried', () => {
  assert.deepEqual(retryDecision(429, 'Please retry in 5m0s.', 0), { retry: false, type: 'quota_exhausted' });
});

test('503 backs off 10, 20, 30 seconds, then gives up', () => {
  assert.deepEqual(retryDecision(503, 'high demand', 0), { retry: true, waitMs: 10000 });
  assert.deepEqual(retryDecision(503, 'high demand', 2), { retry: true, waitMs: 30000 });
  assert.deepEqual(retryDecision(503, 'high demand', 3), { retry: false });
});

test('other errors are not retried', () => {
  assert.deepEqual(retryDecision(400, 'bad request', 0), { retry: false });
  assert.deepEqual(retryDecision(undefined, 'socket hang up', 0), { retry: false });
});
