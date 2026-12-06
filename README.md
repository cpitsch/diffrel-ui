# Diffrel UI
A UI for the Diffrel Crate. See [https://www.github.com/cpitsch/diffrel](https://www.github.com/cpitsch/diffrel)

# Development
- The UI depends on the diffrel crate via a path dependency. Thus, the diffrel crate must first be cloned in a directory called `diffrel` next to this one.

Then:

1. `pnpm install`
2. `pnpm tauri dev --release`

For an installer: `pnpm tauri build`

# Evaluation

- The evaluation of the technique is in `eval/`
