declare module 'oidc-provider' {
  import type { IncomingMessage, ServerResponse } from 'node:http';

  export type Grant = {
    addResourceScope(resource: string, scope: string): void;
    addOIDCScope(scope: string): void;
    save(): Promise<string>;
    destroy(): Promise<void>;
  };

  export type AccessToken = { accountId: string; clientId: string; grantId: string; aud: string; scope?: string };

  export default class Provider {
    constructor(issuer: string, configuration: object);
    proxy: boolean;
    on(event: 'server_error', listener: (context: { res: ServerResponse }, error: Error) => void): void;
    callback(): (request: IncomingMessage, response: ServerResponse) => Promise<void>;
    interactionDetails(request: IncomingMessage, response: ServerResponse): Promise<{ params: Record<string, string> }>;
    interactionFinished(request: IncomingMessage, response: ServerResponse, result: object): Promise<void>;
    Grant: { new (of: { accountId: string; clientId: string }): Grant; find(id: string): Promise<Grant | undefined> };
    AccessToken: { find(value: string): Promise<AccessToken | undefined> };
  }

  export const errors: { InvalidTarget: new () => Error; InvalidGrant: new (detail: string) => Error };
}
