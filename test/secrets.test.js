import test from 'node:test';
import assert from 'node:assert/strict';
import { protectToken, revealToken } from '../src/secrets.js';
import { spawnSync } from 'node:child_process';

test('при отказе защиты Windows данные не возвращаются открытым текстом', { skip: process.platform !== 'win32' }, () => {
  const code = "import {protectToken} from './src/secrets.js';try{protectToken('PRIVATE_TEST_MARKER');process.exitCode=2}catch{process.exitCode=0}";
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { SystemRoot: process.env.SystemRoot, Path: 'Z:\\not-a-real-test-directory' },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0);
  assert.ok(!result.stdout.includes('PRIVATE_TEST_MARKER'));
});

test('user_token roundtrip (DPAPI on Windows, plain fallback otherwise)', () => {
  const token = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const stored = protectToken(token);
  assert.equal(revealToken(stored), token);
  assert.equal(revealToken(protectToken(token)), token);
  assert.equal(revealToken('plain-token'), 'plain-token');
});
