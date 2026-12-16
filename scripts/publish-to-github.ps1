param(
  [string]$RepoName = "PDFToolbox-WASM",
  [ValidateSet("public", "private")]
  [string]$Visibility = "public"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path ".git")) {
  git init -b main
}

git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git commit -m "feat: initial production release of PDFToolbox-WASM (Phases 1-6)"
}

if (Get-Command gh -ErrorAction SilentlyContinue) {
  gh repo create $RepoName --$Visibility --source=. --remote=origin --push
  Write-Host "Done! Enable Settings -> Pages -> GitHub Actions to publish live."
} else {
  Write-Host "GitHub CLI (gh) not found."
  Write-Host "Create an empty repo at https://github.com/new named $RepoName, then run:"
  Write-Host "  git remote add origin https://github.com/YOUR_USERNAME/$RepoName.git"
  Write-Host "  git push -u origin main"
}
