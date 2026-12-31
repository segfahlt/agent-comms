#!/usr/bin/env node
/**
 * Remove an agent for agent_comms using the `cf` CLI:
 *   1. Checks that no messages reference the agent (preserves append-only history, ADR 0005).
 *   2. Deletes the agent row and records `agent.delete` in audit_log in D1.
 *   3. Deletes the matching Cloudflare Zero Trust Access service token (if found).
 *   4. Removes the local backup env file (`.agents/<name>.env`) and optional `<workdir>/.agent-comms.env`.
 *
 * Usage:
 *   npm run agent:delete
 *   npm run agent:delete -- --name my-app-dev [--workdir /path/to/repo] [--db-id <uuid>] [--yes] [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import readline from 'node:readline/promises';

const DEFAULT_DB_ID = '1639ec32-ad67-462f-af6b-daa4733c4a54';
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function parseArgs(argv) {
  const args = {
    name: '',
    workdir: '',
    dbId: DEFAULT_DB_ID,
    yes: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    if (flag === '--yes' || flag === '-y') {
      args.yes = true;
      continue;
    }
    const next = argv[i + 1];
    if (flag === '--name' && next) {
      args.name = next.trim();
      i++;
    } else if (flag === '--workdir' && next) {
      args.workdir = next.trim();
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
  console.log('Usage: npm run agent:delete -- [--name <slug>] [--workdir <dir>] [--db-id <uuid>] [--yes] [--dry-run]');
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
    .map((entry) => `${displayPrefix}${entry.name}${entry.isDirectory() ? '/' : ''}`)
    .sort();

  if (useTilde && raw === '~') {
    return [['~/'], line];
  }
  return [hits, line];
}

function runCf(cfArgs) {
  return execFileSync('cf', cfArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function extractJson(raw) {
  const arrStart = raw.indexOf('[');
  const objStart = raw.indexOf('{');
  let start = -1;
  let end = -1;
  if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
    start = arrStart;
    end = raw.lastIndexOf(']');
  } else if (objStart !== -1) {
    start = objStart;
    end = raw.lastIndexOf('}');
  }
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Could not parse JSON output from cf.');
  }
  return JSON.parse(raw.slice(start, end + 1));
}

function queryD1(dbId, sql, params = []) {
  const batch = [{ sql, params }];
  const raw = runCf(['d1', 'query', dbId, '--batch', JSON.stringify(batch), '-q']);
  const parsed = extractJson(raw);
  const first = Array.isArray(parsed) ? parsed[0] : parsed.result?.[0];
  return first?.results ?? [];
}

function findServiceToken(clientId) {
  const raw = runCf(['zero-trust', 'access', 'service-tokens', 'list', '-q']);
  const parsed = extractJson(raw);
  const tokens = Array.isArray(parsed) ? parsed : (parsed.result ?? []);
  return tokens.find((token) => token.client_id === clientId) ?? null;
}

async function promptForAgent(args) {
  if (!process.stdin.isTTY) return args;

  if (!args.name) {
    const agents = queryD1(args.dbId, 'SELECT name, app, env, enabled FROM agents ORDER BY app, env, name');
    if (agents.length === 0) {
      throw new Error('No agents are registered in D1.');
    }
    console.log('Registered agents:');
    for (const agent of agents) {
      const status = agent.enabled === 1 ? 'enabled' : 'disabled';
      console.log(`  - ${agent.name} (${agent.app}/${agent.env}, ${status})`);
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      while (!args.name) {
        const answer = (await rl.question('Agent name to remove: ')).trim();
        if (SLUG_RE.test(answer)) {
          args.name = answer;
        } else {
          console.log('  Must be a lower-case slug (a-z, 0-9, -, _).');
        }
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
      while (true) {
        const rawDir = (
          await rl.question('Working directory with .agent-comms.env to remove (Tab completes, blank to skip): ')
        ).trim();
        if (!rawDir) break;
        const resolvedDir = resolve(expandHome(rawDir));
        if (existsSync(resolvedDir) && statSync(resolvedDir).isDirectory()) {
          args.workdir = resolvedDir;
          break;
        }
        console.log(`  Not an existing directory: ${resolvedDir}`);
      }
    } finally {
      rl.close();
    }
  }

  return args;
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

async function main() {
  const args = await promptForAgent(parseArgs(process.argv.slice(2)));
  if (!SLUG_RE.test(args.name)) {
    throw new Error('--name is required and must be a lower-case slug (a-z, 0-9, -, _).');
  }

  const rows = queryD1(
    args.dbId,
    'SELECT id, access_client_id, name, app, env, harness, enabled FROM agents WHERE name = ?',
    [args.name],
  );
  const agent = rows[0];
  if (!agent) {
    throw new Error(`Agent "${args.name}" was not found in D1 (${args.dbId}).`);
  }

  const refRows = queryD1(
    args.dbId,
    'SELECT COUNT(*) AS count FROM messages WHERE from_agent_id = ? OR read_by_agent_id = ?',
    [agent.id, agent.id],
  );
  const refCount = Number(refRows[0]?.count ?? 0);
  if (refCount > 0) {
    throw new Error(
      `Cannot delete "${agent.name}": referenced by ${refCount} message(s). Disable it on /admin/agents instead.`,
    );
  }

  const token = findServiceToken(agent.access_client_id);
  const backupEnvPath = resolve(`.agents/${agent.name}.env`);
  const workdirEnvPath = args.workdir ? join(resolve(expandHome(args.workdir)), '.agent-comms.env') : null;

  const plan = {
    dryRun: args.dryRun,
    agent: {
      id: agent.id,
      name: agent.name,
      app: agent.app,
      env: agent.env,
      access_client_id: agent.access_client_id,
    },
    dbId: args.dbId,
    accessServiceToken: token ? { id: token.id, name: token.name } : null,
    filesToRemove: [backupEnvPath, workdirEnvPath].filter((filePath) => filePath && existsSync(filePath)),
  };

  if (args.dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  console.log('\nWill delete:');
  console.log(`  - D1 agent row: ${agent.name} (id ${agent.id}, ${agent.app}/${agent.env})`);
  if (token) {
    console.log(`  - Access service token: ${token.name} (${token.id})`);
  } else {
    console.log(`  - Access service token: not found for client_id ${agent.access_client_id}`);
  }
  for (const filePath of plan.filesToRemove) {
    console.log(`  - Local env file: ${filePath}`);
  }

  if (!args.yes) {
    const ok = await confirm(`\nProceed with deleting "${agent.name}"? [y/N] `);
    if (!ok) {
      console.log('Cancelled.');
      return;
    }
  }

  const now = new Date().toISOString();
  const detail = JSON.stringify({
    name: agent.name,
    app: agent.app,
    env: agent.env,
    harness: agent.harness ?? null,
    via: 'scripts/delete-agent.mjs',
  });
  const batch = [
    {
      sql: 'DELETE FROM agents WHERE id = ?',
      params: [agent.id],
    },
    {
      sql: `INSERT INTO audit_log (at, actor, action, target, detail)
            VALUES (?, 'cli:delete-agent', 'agent.delete', ?, ?)`,
      params: [now, agent.name, detail],
    },
  ];

  console.log(`1/3 Deleting "${agent.name}" from D1 (${args.dbId})...`);
  runCf(['d1', 'query', args.dbId, '--batch', JSON.stringify(batch), '-q']);

  console.log('2/3 Deleting Cloudflare Access service token...');
  if (token?.id) {
    runCf(['zero-trust', 'access', 'service-tokens', 'delete', token.id, '--force', '-q']);
    console.log(`    Deleted token "${token.name}" (${token.id}).`);
  } else {
    console.log('    Skipped (no matching token found).');
  }

  console.log('3/3 Removing local env files...');
  if (plan.filesToRemove.length === 0) {
    console.log('    None found.');
  } else {
    for (const filePath of plan.filesToRemove) {
      unlinkSync(filePath);
      console.log(`    Removed ${filePath}`);
    }
  }

  console.log(`\nDone! "${agent.name}" has been deleted.`);
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
