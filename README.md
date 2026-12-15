# Diffrel UI
A UI for the Diffrel Crate. See [https://www.github.com/cpitsch/diffrel](https://www.github.com/cpitsch/diffrel)

# Development
- The UI depends on the diffrel crate via a git dependency pinned to a specific
  commit hash (`rev`).
- To develop against a local version of diffrel instead, either 1) change the
  git dependency to a path dependency, or 2) add an override to
  `src-tauri/.cargo/config.toml`:

  ```toml
  paths = ["path/to/diffrel"]
  ```

  If the dependencies of the local diffrel version are different, a `patch` can
  be used instead:

  ```toml
  [patch."https://github.com/cpitsch/diffrel"]
  diffrel = { path = "path/to/diffrel" }
  ```

  But this causes `Cargo.lock` to become "out of sync" with the actually pinned version
  of diffrel.


## Running

1. `pnpm install`
2. `pnpm tauri dev --release`

For an installer: `pnpm tauri build`

# Evaluation

- The evaluation of the technique is in `eval/`
