import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiBase, apiPath } from '../lib/environment.mjs';

test('production has no silent development API fallback', () => {
  assert.throws(() => apiBase({NODE_ENV:'production'}));
  assert.equal(apiBase({NODE_ENV:'production',API_BASE_URL:'https://api.example.com/api/v1/'}),'https://api.example.com/api/v1');
});
test('API configuration rejects credentials and unexpected URL schemes', () => {
  for(const address of ['file:///tmp/db','http://user:secret@example.com','https://example.com?secret=x','https://example.com/#fragment']) assert.throws(()=>apiBase({API_BASE_URL:address}));
});
test('paths cannot replace the backend origin or traverse directories', () => {
  for(const path of ['https://evil.example','//evil.example','/../private','/a\\b']) assert.throws(()=>apiPath(path));
  assert.equal(apiPath('/health/ready'),'/health/ready');
});
