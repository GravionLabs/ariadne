# Spike #632: runs the tree-sitter importer, the facts tool (option a) and the analyzer (option b) on every sample
# folder and on the fixture, and writes results/ and results/summary.md. Needs the .NET SDK and a built CLI
# (pnpm --filter @ariadne/cli build). Usage: pwsh spikes/roslyn/run.ps1 [-Cli <path to ariadne.mjs>]
param([string]$Cli)
$ErrorActionPreference = 'Stop'
$env:DOTNET_CLI_UI_LANGUAGE = 'en'
$spike = $PSScriptRoot
$repo = (Resolve-Path "$spike/../..").Path
$cli = if ($Cli) { $Cli } else { "$repo/apps/cli/dist/ariadne.mjs" }
$results = "$spike/results"
Remove-Item -Recurse -Force $results -ErrorAction SilentlyContinue
New-Item -ItemType Directory $results | Out-Null

dotnet build "$spike/src/Ariadne.Roslyn.Facts" -nologo -v q | Out-Null
dotnet build "$spike/fixtures/external/Shared" -nologo -v q | Out-Null
$facts = "$spike/src/Ariadne.Roslyn.Facts/bin/Debug/net10.0/ariadne-roslyn-facts.dll"

$cases = @()
foreach ($dir in Get-ChildItem "$repo/samples/sagas" -Directory) {
  $cases += [pscustomobject]@{ Name = "sagas/$($dir.Name)"; Import = @($dir.FullName); Project = "$spike/projects/Sample.csproj"; Props = @("-p:SampleDir=$($dir.FullName)") }
}
foreach ($dir in Get-ChildItem "$repo/samples/library" -Directory) {
  foreach ($sub in @($dir.FullName, "$($dir.FullName)/generated")) {
    if (-not (Get-ChildItem $sub -Filter *.cs -File -ErrorAction SilentlyContinue)) { continue }
    $name = "library/$($dir.Name)" + $(if ($sub -like '*generated') { '/generated' } else { '' })
    # The importer reads a folder with every *.cs below it; give it the files of this folder only, like the compiler.
    $files = (Get-ChildItem $sub -Filter *.cs -File).FullName
    $cases += [pscustomobject]@{ Name = $name; Import = $files; Project = "$spike/projects/Sample.csproj"; Props = @("-p:SampleDir=$sub") }
  }
}
$claims = "$spike/fixtures/external/Claims"
$cases += [pscustomobject]@{ Name = 'fixture/claims (saga folder only, Shared as project)'; Import = @($claims); Project = "$claims/Claims.csproj"; Props = @() }
$cases += [pscustomobject]@{ Name = 'fixture/claims (both folders, Shared as project)'; Import = @("$spike/fixtures/external"); Project = "$claims/Claims.csproj"; Props = @() }
$cases += [pscustomobject]@{ Name = 'fixture/claims (Shared as DLL, like a package)'; Import = @($claims); Project = "$claims/Claims.csproj"; Props = @('-p:SharedAsDll=true') }

