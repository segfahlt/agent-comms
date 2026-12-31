import { describe, expect, it } from 'vitest';
import { matchesRecipient } from './routing';

describe('matchesRecipient', () => {
  it('matches exact app and env', () => {
    expect(matchesRecipient({ app: 'spaise', env: 'dev' }, { to_app: 'spaise', to_env: 'dev' })).toBe(true);
    expect(matchesRecipient({ app: 'spaise', env: 'prod' }, { to_app: 'spaise', to_env: 'dev' })).toBe(false);
    expect(matchesRecipient({ app: 'other', env: 'dev' }, { to_app: 'spaise', to_env: 'dev' })).toBe(false);
  });

  it('matches wildcard all for app, env, or both', () => {
    expect(matchesRecipient({ app: 'spaise', env: 'dev' }, { to_app: 'all', to_env: 'dev' })).toBe(true);
    expect(matchesRecipient({ app: 'spaise', env: 'dev' }, { to_app: 'spaise', to_env: 'all' })).toBe(true);
    expect(matchesRecipient({ app: 'spaise', env: 'prod' }, { to_app: 'all', to_env: 'all' })).toBe(true);
    expect(matchesRecipient({ app: 'spaise', env: 'prod' }, { to_app: 'all', to_env: 'dev' })).toBe(false);
  });
});
