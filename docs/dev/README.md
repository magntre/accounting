# Development

You need Git and Docker with the Compose plugin. Nothing else runs on the host.

```sh
./dev npm ci
./dev nx typecheck connection-test
./apps/connection-test/run.sh
```

`./dev <service> <arguments>` runs `node`, `npm` or `nx` in a container with the
repository mounted. Package licences are recorded in [licenses.md](licenses.md).
