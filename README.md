# gremlin-viewer

An open-source database viewer for Apache TinkerPop / Gremlin.

Connect to a Gremlin Server, browse vertex and edge labels with counts, page through elements,
inspect properties and relationships, explore neighborhoods on a graph canvas, and run Gremlin in
a console.

Status: under construction. See `docs/superpowers/specs/` and `docs/superpowers/plans/` for the
design and build plan.

## Development

```sh
make test      # Go unit tests + Vitest
make test-int  # integration tests against TinkerPop 3.7.4 and 3.8.1
make e2e       # Playwright end-to-end tests
make build     # web build + Go binary at bin/gremlin-viewer
```

Run locally:

```sh
./bin/gremlin-viewer --url ws://localhost:8182/gremlin
```

## License

MIT — see [LICENSE](LICENSE).
