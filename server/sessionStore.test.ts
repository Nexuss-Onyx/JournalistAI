import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PersistentSessionStore,
  createEmptyTelegramSessionState,
  decryptSessionBackupToken,
  encryptSessionBackupToken,
  extractCookieValue,
  hashSessionString,
  normalizePersistedAppState,
} from './sessionStore';

test('hashSessionString produces deterministic sha256 hashes and ignores surrounding whitespace', () => {
  const h1 = hashSessionString('  session-abc-123  ');
  const h2 = hashSessionString('session-abc-123');
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.equal(hashSessionString('   '), '');
});

test('PersistentSessionStore saves and reloads Telegram session and workspace state across restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journalist-store-'));
  const storeFile = path.join(tmpDir, 'state.json');

  try {
    const store1 = new PersistentSessionStore(storeFile);
    await store1.updateTelegramSession((prev) => ({
      ...prev,
      runtimeSessionString: 'persisted-mtproto-session-xyz',
      sessionWiped: false,
      loggedOutManually: false,
      invalidatedSessionHashes: [hashSessionString('old-dead-session')],
      updatedAt: 12345,
    }));
    await store1.updateWorkspace({
      ...store1.getState().workspace,
      admins: [
        {
          id: 'admin-1',
          name: 'Abel',
          username: '@abel',
          bio: '',
          lastSeen: 'online',
          verified: false,
          role: 'admin',
          invitationCode: 'CODE1234',
          addedAt: 1000,
        },
      ],
      updatedAt: 54321,
    });
    await store1.flush();

    // Simulate fresh server restart reading the same file
    const store2 = new PersistentSessionStore(storeFile);
    const loaded = store2.loadSync();
    assert.equal(loaded.telegramSession.runtimeSessionString, 'persisted-mtproto-session-xyz');
    assert.deepEqual(loaded.telegramSession.invalidatedSessionHashes, [
      hashSessionString('old-dead-session'),
    ]);
    assert.equal(loaded.workspace.admins.length, 1);
    assert.equal(loaded.workspace.admins[0].invitationCode, 'CODE1234');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalizePersistedAppState safely handles corrupt or partial JSON payloads', () => {
  const empty = normalizePersistedAppState(null);
  assert.deepEqual(empty.telegramSession, createEmptyTelegramSessionState());
  assert.equal(empty.workspace.admins.length, 0);

  const partial = normalizePersistedAppState({
    telegramSession: {
      runtimeSessionString: '  abc  ',
      invalidatedSessionHashes: ['h1', 'h1', '', 42],
      sessionWiped: true,
    },
  });
  assert.equal(partial.telegramSession.runtimeSessionString, 'abc');
  assert.deepEqual(partial.telegramSession.invalidatedSessionHashes, ['h1']);
  assert.equal(partial.telegramSession.sessionWiped, true);
});

test('session backup token encrypts, decrypts, rejects tampered/wrong secrets, and extracts from Cookie header', () => {
  const session = '1BVtsOH8Bu8FakeTestStringSessionToken==';
  const token = encryptSessionBackupToken(session, 'secret-A');
  assert.ok(token.startsWith('v1.'));
  assert.equal(decryptSessionBackupToken(token, 'secret-A'), session);
  assert.equal(decryptSessionBackupToken(token, 'secret-B'), null);
  assert.equal(decryptSessionBackupToken('v1.invalid.token', 'secret-A'), null);
  assert.equal(encryptSessionBackupToken('   ', 'secret-A'), '');

  const header = `foo=bar; ja_tg_session=${encodeURIComponent(token)}; theme=dark`;
  const extracted = extractCookieValue(header, 'ja_tg_session');
  assert.equal(extracted, token);
  assert.equal(decryptSessionBackupToken(extracted, 'secret-A'), session);
  assert.equal(extractCookieValue(header, 'missing'), null);
});

test('normalizePersistedAppState unwraps PersistedDataFile appState envelope from Wasmer disk storage', () => {
  const wrapped = {
    version: 1,
    updatedAt: 99999,
    publishClaims: { 'chan:post-1': { state: 'sent', claimed_at: 88888, message_id: 42 } },
    appState: {
      version: 1,
      telegramSession: {
        runtimeSessionString: 'restored-from-envelope',
        invalidatedSessionHashes: [],
        sessionWiped: false,
        loggedOutManually: false,
        cachedOwnerProfile: null,
        updatedAt: 99999,
      },
      workspace: {
        admins: [],
        channels: [],
        posts: [],
        drafts: [],
        updatedAt: 99999,
      },
      storyMemories: [],
    },
  };
  const restored = normalizePersistedAppState(wrapped);
  assert.equal(restored.telegramSession.runtimeSessionString, 'restored-from-envelope');
  assert.equal(restored.workspace.updatedAt, 99999);
});
