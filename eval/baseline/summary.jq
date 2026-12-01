# Gets the count of false positives per result file
# Usage (PowerShell): jq -rf .\summary.jq (Get-ChildItem .\results\*.diffrel.json)
# Usage (bash/zsh): jq -rf ./summary.jq results/*.diffrel.json
input_filename + ": " + (.summary.significant_results | tostring) + " / " + (.summary.total_results | tostring)
