import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_COMPOSER_DRAFT,
  isWasmerPostgresConfigured,
  mimeForExtension,
  normalizeClientSessionRecord,
  resolveMediaStorageDir,
  resolvePostgresConfig,
  resolveVolumeStorageDir,
  wasmerStorage,
} from './wasmerStorage';

test('resolvePostgresConfig parses Wasmer DB_* variables and DATABASE_URL', () => {
  assert.equal(resolvePostgresConfig({}), null);
  assert.equal(isWasmerPostgresConfigured({}), false);

  const wasmerPg = resolvePostgresConfig({
    DB_HOST: 'pg.wasmer.internal',
    DB_PORT: '5432',
    DB_NAME: 'journalistai',
    DB_USERNAME: 'nexuss',
    DB_PASSWORD: 'secret',
  });
  assert.deepEqual(wasmerPg, {
    host: 'pg.wasmer.internal',
    port: 5432,
    database: 'journalistai',
    user: 'nexuss',
    password: 'secret',
    isLocalHost: false,
  });
  assert.equal(
    isWasmerPostgresConfigured({
      DB_HOST: 'pg.wasmer.internal',
      DB_NAME: 'journalistai',
      DB_USERNAME: 'nexuss',
    }),
    true
  );

  const urlCfg = resolvePostgresConfig({
    DATABASE_URL: 'postgres://user:pass@localhost:5432/appdb',
  });
  assert.deepEqual(urlCfg, {
    connectionString: 'postgres://user:pass@localhost:5432/appdb',
    isLocalHost: true,
  });
});

test('resolveVolumeStorageDir and resolveMediaStorageDir honor Wasmer /data env vars', () => {
  assert.equal(
    resolveVolumeStorageDir({ WASMER_STORAGE_DIR: '/data' }),
    '/data'
  );
  assert.equal(
    resolveMediaStorageDir({ WASMER_STORAGE_DIR: '/data' }),
    '/data/media'
  );
  assert.equal(
    resolveMediaStorageDir({
      WASMER_STORAGE_DIR: '/data',
      WASMER_MEDIA_DIR: '/data/uploads',
    }),
    '/data/uploads'
  );
  assert.equal(
    resolveVolumeStorageDir({ JOURNALIST_STATE_FILE: '/data/custom/state.json' }),
    '/data/custom'
  );
});

test('normalizeClientSessionRecord validates required fields and composerDraft defaults', () => {
  assert.equal(normalizeClientSessionRecord('', { inviteCode: '07812345', role: 'owner' }), null);
  assert.equal(normalizeClientSessionRecord('sid-1', { inviteCode: '', role: 'owner' }), null);
  assert.equal(normalizeClientSessionRecord('sid-1', { inviteCode: '07812345', role: 'guest' }), null);

  const rec = normalizeClientSessionRecord('  sid-1  ', {
    inviteCode: ' 07812345 ',
    role: 'owner',
    darkMode: false,
    composerDraft: { sourceText: 'Breaking', stage: 'review' },
  });
  assert.ok(rec);
  assert.equal(rec.sessionId, 'sid-1');
  assert.equal(rec.inviteCode, '07812345');
  assert.equal(rec.role, 'owner');
  assert.equal(rec.darkMode, false);
  assert.equal(rec.composerDraft.sourceText, 'Breaking');
  assert.equal(rec.composerDraft.stage, 'review');
  assert.deepEqual(rec.composerDraft.mediaItems, []);

  assert.equal(mimeForExtension('photo.jpg'), 'image/jpeg');
  assert.equal(mimeForExtension('clip.mp4'), 'video/mp4');
  assert.equal(mimeForExtension('unknown.bin'), 'application/octet-stream');
});

test('wasmerStorage persists client sessions, preferences, and /data media without localStorage', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmer-storage-test-'));
  const prevStorageDir = process.env.WASMER_STORAGE_DIR;
  const prevMediaDir = process.env.WASMER_MEDIA_DIR;
  process.env.WASMER_STORAGE_DIR = tmpDir;
  process.env.WASMER_MEDIA_DIR = path.join(tmpDir, 'media');

  try {
    const sid = 'cs_test_session_01';
    const created = await wasmerStorage.upsertClientSession({
      sessionId: sid,
      inviteCode: '07812345',
      role: 'owner',
      darkMode: true,
      composerDraft: { ...DEFAULT_COMPOSER_DRAFT, sourceText: 'Initial scoop' },
      updatedAt: Date.now(),
    });
    assert.equal(created.inviteCode, '07812345');

    const loaded = await wasmerStorage.getClientSession(sid);
    assert.ok(loaded);
    assert.equal(loaded.darkMode, true);
    assert.equal(loaded.composerDraft.sourceText, 'Initial scoop');

    const updated = await wasmerStorage.updateClientPreferences(sid, {
      darkMode: false,
      composerDraft: {
        ...DEFAULT_COMPOSER_DRAFT,
        sourceText: 'Edited scoop',
        amharicText: 'አዲስ ዜና',
        stage: 'review',
      },
    });
    assert.ok(updated);
    assert.equal(updated.darkMode, false);
    assert.equal(updated.composerDraft.stage, 'review');

    const savedFile = path.join(tmpDir, 'client-sessions.json');
    assert.equal(fs.existsSync(savedFile), true);

    const payload = Buffer.from('fake-jpeg-bytes');
    const savedMedia = await wasmerStorage.saveMediaBuffer({
      buffer: payload,
      mimeType: 'image/jpeg',
      originalName: 'match.jpg',
    });
    assert.ok(savedMedia.fileName.endsWith('.jpg'));
    assert.ok(savedMedia.url.startsWith('/api/media/stored/'));

    const readBack = await wasmerStorage.readMediaFile(savedMedia.fileName);
    assert.ok(readBack);
    assert.equal(readBack.mimeType, 'image/jpeg');
    assert.deepEqual(readBack.buffer, payload);

    // Prevent directory traversal
    assert.equal(await wasmerStorage.readMediaFile('../client-sessions.json'), null);

    await wasmerStorage.deleteClientSession(sid);
    assert.equal(await wasmerStorage.getClientSession(sid), null);
  } finally {
    if (prevStorageDir === undefined) delete process.env.WASMER_STORAGE_DIR;
    else process.env.WASMER_STORAGE_DIR = prevStorageDir;
    if (prevMediaDir === undefined) delete process.env.WASMER_MEDIA_DIR;
    else process.env.WASMER_MEDIA_DIR = prevMediaDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
