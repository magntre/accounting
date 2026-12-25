# Platform target

What a plugin that receives calls needs to accept them, by core's token
specification. Its entry is `src/index.ts`, and it imports nothing from the rest
of this repository but the platform library. `test-vectors/` holds core's
published cases, and the tests run all of them. `proto/` holds copies of core's
definitions of the calls a target makes.

The verifier takes its clocks and its source of keys from the caller, and both
clocks count milliseconds. `authorization` holds each value of that header as its
own entry, and `deadline` is a reading of the wall clock.

`leaf` is the DER of the certificate the caller's TLS connection was made with,
and a token bound to a certificate is refused without it. `enforced` names each
restriction dimension the plugin applies, with the full method paths, such as
`/example.v1.Service/Method`, that apply it: a restricted token is refused for
any other method.

`createKeyFetcher` is that source. It fetches at the start and then every four
and a half to five minutes, gives a fetch up after 10 seconds, tries a failed one
again after 1 to 30 seconds, and lets an unknown `kid` start at most one fetch in
30 seconds. `start` makes the first fetch and begins the periodic ones, and after `stop`
nothing is fetched. `fetchKeys`
resolves with the text of the key set and gives up when its signal aborts.
`changed` hears each change between `fetched`, `fetch failing` (the last good set
still serves) and `set unusable`, with the error that caused it.

A source keeps its set fresh. A set is used for 10 minutes from
`fetchStartedAt`, a reading of the monotonic clock taken as the fetch starts, and
the verifier asks for a fetch only when a token names an unknown `kid`. The source
decides how often that makes it fetch, and how long a fetch may take.

A method asks `permit` about each object before it acts on it or returns it.

`startTarget` fetches the keys, registers the method table with the core and
listens. `startListener`, its listening part, serves a method table over TLS and
checks each call's token before the handler sees it. The table names the scopes of
every served method, and the start fails on a method without one. A handler gets
the request and the token's
claims, so the tenant comes from the token. Without a usable key set it listens
and answers `UNAVAILABLE`.

`connectTargetCore` reaches the core over TLS and reads the registration secret
anew for each registration. The registration is repeated every 25 to 35 seconds.
After `UNAVAILABLE`, `DEADLINE_EXCEEDED` or `INTERNAL` it is tried again sooner:
the wait doubles from 2 seconds to 30, and each is cut by up to half at random. A failure, the recovery and the scopes the core
ignores are logged once, not at each attempt.

The core turns scopes into the methods a token lists, and the listener checks
that list. A refused call carries its reason, as core's token specification names
it, in the `magntre-token-reason` trailer. Its status is `UNAVAILABLE` for
`KEY_SET_UNAVAILABLE`, `PERMISSION_DENIED` for `METHOD_NOT_LISTED`,
`RESTRICTION_NOT_ENFORCED` and `RESTRICTED`, and `UNAUTHENTICATED` otherwise. A handler answers with another status by throwing `CallError`, and
anything else it throws is `INTERNAL`. A `CallError` may carry trailers that
the plugin's contract names, in printable ASCII; one gRPC cannot send is
`INTERNAL`. A request is at most 16 KiB
unless the plugin sets `requestBytes`, at most 4 MiB, and a larger one is
`RESOURCE_EXHAUSTED`. A connection carries at most 100 calls at once, fewer with a
raised limit, down to 4. A request is read whole before its token is checked, so
at 4 MiB one connection can make the listener hold 16 MiB, and the 256
connections it takes at most, 4 GiB. Set no more than the largest request
needs, and with a raised limit set `connections` below 256 too.

A caller certificate that fails is judged as the handshake ends, before anything
the caller sent is read, and the connection is closed. Refused connections are
counted and logged with the cause, under the same limit as refused calls, and no
session is resumed. Such a caller sees no status, only `UNAVAILABLE` from its own
gRPC library, and retrying with the same certificate cannot succeed.
