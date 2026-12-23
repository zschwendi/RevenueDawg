# Contributing

Start with [the architecture and invariants](AGENTS.md). Use synthetic products, accounts, keys and transactions. Report security issues [privately](SECURITY.md).

1. Fork and branch from main. Explain the observed failure or user need.
2. Keep changes small and dependency-light. Add a regression test and document any change to the HTTP, CLI, Swift or Firestore contracts under docs/v0.1.
3. Run [the verification commands](docs/v0.1/VERIFY.md). For ledger work include a replay, conflicting owner and delayed-event case. Explain which platforms you actually tested.
4. Review the staged diff and run Gitleaks. Never include real keys, receipts, logs, identity mappings, proprietary code or personal data.

Contributions are offered under the repository's [MIT + NO CLAUDE license](LICENSE). Preserve upstream notices when redistributing dependencies.
