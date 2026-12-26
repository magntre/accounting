declare module 'oidc-provider' {
  import type { IncomingMessage, ServerResponse } from 'node:http';

  export type Grant = {
    addResourceScope(resource: string, scope: string): void;
    addOIDCScope(scope: string): void;
    rejectResourceScope(resource: string, scope: string): void;
    save(): Promise<string>;
    destroy(): Promise<void>;
  };

  export type AccessToken = { accountId: string; clientId: string; grantId: string; aud: string; scope?: string };

  export default class Provider {
    constructor(issuer: string, configuration: object);
    proxy: boolean;
    use(middleware: (ctx: { oidc?: { route?: string }; body: unknown }, next: () => Promise<void>) => Promise<void>): void;
    on(event: 'server_error', listener: (context: { res: ServerResponse }, error: Error) => void): void;
    callback(): (request: IncomingMessage, response: ServerResponse) => Promise<void>;
    interactionDetails(request: IncomingMessage, response: ServerResponse): Promise<{ uid: string; params: Record<string, string> }>;
    interactionResult(request: IncomingMessage, response: ServerResponse, result: object, options?: { mergeWithLastSubmission: boolean }): Promise<string>;
    Client: { find(id: string): Promise<{ clientId: string; clientName?: string; redirectUris: string[] } | undefined> };
    Grant: { new (of: { accountId: string; clientId: string }): Grant; find(id: string): Promise<Grant | undefined> };
    AccessToken: { find(value: string): Promise<AccessToken | undefined> };
  }

  export const errors: { AccessDenied: new () => Error; SessionNotFound: new (detail: string) => Error; InvalidTarget: new () => Error; InvalidGrant: new (detail: string) => Error };
}
