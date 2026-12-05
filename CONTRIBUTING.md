# Contributing to Fennec Swap

Contributions to Fennec's open-source Fractal Bitcoin primitives and documentation are welcome.

## Development Workflow

```bash
npm install
npm test
```

## Pull Request Checklist

- Keep PRs focused and include unit tests under `test/` for any math, accounting, or signature-verification changes.
- Preserve Cloudflare Workers compatibility (avoid Node-only globals like `Buffer` in `src/`).
- Never commit `.env` files, WIF keys, API keys, or local D1/SQLite snapshots.
