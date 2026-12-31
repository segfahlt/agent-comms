#!/usr/bin/env node
/**
 * Provision a new agent for agent_comms using the `cf` CLI:
 *   1. Creates a Cloudflare Zero Trust Access service token.
 *   2. Registers the agent + audit_log row in D1 using parameterised SQL.
 *   3. Writes a chmod-600 env file (never prints the client secret).
 *   4. Verifies the token against GET /api/v1/whoami.
 *
 * Usage:
 *   npm run agent:add
 *   npm run agent:add -- --name my-app-dev --app my-app --env dev [--harness claude-code] [--out .agents/my-app-dev.env] [--workdir /path/to/repo] [--duration 8760h] [--dry-run]
 *
 * When run interactively in a terminal, prompts for any missing values (with tab completion for paths).
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_SKILL_PATH = resolve(SCRIPT_DIR, '../skills/agentic-discussion/SKILL.md');

const HARNESS_SKILL_DIRS = [
  { name: 'Claude Code', baseDir: join(homedir(), '.claude'), skillsDir: join(homedir(), '.claude', 'skills') },
  { name: 'Codex CLI', baseDir: join(homedir(), '.codex'), skillsDir: join(homedir(), '.codex', 'skills') },
  {
    name: 'Antigravity',
    baseDir: join(homedir(), '.gemini', 'config'),
    skillsDir: join(homedir(), '.gemini', 'config', 'skills'),
  },
];

const DEFAULT_DB_ID = '1639ec32-ad67-462f-af6b-daa4733c4a54';
const DEFAULT_URL = 'https://agent-comms.electricblue.ai';
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function parseArgs(argv) {
  const args = {
    name: '',
    app: '',
    env: '',
    harness: '',
    out: '',
    workdir: '',
    duration: '8760h',
    url: DEFAULT_URL,
    dbId: DEFAULT_DB_ID,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    const next = argv[i + 1];
    if (flag === '--name' && next) {
      args.name = next.trim();
      i++;
    } else if (flag === '--app' && next) {
      args.app = next.trim();
      i++;
    } else if (flag === '--env' && next) {
      args.env = next.trim();
      i++;
    } else if (flag === '--harness' && next) {
      args.harness = next.trim();
      i++;
    } else if (flag === '--out' && next) {
      args.out = next.trim();
      i++;
    } else if (flag === '--workdir' && next) {
      args.workdir = next.trim();
      i++;
    } else if (flag === '--duration' && next) {
      args.duration = next.trim();
      i++;
    } else if (flag === '--url' && next) {
      args.url = next.trim().replace(/\/+$/, '');
      i++;
    } else if (flag === '--db-id' && next) {
      args.dbId = next.trim();
      i++;
    } else if (flag === '--help' || flag === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete flag: ${flag}`);
    }
  }
  return args;
}

function printUsage() {
  console.log(
    'Usage: npm run agent:add -- --name <slug> --app <slug> --env <slug> [--harness <name>] [--out <path>] [--workdir <dir>] [--duration 8760h] [--url <base-url>] [--db-id <uuid>] [--dry-run]',
  );
}

function expandHome(input) {
  if (input === '~') return homedir();
  if (input.startsWith('~/')) return join(homedir(), input.slice(2));
  return input;
}

function pathCompleter(line) {
  const raw = line.trimStart();
  const useTilde = raw === '~' || raw.startsWith('~/');
  const expanded = expandHome(raw);

  let dir;
  let partial;
  let displayPrefix;
  if (expanded.endsWith('/')) {
    dir = expanded;
    partial = '';
    displayPrefix = raw;
  } else {
    const lastSlash = expanded.lastIndexOf('/');
    if (lastSlash === -1) {
      dir = process.cwd();
      partial = expanded;
      displayPrefix = '';
    } else {
      dir = lastSlash === 0 ? '/' : expanded.slice(0, lastSlash);
      partial = expanded.slice(lastSlash + 1);
      const rawLastSlash = raw.lastIndexOf('/');
      displayPrefix = rawLastSlash === -1 ? '' : raw.slice(0, rawLastSlash + 1);
    }
  }

  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [[], line];
  }

  const showHidden = partial.startsWith('.');
  const hits = entries
    .filter((entry) => (showHidden || !entry.name.startsWith('.')) && entry.name.startsWith(partial))
    .map((entry) => {
      const suffix = entry.isDirectory() ? '/' : '';
      return `${displayPrefix}${entry.name}${suffix}`;
    })
    .sort();

  if (useTilde && raw === '~') {
    return [['~/'], line];
  }
  return [hits, line];
}

function inferDefaultsFromName(name) {
  const match = name.match(/^(.+)-(dev|prod|local|staging)$/);
  if (match) {
    return { app: match[1], env: match[2] };
  }
  return { app: '', env: 'dev' };
}

async function promptMissingArgs(args) {
  if (!process.stdin.isTTY) return args;

  if (!args.name || !args.app || !args.env || !args.harness) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    try {
      while (!args.name) {
        const answer = (await rl.question('Agent name (slug, e.g. spaise-dev): ')).trim();
        if (SLUG_RE.test(answer)) {
          args.name = answer;
        } else {
          console.log('  Must be a lower-case slug (a-z, 0-9, -, _).');
        }
      }

      const inferred = inferDefaultsFromName(args.name);

      while (!args.app) {
        const hint = inferred.app ? ` [${inferred.app}]` : '';
        const answer = (await rl.question(`App slug${hint}: `)).trim() || inferred.app;
        if (SLUG_RE.test(answer)) {
          args.app = answer;
        } else {
          console.log('  Must be a lower-case slug (a-z, 0-9, -, _).');
        }
      }

      while (!args.env) {
        const answer = (await rl.question(`Environment slug [${inferred.env}]: `)).trim() || inferred.env;
        if (SLUG_RE.test(answer)) {
          args.env = answer;
        } else {
          console.log('  Must be a lower-case slug (a-z, 0-9, -, _).');
        }
      }

      if (!args.harness) {
        args.harness = (await rl.question('Harness (optional, e.g. antigravity): ')).trim();
      }
    } finally {
      rl.close();
    }
  }

  if (!args.workdir) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      completer: pathCompleter,
    });

    try {
      while (!args.workdir) {
        const rawDir = (
          await rl.question('Working directory for .agent-comms.env (Tab completes, blank to skip): ')
        ).trim();
        if (!rawDir) break;
        const resolvedDir = resolve(expandHome(rawDir));
        if (existsSync(resolvedDir) && statSync(resolvedDir).isDirectory()) {
          args.workdir = resolvedDir;
        } else {
          console.log(`  Not an existing directory: ${resolvedDir}`);
        }
      }
    } finally {
      rl.close();
    }
  }

  return args;
}

function validate(args) {
  if (!SLUG_RE.test(args.name)) {
    throw new Error('--name is required and must be a lower-case slug (a-z, 0-9, -, _).');
  }
  if (!SLUG_RE.test(args.app)) {
    throw new Error('--app is required and must be a lower-case slug (a-z, 0-9, -, _).');
  }
  if (!SLUG_RE.test(args.env)) {
    throw new Error('--env is required and must be a lower-case slug (a-z, 0-9, -, _).');
  }
  if (args.workdir) {
    const workdirPath = resolve(expandHome(args.workdir));
    if (!existsSync(workdirPath) || !statSync(workdirPath).isDirectory()) {
      throw new Error(`--workdir does not exist or is not a directory: ${workdirPath}`);
    }
    args.workdir = workdirPath;
  }
}

function getDetectedSkillTargets() {
  return HARNESS_SKILL_DIRS.filter((entry) => existsSync(entry.baseDir)).map((entry) => ({
    name: entry.name,
    targetPath: join(entry.skillsDir, 'agentic-discussion', 'SKILL.md'),
  }));
}

function installSkillToHarnesses() {
  if (!existsSync(REPO_SKILL_PATH)) {
    console.log(`    WARNING: Skill file not found at ${REPO_SKILL_PATH}; skipped skill install.`);
    return;
  }
  const targets = getDetectedSkillTargets();
  if (targets.length === 0) {
    console.log(
      '    No supported harness directories found (~/.claude, ~/.codex, ~/.gemini/config); skipped skill install.',
    );
    return;
  }
  for (const target of targets) {
    try {
      mkdirSync(dirname(target.targetPath), { recursive: true });
      copyFileSync(REPO_SKILL_PATH, target.targetPath);
      console.log(`    Installed skill for ${target.name}: ${target.targetPath}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.log(`    WARNING: Failed to install skill for ${target.name} (${target.targetPath}): ${message}`);
    }
  }
}

function ensureGitignored(workdirPath, filename) {
  const gitignorePath = join(workdirPath, '.gitignore');
  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, `${filename}\n`, 'utf8');
    return 'created';
  }
  const content = readFileSync(gitignorePath, 'utf8');
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  if (lines.some((line) => line === filename || line === `/${filename}`)) {
    return 'already-present';
  }
  const prefix = content.length === 0 || content.endsWith('\n') ? '' : '\n';
  appendFileSync(gitignorePath, `${prefix}${filename}\n`, 'utf8');
  return 'added';
}

function runCf(cfArgs) {
  const output = execFileSync('cf', cfArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return output.trim();
}

function extractJsonObject(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Could not parse JSON output from cf.');
  }
  return JSON.parse(raw.slice(start, end + 1));
}

async function verifyWhoami(baseUrl, clientId, clientSecret) {
  const res = await fetch(`${baseUrl}/api/v1/whoami`, {
    headers: {
      'CF-Access-Client-Id': clientId,
      'CF-Access-Client-Secret': clientSecret,
    },
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function main() {
  const args = await promptMissingArgs(parseArgs(process.argv.slice(2)));
  validate(args);

  const tokenName = `agent-comms-${args.name}`;
  const outPath = resolve(args.out || `.agents/${args.name}.env`);
  const workdirPath = args.workdir ? resolve(args.workdir) : null;
  const workdirEnvPath = workdirPath ? join(workdirPath, '.agent-comms.env') : null;
  const now = new Date().toISOString();

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          tokenName,
          duration: args.duration,
          agent: {
            name: args.name,
            app: args.app,
            env: args.env,
            harness: args.harness || null,
          },
          dbId: args.dbId,
          outPath,
          workdirEnvPath,
          skillTargets: getDetectedSkillTargets(),
          url: args.url,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(`1/4 Creating Access service token "${tokenName}"...`);
  const tokenRaw = runCf([
    'zero-trust',
    'access',
    'service-tokens',
    'create',
    '--name',
    tokenName,
    '--duration',
    args.duration,
    '-q',
  ]);
  const tokenData = extractJsonObject(tokenRaw);
  const clientId = tokenData.client_id ?? tokenData.result?.client_id;
  const clientSecret = tokenData.client_secret ?? tokenData.result?.client_secret;
  if (!clientId || !clientSecret) {
    throw new Error('cf did not return client_id and client_secret.');
  }
  console.log(`    Created token with client_id: ${clientId}`);

  console.log(`2/4 Registering "${args.name}" in D1 (${args.dbId})...`);
  const detail = JSON.stringify({
    name: args.name,
    app: args.app,
    env: args.env,
    harness: args.harness || null,
    via: 'scripts/add-agent.mjs',
  });
  const batch = [
    {
      sql: `INSERT INTO agents (access_client_id, name, app, env, harness, enabled, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      params: [clientId, args.name, args.app, args.env, args.harness || null, now, now],
    },
    {
      sql: `INSERT INTO audit_log (at, actor, action, target, detail)
            VALUES (?, 'cli:add-agent', 'agent.create', ?, ?)`,
      params: [now, args.name, detail],
    },
  ];
  runCf(['d1', 'query', args.dbId, '--batch', JSON.stringify(batch), '-q']);
  console.log(`    Registered "${args.name}" in agents + audit_log.`);

  console.log(`3/4 Writing credentials to ${outPath} (mode 0600)...`);
  mkdirSync(dirname(outPath), { recursive: true });
  const envContent = [
    `# Agent credentials for ${args.name} (${args.app}/${args.env})`,
    `# Created ${now} — DO NOT COMMIT`,
    `export AGENT_COMMS_URL="${args.url}"`,
    `export CF_ACCESS_CLIENT_ID="${clientId}"`,
    `export CF_ACCESS_CLIENT_SECRET="${clientSecret}"`,
    '',
  ].join('\n');
  writeFileSync(outPath, envContent, { mode: 0o600 });
  chmodSync(outPath, 0o600);

  installSkillToHarnesses();

  if (workdirPath && workdirEnvPath) {
    console.log(`    Copying credentials to ${workdirEnvPath} (mode 0600)...`);
    writeFileSync(workdirEnvPath, envContent, { mode: 0o600 });
    chmodSync(workdirEnvPath, 0o600);
    const gitignoreStatus = ensureGitignored(workdirPath, '.agent-comms.env');
    if (gitignoreStatus === 'created') {
      console.log(`    Created ${join(workdirPath, '.gitignore')} with ".agent-comms.env".`);
    } else if (gitignoreStatus === 'added') {
      console.log(`    Added ".agent-comms.env" to ${join(workdirPath, '.gitignore')}.`);
    }
  }

  console.log(`4/4 Smoke-testing ${args.url}/api/v1/whoami...`);
  const check = await verifyWhoami(args.url, clientId, clientSecret);
  if (check.status === 200) {
    console.log(`    SUCCESS (HTTP 200): ${check.text}`);
  } else {
    console.log(`    Smoke test returned HTTP ${check.status}.`);
    console.log('    If Cloudflare Access returned a login redirect or 403, verify that your Access app covers');
    console.log(`    ${args.url}/api/* and has a Service Auth policy allowing this service token.`);
  }

  if (workdirEnvPath) {
    console.log(`\nDone! Installed at: ${workdirEnvPath} (backup: ${outPath})`);
  } else {
    console.log(`\nDone! Copy to the agent's working directory as .agent-comms.env (mode 0600): ${outPath}`);
  }
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
