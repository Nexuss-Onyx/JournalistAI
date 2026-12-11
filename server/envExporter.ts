export type EnvVarCategory =
  | 'ai'
  | 'telegram_mtproto'
  | 'telegram_bot'
  | 'storage_db'
  | 'session_kv'
  | 'app_custom';

export type EnvVarSource =
  | 'env'
  | 'runtime_session'
  | 'workspace_config'
  | 'wasmer_default'
  | 'missing';

export interface EnvExportFieldMeta {
  key: string;
  category: EnvVarCategory;
  description: string;
  requiredForWasmer: boolean;
  present: boolean;
  source: EnvVarSource;
  sourceEnvKey?: string;
  maskedValue: string;
  defaultSelected: boolean;
}

export interface EnvExportResult {
  fileName: string;
  content: string;
  exportedCount: number;
  exportedKeys: string[];
  missingRequiredKeys: string[];
}

interface CanonicalEnvSpec {
  key: string;
  aliases?: string[];
  category: EnvVarCategory;
  description: string;
  requiredForWasmer: boolean;
  wasmerDefault?: string;
}

const CANONICAL_ENV_SPECS: CanonicalEnvSpec[] = [
  {
    key: 'GEMINI_API_KEY',
    aliases: ['GOOGLE_GENERATIVE_AI_API_KEY', 'GOOGLE_API_KEY'],
    category: 'ai',
    description: 'Gemini API key(s) for translation, editorial filtering, and AGI agents',
    requiredForWasmer: true,
  },
  {
    key: 'TELEGRAM_API_ID',
    aliases: ['API_ID'],
    category: 'telegram_mtproto',
    description: 'Numeric Telegram API ID from my.telegram.org',
    requiredForWasmer: true,
  },
  {
    key: 'TELEGRAM_API_HASH',
    aliases: ['API_HASH'],
    category: 'telegram_mtproto',
    description: 'Telegram API hash from my.telegram.org',
    requiredForWasmer: true,
  },
  {
    key: 'TELEGRAM_SESSION',
    aliases: ['SESSION_STRING', 'TELEGRAM_STRING_SESSION'],
    category: 'telegram_mtproto',
    description: 'GramJS StringSession for live MTProto channel monitoring',
    requiredForWasmer: true,
  },
  {
    key: 'SESSION_STRING',
    aliases: ['TELEGRAM_SESSION', 'TELEGRAM_STRING_SESSION'],
    category: 'telegram_mtproto',
    description: 'MTProto StringSession alias (mirrors TELEGRAM_SESSION when active)',
    requiredForWasmer: false,
  },
  {
    key: 'TELEGRAM_CHANNEL',
    category: 'telegram_mtproto',
    description: 'Default fallback Telegram channel handle',
    requiredForWasmer: false,
  },
  {
    key: 'TELEGRAM_BOT_TOKEN',
    aliases: ['TELEGRAM_BOT_API_TOKEN', 'BOT_TOKEN'],
    category: 'telegram_bot',
    description: 'Telegram Bot token from @BotFather for automated channel publishing',
    requiredForWasmer: true,
  },
  {
    key: 'TELEGRAM_TARGET_CHANNEL',
    category: 'telegram_bot',
    description: 'Destination Telegram channel (@username or -100... chat ID)',
    requiredForWasmer: false,
  },
  {
    key: 'SESSION_COOKIE_SECRET',
    category: 'session_kv',
    description: 'Signing/encryption secret for server-side session backup cookies',
    requiredForWasmer: false,
  },
  {
    key: 'KV_REST_API_URL',
    aliases: ['UPSTASH_REDIS_REST_URL'],
    category: 'session_kv',
    description: 'Vercel/Upstash Redis REST URL (optional, useful for initial state migration)',
    requiredForWasmer: false,
  },
  {
    key: 'KV_REST_API_TOKEN',
    aliases: ['UPSTASH_REDIS_REST_TOKEN'],
    category: 'session_kv',
    description: 'Vercel/Upstash Redis REST token (optional migration backup)',
    requiredForWasmer: false,
  },
  {
    key: 'JOURNALIST_KV_KEY',
    category: 'session_kv',
    description: 'Custom Redis KV key name if overridden on Vercel',
    requiredForWasmer: false,
  },
  {
    key: 'WASMER_STORAGE_DIR',
    category: 'storage_db',
    description: 'Wasmer persistent volume directory (/data)',
    requiredForWasmer: false,
    wasmerDefault: '/data',
  },
  {
    key: 'WASMER_MEDIA_DIR',
    category: 'storage_db',
    description: 'Wasmer uploaded media volume path (/data/media)',
    requiredForWasmer: false,
    wasmerDefault: '/data/media',
  },
  {
    key: 'JOURNALIST_STATE_FILE',
    category: 'storage_db',
    description: 'Server state snapshot file path on Wasmer volume',
    requiredForWasmer: false,
    wasmerDefault: '/data/journalist-state.json',
  },
  {
    key: 'DATABASE_URL',
    category: 'storage_db',
    description: 'External PostgreSQL connection string (leave blank if using Wasmer auto-injected DB_*)',
    requiredForWasmer: false,
  },
  {
    key: 'DB_HOST',
    aliases: ['PGHOST'],
    category: 'storage_db',
    description: 'PostgreSQL host (auto-injected by Wasmer Managed Postgres)',
    requiredForWasmer: false,
  },
  {
    key: 'DB_PORT',
    aliases: ['PGPORT'],
    category: 'storage_db',
    description: 'PostgreSQL port',
    requiredForWasmer: false,
  },
  {
    key: 'DB_NAME',
    aliases: ['PGDATABASE'],
    category: 'storage_db',
    description: 'PostgreSQL database name',
    requiredForWasmer: false,
  },
  {
    key: 'DB_USERNAME',
    aliases: ['PGUSER'],
    category: 'storage_db',
    description: 'PostgreSQL username',
    requiredForWasmer: false,
  },
  {
    key: 'DB_PASSWORD',
    aliases: ['PGPASSWORD'],
    category: 'storage_db',
    description: 'PostgreSQL password',
    requiredForWasmer: false,
  },
  {
    key: 'DB_SSL',
    category: 'storage_db',
    description: 'Optional PostgreSQL SSL toggle (true/false)',
    requiredForWasmer: false,
  },
  {
    key: 'APP_URL',
    category: 'app_custom',
    description: 'Public application base URL',
    requiredForWasmer: false,
  },
];

