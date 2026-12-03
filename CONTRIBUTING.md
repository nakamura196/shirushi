# Contributing

Thank you for your interest in Shirushi. Issues and pull requests are welcome, in English or Japanese.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting a problem

Open an [issue](https://github.com/nakamura196/shirushi/issues) with what you did, what you expected,
and what happened. A link to the page or canvas on https://shirushi.ldas.jp, and your browser, help a lot.

For a security problem, do not open an issue. See [SECURITY.md](SECURITY.md).

## Changing the code

1. Run the app locally: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
2. Keep a pull request to one change, and say why it is needed.
3. Run the same checks as CI before you open it:

   ```sh
   ./scripts/check.zsh           # types, tests, lint, CLI, contracts
   ./scripts/check.zsh --build   # adds a production build
   ```

`main` is deployed to https://shirushi.ldas.jp automatically, so a pull request is merged only after CI passes.

## License

By contributing, you agree that your contribution is licensed under the [Apache License 2.0](LICENSE),
the license of this repository.
