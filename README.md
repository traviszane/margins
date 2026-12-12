# Margins

Turn an essay's Google Doc history into a beautiful public **process page**: the final essay with
its drafts, edits, margin notes and sources. Built for writers who want to show their work, without
showing what they'd rather keep private.

- **Local-first studio.** Your drafts never leave your computer. You review everything and cut
  what's private before anything is exported.
- **Redaction you can trust.** Cuts are applied before anything else is computed, leave no trace,
  and are checked by tests that hunt for leaked text in every output file.
- **Static, fast pages** you can host on margins.traviszane.com (by request) or anywhere else.

> Status: in development. Done: parser, redaction pipeline and canary tests. Next: the process-page
> viewer, then the studio. See [docs/plan.md](docs/plan.md).

## Develop

```bash
make setup   # Node 22+, Python 3.11+
make test
```

All agent instructions live in [AGENTS.md](AGENTS.md) (Claude Code, Antigravity, Gemini CLI, Codex,
Cursor…).

## License

MIT. See [LICENSE](LICENSE).
