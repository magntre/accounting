# Platform target

What a plugin that receives calls needs to accept them: so far the verifier of
core's token specification, with its restrictions, and the reading of the key set.
Its entry is `src/index.ts`, and it imports nothing from the rest of this
repository. `test-vectors/` holds core's published cases, and the tests run all
of them.

The verifier takes its clocks and its source of keys from the caller, and both
clocks count milliseconds. `authorization` holds each value of that header as its
own entry, and `deadline` is a reading of the wall clock.

`leaf` is the DER of the certificate the caller's TLS connection was made with,
and a token bound to a certificate is refused without it. `enforced` names each
restriction dimension the plugin applies, with the full method paths, such as
`/example.v1.Service/Method`, that apply it: a restricted token is refused for
any other method.

The source keeps its set fresh. A set is used for 10 minutes from
`fetchStartedAt`, a reading of the monotonic clock taken as the fetch starts, and
the verifier asks for a fetch only when a token names an unknown `kid`. The source
decides how often that makes it fetch, and how long a fetch may take.

A method asks `permit` about each object before it acts on it or returns it.
