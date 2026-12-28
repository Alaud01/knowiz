# Contributing to Knowiz

Follow the [source setup](README.md#run-from-source) and start with Demo mode. You can run the tests without provider credentials. Live searches send queries to scholarly services.

1. Branch from `main` and keep the change focused.
2. Add a regression test for a behavior change when practical. Run `pnpm typecheck`, `pnpm test` and `pnpm build`.
3. Describe the behavior, how you tested it and any platform limitations in your pull request. Use fictional topics for screenshots and examples.

Use the pinned pnpm version for dependency changes and commit the lockfile. Review new licenses and installation scripts, then run `pnpm run audit`. Keep credentials, local research, exports and signing files out of commits.

Contributions are made under the project's [MIT license](LICENSE). For vulnerabilities, follow [Security](SECURITY.md).
