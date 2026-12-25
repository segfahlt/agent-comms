#!/usr/bin/env node
/**
 * Provision a new agent for agent_comms using the `cf` CLI:
 *   1. Creates a Cloudflare Zero Trust Access service token.
 *   2. Registers the agent + audit_log row in D1 using parameterised SQL.
 *   3. Writes a chmod-600 env file (never prints the client secret).
 *   4. Verifies the token against GET /api/v1/whoami.
 *
 * Usage:
 *   npm run agent:add -- --name my-app-dev --app my-app --env dev [--harness claude-code] [--out .agents/my-app-dev.env] [--duration 8760h] [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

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
    'Usage: npm run agent:add -- --name <slug> --app <slug> --env <slug> [--harness <name>] [--out <path>] [--duration 8760h] [--url <base-url>] [--db-id <uuid>] [--dry-run]',
  );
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
  const args = parseArgs(process.argv.slice(2));
  validate(args);

  const tokenName = `agent-comms-${args.name}`;
  const outPath = resolve(args.out || `.agents/${args.name}.env`);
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

  console.log(`4/4 Smoke-testing ${args.url}/api/v1/whoami...`);
  const check = await verifyWhoami(args.url, clientId, clientSecret);
  if (check.status === 200) {
    console.log(`    SUCCESS (HTTP 200): ${check.text}`);
  } else {
    console.log(`    Smoke test returned HTTP ${check.status}.`);
    console.log('    If Cloudflare Access returned a login redirect or 403, verify that your Access app covers');
    console.log(`    ${args.url}/api/* and has a Service Auth policy allowing this service token.`);
  }

  console.log(`\nDone! On the agent machine, source: ${outPath}`);
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