const SYSTEM_ENV_PREFIXES = [
  'VERCEL',
  'NOW_',
  'AWS_',
  'LAMBDA_',
  'NEXT_',
  'TURBO_',
  'NX_',
  'NODE_',
  'NPM_',
  'PNPM_',
  'YARN_',
  'BUN_',
  'WASMER_',
  'ANYBUILD_',
  'CLOUD_RUN_',
  'K_SERVICE',
  'K_REVISION',
  'K_CONFIGURATION',
  'GOOGLE_CLOUD_',
  'GOOGLE_RUNTIME',
  'GCLOUD_',
  'APPLET_',
  'CNB_',
  'CONTROL_PLANE_',
  'CSP_',
  'NGINX_',
  'NG_',
  'PLAYWRIGHT_',
  'PIP_',
  'PYTHON',
  'NIX_',
  'DENO_',
  'RUST_',
  'CARGO_',
  'JAVA_',
  'LC_',
  'XDG_',
  'DBUS_',
  'SSH_',
  'GIT_',
  'SSL_CERT_',
  'UV_',
  'XPC_',
  'ENABLE_',
];

const SYSTEM_ENV_EXACT = new Set([
  'PATH',
  'HOME',
  'PWD',
  'OLDPWD',
  'SHLVL',
  'HOSTNAME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'TERM_PROGRAM',
  'COLOR',
  'COLORTERM',
  'DISPLAY',
  'LANG',
  'LANGUAGE',
  'TZ',
  'TMPDIR',
  'TEMP',
  'TMP',
  'PORT',
  'HOST',
  'NODE',
  'NODE_ENV',
  'APP_DIR',
  'DEFAULT_APP_PORT',
  'DISABLE_HMR',
  'COREPACK_ENABLE_STRICT',
  'FORCE_COLOR',
  'NO_COLOR',
  'NO_UPDATE_NOTIFIER',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'CURL_CA_BUNDLE',
  'REQUESTS_CA_BUNDLE',
  'GOMEMLIMIT',
  'GOPATH',
  'GOROOT',
  'CI',
  'EDITOR',
  'VISUAL',
  'PAGER',
  'MAIL',
  'LESS',
  'LS_COLORS',
  'PS1',
  '_',
  'INIT_CWD',
]);

