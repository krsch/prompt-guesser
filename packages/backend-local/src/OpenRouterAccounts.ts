import { createHash, randomBytes } from "node:crypto";

import { exchange, modelCatalog, type ImageModel } from "./adapters/OpenRouter.js";
import type { PlayerId, OpenRouterBilling } from "./core.js";
import type { Session, SessionStore } from "./session.js";

interface Account {
  readonly session: Session;
  readonly key: string;
  readonly catalog: readonly ImageModel[];
}

export class OpenRouterAccounts {
  private readonly pending = new WeakMap<
    Session,
    { readonly verifier: string; readonly expires: number }
  >();
  private readonly accounts = new WeakMap<Session, Account>();

  private readonly serverCatalog = new WeakMap<Session, readonly ImageModel[]>();
  constructor(
    private readonly sessions: SessionStore,
    private readonly serverKey?: string,
  ) {}

  get serverAvailable(): boolean {
    return Boolean(this.serverKey);
  }

  connect(session: Session, callback: string): string {
    const verifier = randomBytes(32).toString("base64url");
    this.pending.set(session, { verifier, expires: Date.now() + 600000 });
    const params = new URLSearchParams({
      callback_url: callback,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      key_label: "Prompt Guesser",
    });
    return "https://openrouter.ai/auth?" + params;
  }

  async complete(session: Session, code: string | undefined): Promise<boolean> {
    const challenge = this.pending.get(session);
    this.pending.delete(session);
    if (!code || !challenge || challenge.expires <= Date.now()) return false;
    const key = await exchange(code, challenge.verifier);
    this.accounts.set(session, { session, key, catalog: [] });
    return true;
  }

  disconnect(session: Session): void {
    this.accounts.delete(session);
    this.pending.delete(session);
  }

  get(player: PlayerId, billing: OpenRouterBilling = "personal"): Account | undefined {
    const session = this.sessions.forPlayer(player);
    if (!session) return undefined;
    if (billing === "server") {
      return this.serverKey
        ? { session, key: this.serverKey, catalog: this.serverCatalog.get(session) ?? [] }
        : undefined;
    }
    return this.accounts.get(session);
  }

  async catalog(
    session: Session,
    billing: OpenRouterBilling = "personal",
  ): Promise<readonly string[]> {
    if (billing === "server") {
      if (!this.serverKey) return [];
      const catalog = await modelCatalog(this.serverKey);
      this.serverCatalog.set(session, catalog);
      return catalog.map((m) => m.id);
    }
    const account = this.accounts.get(session);
    if (!account) return [];
    const catalog = await modelCatalog(account.key);
    if (this.accounts.get(session) !== account) return [];
    this.accounts.set(session, { ...account, catalog });
    return catalog.map((m) => m.id);
  }
}
