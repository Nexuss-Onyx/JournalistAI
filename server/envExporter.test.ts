import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEnvExportPreview,
  formatDotEnvLine,
  generateDotEnvExport,
  isCustomUserEnvKey,
  maskSecretPreview,
} from './envExporter';

test('maskSecretPreview hides full credentials while preserving short edge hints', () => {
  assert.equal(maskSecretPreview(''), '');
  assert.equal(maskSecretPreview('abc123'), '•••••• (6 chars)');
  const masked = maskSecretPreview('AIzaSyA1234567890xyzW');
  assert.ok(masked.startsWith('AIza••••'));
  assert.ok(masked.includes('xyzW'));
  assert.ok(!masked.includes('1234567890'));
});

test('formatDotEnvLine safely formats clean tokens and escapes special characters', () => {
  assert.equal(
    formatDotEnvLine('TELEGRAM_SESSION', '1BVtsOH8+AbCd=='),
    'TELEGRAM_SESSION=1BVtsOH8+AbCd=='
  );
  assert.equal(
    formatDotEnvLine('CUSTOM_NOTE', 'hello "world" $100\nline2'),
    'CUSTOM_NOTE="hello \\"world\\" \\$100\\nline2"'
  );
});

test('isCustomUserEnvKey filters out Vercel/AWS/Node/OS noise and keeps user secrets', () => {
  assert.equal(isCustomUserEnvKey('VERCEL'), false);
  assert.equal(isCustomUserEnvKey('VERCEL_GIT_COMMIT_SHA'), false);
  assert.equal(isCustomUserEnvKey('AWS_SECRET_ACCESS_KEY'), false);
  assert.equal(isCustomUserEnvKey('NODE_ENV'), false);
  assert.equal(isCustomUserEnvKey('PATH'), false);
  assert.equal(isCustomUserEnvKey('GEMINI_API_KEY'), false); // handled by canonical spec
  assert.equal(isCustomUserEnvKey('PLAYWRIGHT_BROWSERS_PATH'), false);
  assert.equal(isCustomUserEnvKey('HTTP_PROXY'), false);
  assert.equal(isCustomUserEnvKey('CNB_STACK_ID'), false);
  assert.equal(isCustomUserEnvKey('MY_WEBHOOK_SECRET'), true);
});

test('buildEnvExportPreview gathers Vercel env vars, aliases, runtime MTProto session, and Wasmer defaults', () => {
  const mockVercelEnv: NodeJS.ProcessEnv = {
    VERCEL: '1',
    VERCEL_URL: 'journalist.vercel.app',
    AWS_REGION: 'iad1',
    PATH: '/usr/bin',
    GEMINI_API_KEY: 'AIzaTestKeyOne,AIzaTestKeyTwo',
    API_ID: '29184712',
    TELEGRAM_API_HASH: '0123456789abcdef0123456789abcdef',
    BOT_TOKEN: '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11',
    KV_REST_API_URL: 'https://us1-example.upstash.io',
    KV_REST_API_TOKEN: 'AX1234567890token',
    MY_EXTRA_FLAG: 'sports-desk',
  };

  const preview = buildEnvExportPreview({
    env: mockVercelEnv,
    runtimeTelegramSession: '1BVtsOH8RuntimeSessionToken==',
    targetChannelFallback: '@united_editor',
    includeWasmerDefaults: true,
    includeRuntimeTelegramSession: true,
    includeCustomEnvKeys: true,
  });

  assert.equal(preview.runtimePlatform, 'vercel');
  assert.deepEqual(preview.requiredMissingKeys, []);

  const byKey = new Map(preview.fields.map((f) => [f.key, f]));
  assert.equal(byKey.get('TELEGRAM_API_ID')?.sourceEnvKey, 'API_ID');
  assert.equal(byKey.get('TELEGRAM_BOT_TOKEN')?.sourceEnvKey, 'BOT_TOKEN');
  assert.equal(byKey.get('TELEGRAM_SESSION')?.source, 'runtime_session');
  assert.equal(byKey.get('TELEGRAM_TARGET_CHANNEL')?.source, 'workspace_config');
  assert.equal(byKey.get('WASMER_STORAGE_DIR')?.source, 'wasmer_default');
  assert.equal(byKey.get('MY_EXTRA_FLAG')?.category, 'app_custom');
  assert.equal(byKey.has('VERCEL_URL'), false);
  assert.equal(byKey.has('AWS_REGION'), false);
  assert.equal(byKey.has('PATH'), false);
});

test('generateDotEnvExport outputs valid .env file with selected keys and respects deselection', () => {
  const mockEnv: NodeJS.ProcessEnv = {
    VERCEL: '1',
    GEMINI_API_KEY: 'AIzaTestSecretKey9999',
    TELEGRAM_API_ID: '1234567',
    TELEGRAM_API_HASH: 'hashvalue1234567890',
    TELEGRAM_BOT_TOKEN: '999:bot-token-xyz',
    KV_REST_API_URL: 'https://kv.example.com',
    KV_REST_API_TOKEN: 'kv-secret-token',
    MY_CUSTOM_NOTE: 'hello world',
  };

  const exportedAllDefault = generateDotEnvExport({
    env: mockEnv,
    runtimeTelegramSession: '1BVtsRuntime==',
    targetChannelFallback: '@united_editor',
    includeWasmerDefaults: true,
    includeRuntimeTelegramSession: true,
    includeCustomEnvKeys: true,
  });

  assert.equal(exportedAllDefault.fileName, 'journalistai-wasmer.env');
  assert.ok(exportedAllDefault.content.includes('GEMINI_API_KEY=AIzaTestSecretKey9999'));
  assert.ok(exportedAllDefault.content.includes('TELEGRAM_SESSION=1BVtsRuntime=='));
  assert.ok(exportedAllDefault.content.includes('WASMER_STORAGE_DIR=/data'));
  assert.ok(!exportedAllDefault.content.includes('MY_CUSTOM_NOTE'));

  const exportedCustomSubset = generateDotEnvExport({
    env: mockEnv,
    selectedKeys: ['GEMINI_API_KEY', 'MY_CUSTOM_NOTE'],
    includeWasmerDefaults: false,
    includeRuntimeTelegramSession: false,
    includeCustomEnvKeys: true,
  });

  assert.equal(exportedCustomSubset.exportedCount, 2);
  assert.ok(exportedCustomSubset.content.includes('GEMINI_API_KEY=AIzaTestSecretKey9999'));
  assert.ok(exportedCustomSubset.content.includes('MY_CUSTOM_NOTE="hello world"'));
  assert.ok(!exportedCustomSubset.content.includes('TELEGRAM_API_ID'));
});