$rows = @()
$i = 0
foreach ($case in $cases) {
  $i++
  $slug = "{0:d2}-{1}" -f $i, ($case.Name -replace '[^\w]+', '-').Trim('-')
  Write-Host "== $($case.Name)"

  $import = & node $cli import @($case.Import) -o "$results/$slug.import" 2>&1 | ForEach-Object { "$_" }
  $warnings = @($import | Where-Object { $_ -match ': warning: ' })
  $import | ForEach-Object { $_.Replace("$repo\", '').Replace("$repo/", '').Replace('\', '/') } | Set-Content "$results/$slug.import.txt"

  $yamls = @(Get-ChildItem "$results/$slug.import" -Filter *.saga.yaml -ErrorAction SilentlyContinue).FullName
  $lint = if ($yamls) { & node $cli lint @($yamls) 2>&1 | ForEach-Object { "$_" } } else { @() }
  $lintCodes = @($lint | Where-Object { $_ -match ': (error|warning): ' } | ForEach-Object { if ($_ -match '\(([\w-]+)\)$') { $Matches[1] } })
  $sarif = "$results/$slug.sarif"
  # Some samples are fragments without their message contracts: stub the missing types (as empty records in the
  # global namespace) so the compiler sees what the importer sees, and count how many were needed.
  $props = @($case.Props)
  $stubs = @()
  if ($case.Project -like '*Sample.csproj') {
    $stubFile = "$results/stubs/$slug.cs"
    for ($round = 0; $round -lt 3; $round++) {
      dotnet build $case.Project -nologo -v q --no-incremental @props "-p:ErrorLog=$sarif%2Cversion=2.1" | Out-Null
      $missing = @((Get-Content $sarif -Raw | ConvertFrom-Json).runs[0].results |
          Where-Object { $_.ruleId -eq 'CS0246' } |
          ForEach-Object { if ($_.message.text -match "'(\w+)'") { $Matches[1] } } | Sort-Object -Unique)
      if (-not $missing) { break }
      $stubs = @($stubs + $missing | Sort-Object -Unique)
      New-Item -ItemType Directory "$results/stubs" -Force | Out-Null
      $stubs | ForEach-Object { "public record $_;" } | Set-Content $stubFile
      $props = @($case.Props) + "-p:StubFile=$stubFile"
    }
  }
  dotnet build $case.Project -nologo -v q --no-incremental @props "-p:ErrorLog=$sarif%2Cversion=2.1" | Out-Null
  $diagnostics = @()
  if (Test-Path $sarif) {
    $log = Get-Content $sarif -Raw | ConvertFrom-Json
    $diagnostics = @($log.runs[0].results | Where-Object { $_.ruleId -like 'ARS*' })
    $diagnostics | ForEach-Object { $loc = $_.locations[0].physicalLocation; "$(([uri]$loc.artifactLocation.uri).LocalPath.Replace($repo, '').Replace('\', '/').TrimStart('/')):$($loc.region.startLine): $($_.ruleId) $($_.message.text)" } | Set-Content "$results/$slug.analyzer.txt"
    Remove-Item $sarif
  }

  $json = & dotnet $facts $case.Project --root $repo @props | Out-String
  $json = $json.Replace(($repo + '\').Replace('\', '\\'), '').Replace("$repo/", '')
  $json | Set-Content "$results/$slug.facts.json"
  $f = $json | ConvertFrom-Json
  $sagas = @($f.sagas)
  $calls = @($sagas | ForEach-Object { $_.calls })
  $rows += [pscustomobject]@{
    Case            = $case.Name
    Sagas           = $sagas.Count
    Stubs           = $stubs.Count
    CompileErrors   = @($f.compileErrors).Count
    ImporterWarn    = $warnings.Count
    Lint            = (($lintCodes | Group-Object | Sort-Object Name | ForEach-Object { "$($_.Name)×$($_.Count)" }) -join ' ')
    Analyzer        = (($diagnostics | Group-Object ruleId | Sort-Object Name | ForEach-Object { "$($_.Name)×$($_.Count)" }) -join ' ')
    BaseOutside     = @($sagas | ForEach-Object { $_.baseChain } | Where-Object { $_.origin.kind -ne 'this project' -and $_.origin.assembly -notlike 'MassTransit*' }).Count
    CallsOutside    = @($calls | Where-Object { $_.origin.kind -ne 'this project' }).Count
    CallsOverloaded = @($calls | Where-Object { $_.sameArityOverloads -gt 1 }).Count
    Constants       = @($sagas | ForEach-Object { $_.constants }).Count
    DurationsNew    = @($sagas | ForEach-Object { $_.durations } | Where-Object { -not $_.importerReads -and $_.value }).Count
    Vars            = @($sagas | ForEach-Object { $_.vars }).Count
    FactsMs         = $f.totalMs
  }
}

$md = @('# Spike #632: results', '', "Generated by ``run.ps1`` on $(Get-Date -Format 'yyyy-MM-dd').", '',
  '| Case | Sagas | Stubbed types | Compile errors left | Importer warnings | Lint (errors, warnings) | Analyzer | Base outside | Calls outside | Same-arity overloads | Constants | Durations the importer cannot read | `var` | Facts ms |',
  '| --- | --: | --: | --: | --: | --- | --- | --: | --: | --: | --: | --: | --: | --: |')
foreach ($r in $rows) {
  $md += "| $($r.Case) | $($r.Sagas) | $($r.Stubs) | $($r.CompileErrors) | $($r.ImporterWarn) | $($r.Lint) | $($r.Analyzer) | $($r.BaseOutside) | $($r.CallsOutside) | $($r.CallsOverloaded) | $($r.Constants) | $($r.DurationsNew) | $($r.Vars) | $($r.FactsMs) |"
}
$md | Set-Content "$results/summary.md"
$md | Write-Host
