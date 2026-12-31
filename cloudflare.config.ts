import { bindings, defineConfig, exports } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'agent-comms',
    compatibilityDate: '2026-06-20',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: 'src/index.ts',
    domains: ['agent-comms.electricblue.ai'],
    assets: {
      runWorkerFirst: ['/', '/api/*', '/admin/*'],
    },
    exports: {
      BoardHub: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ACCESS_TEAM_DOMAIN: bindings.text('segfahlt.cloudflareaccess.com'),
      ACCESS_AUD: bindings.text('8432269ad28340da19fccbe5df5fd706a1bedaa2edd9d2938aeee13662f4143a'),
      CLERK_ADMIN_ROLE: bindings.text('admin'),
      MAX_MESSAGE_BODY_CHARS: bindings.text('20000'),
      DB: bindings.d1({
        name: 'agent-comms',
        id: '1639ec32-ad67-462f-af6b-daa4733c4a54',
      }),
      BOARD_HUB: bindings.durableObject({ worker: 'agent-comms', exportName: 'BoardHub' }),
      RATE_LIMITER: bindings.rateLimit({
        namespace: '1001',
        simple: {
          limit: 60,
          period: 60,
        },
      }),
      ASSETS: bindings.assets(),
    },
  },
});
