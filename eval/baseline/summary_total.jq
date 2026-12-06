# Sums up false positive counts among all result files
# Usage (PowerShell): jq -sf summary_total.jq (Get-ChildItem results\*.diffrel.json)
# Usage (bash/zsh): jq -sf summary_total.jq results/*.diffrel.json

{
  pairs: length,
  pairs_with_false_positives: map(select(.summary.significant_results > 0)) | length,
  false_positives: map(.summary.significant_results) | add,
  tests: map(.summary.total_results) | add
}
