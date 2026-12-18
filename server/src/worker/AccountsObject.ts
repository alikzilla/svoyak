import { DurableObject } from 'cloudflare:workers';
import type { OAuthProvider } from '@svoyak/shared';
import { Accounts, type ProviderProfile } from '../accounts/Accounts.js';
import type { Env } from './env.js';
import { SqlDocStore } from './sqlStore.js';

/**
 * Аккаунты ведущих. Один объект на весь сайт: Cloudflare пропускает запросы
 * к нему по одному, поэтому одну почту нельзя зарегистрировать дважды.
 */
export class AccountsObject extends DurableObject<Env> {
  private readonly accounts: Accounts;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.accounts = new Accounts(new SqlDocStore(ctx.storage.sql));
  }

  register(input: { email: unknown; password: unknown; name: unknown }) {
    return this.accounts.register(input);
  }

  login(email: unknown, password: unknown) {
    return this.accounts.login(email, password);
  }

  loginWithProvider(provider: OAuthProvider, profile: ProviderProfile) {
    return this.accounts.loginWithProvider(provider, profile);
  }

  viewer(token: string | null) {
    return this.accounts.viewer(token);
  }

  logout(token: string | null) {
    return this.accounts.logout(token);
  }

  legacyAvailable() {
    return this.accounts.legacyAvailable();
  }

  claimLegacy(userId: string) {
    return this.accounts.claimLegacy(userId);
  }
}
