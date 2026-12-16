# Evaluation

- The experiments discussed in the ICPM 2027 paper.
- The experiments were performed using the following versions (both tagged as `icpm27-eval`):
    - `diffrel` commit hash [`2d44b14`](https://github.com/cpitsch/diffrel/commit/2d44b14)
    - `diffrel-ui` commit hash [`8d3eacd`](https://github.com/cpitsch/diffrel-ui/commit/8d3eacd)
    - Or (for both) `git checkout icpm27-eval`
- The order management experiments (`baseline/`, `mutations/`) were run with the CLI (`diffrel-cli`, part of the `diffrel` repository) using the slurm job scripts (`slurm_job.sh`)
- The Bundestag experiment (`bundestag/`) was run in the UI
