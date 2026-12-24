# IDE Tools
Tools for working with Toit in different IDEs

## VS Code
See [vscode/README.md](vscode/README.md).

## Vim
See [vim/README.md](start/vim/README.md).

# Language Server
Toit has a language server that can be used with any editor that supports the
Language Server Protocol (LSP).

If you are using [Jaguar](https://github.com/toitlang/jaguar), you can invoke
the language server by calling `jag toit lsp`. Make sure to have called
`jag setup` before.

If you are using the [SDK](https://github.com/toitlang/toit) directly, use the
following command to start the language server:

```
toit tool lsp
```

## Development
To have automatic checks for copyright and MIT notices, run

```
$ git config core.hooksPath .githooks
```

If a file doesn't need a copyright/MIT notice, use the following to skip
the check:
```
git commit --no-verify
```
