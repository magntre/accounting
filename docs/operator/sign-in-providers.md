# Registering at a sign-in provider

Before anyone can sign in, the server is registered at each provider as a
confidential web application. The provider then gives a client id and a client
secret. The [settings](README.md#sign-in) name them.

Every provider needs:

- the redirect address `<origin>/auth/callback`, exactly, where `<origin>` is
  `ACCOUNTING_WEB_ORIGIN`;
- the authorization code flow, with the client secret;
- the scopes `openid` and `email`.

Note the day the secret ends and renew it before then: sign-in at that provider
stops when it does. The names below are those of the providers' own consoles,
which change now and then.

## Google

1. In the Google Cloud console, make or choose a project.
2. Set up the consent screen. An internal audience allows only your own
   organisation's accounts; an external one has to be published, or lists each
   test user.
3. Create an OAuth client of the type web application, with the redirect address
   under authorised redirect URIs.

| Setting | Value |
|---|---|
| `ACCOUNTING_SIGNIN_GOOGLE_ISSUER` | `https://accounts.google.com` |
| `ACCOUNTING_SIGNIN_GOOGLE_CLIENT_ID` | the client id |

## Microsoft

1. In the Microsoft Entra admin center, make an app registration.
2. Choose the accounts of one directory, and add the redirect address as a
   redirect URI of the platform web.
3. Under certificates and secrets, make a client secret and copy its value, not
   its secret id.

| Setting | Value |
|---|---|
| `ACCOUNTING_SIGNIN_MICROSOFT_ISSUER` | `https://login.microsoftonline.com/<directory id>/v2.0` |
| `ACCOUNTING_SIGNIN_MICROSOFT_CLIENT_ID` | the application (client) id |

For people of several directories, register the application for them, use
`https://login.microsoftonline.com/organizations/v2.0` as the issuer and list
the directory ids in `ACCOUNTING_SIGNIN_MICROSOFT_TENANTS`.

## Linking a user

Registering lets nobody in by itself. Each person is added with `users add` and
links their account with the code it prints, as under
[sign-in](README.md#sign-in).
