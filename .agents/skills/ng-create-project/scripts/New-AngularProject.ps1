<#
.SYNOPSIS
  Scaffold a new Angular 22.3+ application with the pinned Angular CLI (Vitest through ng test), strict TypeScript, oxlint/oxfmt and ESLint for templates.

.PARAMETER ProjectName
  Name for the Angular project (directory and package name).

.PARAMETER SelectorPrefix
  Component and directive selector prefix. Default: 'app'.

.PARAMETER ProjectType
  Project type: 'app' (standard application) or 'workspace' (multi-project workspace).

.PARAMETER PackageManager
  Package manager of the project: 'npm' (default) or 'pnpm'. A pnpm project pins pnpm 12 in packageManager.

.PARAMETER SkipVitest
  Pass --skip-tests to ng new (the CLI sets up Vitest through @angular/build:unit-test by default).

.PARAMETER SkipLint
  Do not set up oxlint + oxfmt + ESLint for templates + Husky via Setup-Oxc.ps1 (set up by default). Alias: -SkipEslint.

.PARAMETER OutputDirectory
  Directory in which the project folder is created. Default: current directory.
#>
param(
  [Parameter(Mandatory)][string]$ProjectName,
  [string]$SelectorPrefix = 'app',
  [ValidateSet('app', 'workspace')][string]$ProjectType = 'app',
  [ValidateSet('npm', 'pnpm')][string]$PackageManager = 'npm',
  [switch]$SkipVitest,
  [Alias('SkipEslint')][switch]$SkipLint,
  [string]$OutputDirectory = '.'
)

$ErrorActionPreference = 'Stop'
$ScriptDir = $PSScriptRoot
$TemplatesDir = Join-Path $ScriptDir '../templates'

if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
  Write-Error "npx not found. Install Node.js (see the check-prerequisites skill)."
}

Write-Host "Scaffolding Angular project: $ProjectName" -ForegroundColor Cyan

# Pinned CLI: ng new sets up Vitest through @angular/build:unit-test; the CLI writes no CLAUDE.md or .mcp.json
$ngArgs = @(
  '-y', '@angular/cli@^22.3',
  'new', $ProjectName,
  '--style', 'css',
  '--ssr', 'false',
  '--package-manager', $PackageManager,
  '--ai-config', 'none'
)
if ($SkipVitest) { $ngArgs += '--skip-tests' }
if ($SelectorPrefix -ne 'app') { $ngArgs += @('--prefix', $SelectorPrefix) }

Push-Location $OutputDirectory
try {
  npx @ngArgs
  if ($LASTEXITCODE -ne 0) { Write-Error "ng new failed (exit code $LASTEXITCODE)" }
} finally {
  Pop-Location
}

$TargetDir = Join-Path $OutputDirectory $ProjectName
Push-Location $TargetDir
try {
  # The CLI's tsconfig.json stays; only strict options it does not write are added, none is replaced
  $strictOptions = [ordered]@{
    strict                             = $true
    noImplicitOverride                 = $true
    noPropertyAccessFromIndexSignature = $true
    noImplicitReturns                  = $true
    noFallthroughCasesInSwitch         = $true
  }
  $tsconfig = Get-Content 'tsconfig.json' -Raw | ConvertFrom-Json
  $added = @()
  foreach ($name in $strictOptions.Keys) {
    if ($null -eq $tsconfig.compilerOptions.PSObject.Properties[$name]) {
      $tsconfig.compilerOptions | Add-Member -NotePropertyName $name -NotePropertyValue $strictOptions[$name]
      $added += $name
    }
  }
  if ($added.Count -gt 0) {
    Write-Host "Adding strict compiler options: $($added -join ', ')" -ForegroundColor Cyan
    $tsconfig | ConvertTo-Json -Depth 10 | Set-Content 'tsconfig.json'
  }

  # Pin the Node.js version, and pnpm in a pnpm project (templates/package.json)
  Copy-Item (Join-Path $TemplatesDir '.nvmrc') '.nvmrc' -Force
  $pins = Get-Content (Join-Path $TemplatesDir 'package.json') -Raw | ConvertFrom-Json
  $pkg = Get-Content 'package.json' -Raw | ConvertFrom-Json
  $pkg | Add-Member -NotePropertyName 'engines' -NotePropertyValue $pins.engines -Force
  if ($PackageManager -eq 'pnpm') {
    $pkg | Add-Member -NotePropertyName 'packageManager' -NotePropertyValue $pins.packageManager -Force
  }
  $pkg | ConvertTo-Json -Depth 10 | Set-Content 'package.json'

  # Set up oxlint + oxfmt + ESLint for templates + Husky (ADR 0006 of GravionLabs/skills)
  if (-not $SkipLint) {
    Write-Host "Setting up oxlint + oxfmt + Husky..." -ForegroundColor Cyan
    # installed: a sibling skill (skills-manage ng brings it along); in GravionLabs/skills: skills/ts/
    $candidates = @(
      (Join-Path $ScriptDir '../../setup-oxc-husky/scripts/Setup-Oxc.ps1'),
      (Join-Path $ScriptDir '../../../ts/setup-oxc-husky/scripts/Setup-Oxc.ps1')
    )
    $setupScript = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($setupScript) {
      & pwsh $setupScript -ProjectType angular -SelectorPrefix $SelectorPrefix
    } else {
      Write-Warning "Setup-Oxc.ps1 not found — run the setup-oxc-husky skill manually."
    }
  }

  Write-Host "`nDone! Next steps:" -ForegroundColor Green
  Write-Host "  ng serve         — start dev server at http://localhost:4200" -ForegroundColor DarkGray
  Write-Host "  ng build         — production build" -ForegroundColor DarkGray
  if (-not $SkipVitest) {
    Write-Host "  ng test          — run unit tests with Vitest (@angular/build:unit-test)" -ForegroundColor DarkGray
  }
} finally {
  Pop-Location
}