const KNOWN_CANONICAL_AND_ALIASES = new Set<string>(
  CANONICAL_ENV_SPECS.flatMap((spec) => [spec.key, ...(spec.aliases ?? [])])
);

export function maskSecretPreview(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `${'•'.repeat(Math.max(4, trimmed.length))} (${trimmed.length} chars)`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)} (${trimmed.length} chars)`;
}

export function formatDotEnvLine(key: string, rawValue: string): string {
  const cleanKey = key.trim();
  if (!/^[A-Z_][A-Z0-9_]*$/i.test(cleanKey)) {
    throw new Error(`Invalid environment key: ${cleanKey}`);
  }
  const normalized = rawValue.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/^[A-Za-z0-9_./:@,+=-]+$/.test(normalized) && normalized.length > 0) {
    return `${cleanKey}=${normalized}`;
  }
  const escaped = normalized
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/\n/g, '\\n');
  return `${cleanKey}="${escaped}"`;
}

export function isCustomUserEnvKey(key: string): boolean {
  if (!/^[A-Z][A-Z0-9_]{1,95}$/.test(key)) return false;
  if (KNOWN_CANONICAL_AND_ALIASES.has(key)) return false;
  if (SYSTEM_ENV_EXACT.has(key)) return false;
  for (const prefix of SYSTEM_ENV_PREFIXES) {
    if (key.startsWith(prefix)) return false;
  }
  return true;
}

export interface GatherEnvContext {
  env?: NodeJS.ProcessEnv;
  runtimeTelegramSession?: string | null;
  targetChannelFallback?: string | null;
  includeWasmerDefaults?: boolean;
  includeRuntimeTelegramSession?: boolean;
  includeCustomEnvKeys?: boolean;
}

interface ResolvedEntry {
  meta: EnvExportFieldMeta;
  value: string;
}

function resolveCanonicalEntries(ctx: GatherEnvContext): ResolvedEntry[] {
  const env = ctx.env ?? process.env;
  const includeWasmerDefaults = ctx.includeWasmerDefaults !== false;
  const includeRuntimeTelegramSession = ctx.includeRuntimeTelegramSession !== false;
  const entries: ResolvedEntry[] = [];

  for (const spec of CANONICAL_ENV_SPECS) {
    let rawValue = (env[spec.key] || '').trim();
    let source: EnvVarSource = rawValue ? 'env' : 'missing';
    let sourceEnvKey: string | undefined = rawValue ? spec.key : undefined;

    if (!rawValue && spec.aliases) {
      for (const alias of spec.aliases) {
        const aliasVal = (env[alias] || '').trim();
        if (aliasVal) {
          rawValue = aliasVal;
          source = 'env';
          sourceEnvKey = alias;
          break;
        }
      }
    }

    if (
      !rawValue &&
      includeRuntimeTelegramSession &&
      (spec.key === 'TELEGRAM_SESSION' || spec.key === 'SESSION_STRING') &&
      ctx.runtimeTelegramSession?.trim()
    ) {
      rawValue = ctx.runtimeTelegramSession.trim();
      source = 'runtime_session';
      sourceEnvKey = 'runtime_mtproto_session';
    }

    if (
      !rawValue &&
      spec.key === 'TELEGRAM_TARGET_CHANNEL' &&
      ctx.targetChannelFallback?.trim()
    ) {
      rawValue = ctx.targetChannelFallback.trim();
      source = 'workspace_config';
      sourceEnvKey = 'publisherConfig.targetChannel';
    }

    if (!rawValue && includeWasmerDefaults && spec.wasmerDefault) {
      rawValue = spec.wasmerDefault;
      source = 'wasmer_default';
      sourceEnvKey = 'wasmer_app_yaml';
    }

    // Never auto-select legacy Vercel Redis KV / host-bound DB_* if migrating clean unless explicitly present
    const present = Boolean(rawValue);
    const isWasmerLocalHostDbKey =
      spec.key === 'DB_HOST' && /^(localhost|127\.0\.0\.1)$/i.test(rawValue);
    const defaultSelected =
      present &&
      !isWasmerLocalHostDbKey &&
      spec.key !== 'SESSION_STRING'; // TELEGRAM_SESSION is the primary key; SESSION_STRING still selectable

    entries.push({
      meta: {
        key: spec.key,
        category: spec.category,
        description: spec.description,
        requiredForWasmer: spec.requiredForWasmer,
        present,
        source,
        ...(sourceEnvKey ? { sourceEnvKey } : {}),
        maskedValue: present ? maskSecretPreview(rawValue) : '',
        defaultSelected,
      },
      value: rawValue,
    });
  }

  if (ctx.includeCustomEnvKeys !== false) {
    const customKeys = Object.keys(env)
      .filter((k) => isCustomUserEnvKey(k) && Boolean((env[k] || '').trim()))
      .sort();
    for (const key of customKeys) {
      const val = (env[key] || '').trim();
      entries.push({
        meta: {
          key,
          category: 'app_custom',
          description: 'Custom runtime environment variable detected in environment',
          requiredForWasmer: false,
          present: true,
          source: 'env',
          sourceEnvKey: key,
          maskedValue: maskSecretPreview(val),
          defaultSelected: false,
        },
        value: val,
      });
    }
  }

  return entries;
}

export function buildEnvExportPreview(ctx: GatherEnvContext): {
  runtimePlatform: 'vercel' | 'wasmer' | 'local';
  fields: EnvExportFieldMeta[];
  presentCount: number;
  requiredMissingKeys: string[];
} {
  const env = ctx.env ?? process.env;
  const runtimePlatform: 'vercel' | 'wasmer' | 'local' = env.VERCEL
    ? 'vercel'
    : env.WASMER_APP_ID || env.WASMER_STORAGE_DIR === '/data'
      ? 'wasmer'
      : 'local';

  const entries = resolveCanonicalEntries(ctx);
  const fields = entries.map((e) => e.meta);
  const presentCount = fields.filter((f) => f.present).length;
  const requiredMissingKeys = fields
    .filter((f) => f.requiredForWasmer && !f.present)
    .map((f) => f.key);

  return {
    runtimePlatform,
    fields,
    presentCount,
    requiredMissingKeys,
  };
}

const CATEGORY_TITLES: Record<EnvVarCategory, string> = {
  ai: 'AI Engine (Gemini)',
  telegram_mtproto: 'Telegram MTProto Session',
  telegram_bot: 'Telegram Bot Publisher',
  session_kv: 'Session & Migration Backup',
  storage_db: 'Wasmer Storage & Database',
  app_custom: 'App & Custom Environment',
};

export function generateDotEnvExport(
  ctx: GatherEnvContext & { selectedKeys?: string[] }
): EnvExportResult {
  const entries = resolveCanonicalEntries(ctx);
  const selectedSet =
    Array.isArray(ctx.selectedKeys) && ctx.selectedKeys.length > 0
      ? new Set(ctx.selectedKeys.map((k) => k.trim()))
      : null;

  const chosen = entries.filter((entry) => {
    if (!entry.meta.present) return false;
    if (selectedSet) {
      return selectedSet.has(entry.meta.key);
    }
    return entry.meta.defaultSelected;
  });

  const requiredMissingKeys = entries
    .filter((e) => e.meta.requiredForWasmer && !e.meta.present)
    .map((e) => e.meta.key);

  const lines: string[] = [
    '# JournalistAI — Runtime Secrets & Environment Export for Wasmer',
    `# Generated at: ${new Date().toISOString()}`,
    `# Source runtime: ${
      (ctx.env ?? process.env).VERCEL
        ? 'Vercel'
        : (ctx.env ?? process.env).WASMER_APP_ID
          ? 'Wasmer'
          : 'Runtime Environment'
    }`,
    '',
  ];

  const categoryOrder: EnvVarCategory[] = [
    'ai',
    'telegram_mtproto',
    'telegram_bot',
    'storage_db',
    'session_kv',
    'app_custom',
  ];

  for (const cat of categoryOrder) {
    const group = chosen.filter((e) => e.meta.category === cat);
    if (group.length === 0) continue;
    lines.push(`# === ${CATEGORY_TITLES[cat]} ===`);
    for (const item of group) {
      lines.push(formatDotEnvLine(item.meta.key, item.value));
    }
    lines.push('');
  }

  return {
    fileName: 'journalistai-wasmer.env',
    content: lines.join('\n').trimEnd() + '\n',
    exportedCount: chosen.length,
    exportedKeys: chosen.map((e) => e.meta.key),
    missingRequiredKeys: requiredMissingKeys,
  };
}
