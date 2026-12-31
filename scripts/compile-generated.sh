#!/usr/bin/env bash
# Generates C# from every sample diagram and compiles it against MassTransit, so the generator
# cannot emit code that does not build. The hand-written C# the importer is tested with is compiled
# too: that of every folder of samples/sagas, and that of every library sample (samples/library) next
# to the C# generated for it, each folder on its own because folders may declare the same types. Needs the .NET 10 SDK (CI installs it; it is not needed to develop Ariadne).
# Usage: scripts/compile-generated.sh [work-dir]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="${1:-$(mktemp -d)}"
cli="$root/apps/cli/dist/ariadne.mjs"
# The .NET version both projects below are compiled for: that of the SDK CI installs.
framework=net10.0
[ -f "$cli" ] || { echo "Build the CLI first: pnpm --filter @gravionlabs/ariadne build" >&2; exit 2; }

rm -rf "$work"
mkdir -p "$work/generated"
cat > "$work/Generated.csproj" <<XML
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>$framework</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>disable</ImplicitUsings>
    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="MassTransit" Version="8.*" />
  </ItemGroup>
</Project>
XML

count=0
for diagram in "$root"/docs/examples/*.saga.yaml "$root"/samples/sagas/*/*.saga.yaml; do
  name="$(basename "$diagram" .saga.yaml)"
  # One folder per diagram: every sample has its own namespace-less Contracts.cs.
  node "$cli" generate "$diagram" -o "$work/generated/$name" >/dev/null
  count=$((count + 1))
done
echo "Generated C# for $count diagrams; compiling…"
dotnet build "$work/Generated.csproj" --nologo -v q

# The hand-written C#: one project, run for each folder.
mkdir -p "$work/samples"
cat > "$work/samples/Samples.csproj" <<XML
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>$framework</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>
    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
  </PropertyGroup>
  <ItemGroup>
    <Compile Include="\$(SampleDir)/*.cs" />
    <PackageReference Include="MassTransit" Version="8.*" />
  </ItemGroup>
</Project>
XML

# Compiles the *.cs files of one folder; a folder without any is left out (returns 1).
compile_folder() {
  ls "$1"/*.cs >/dev/null 2>&1 || return 1
  echo "Compiling ${1#"$root"/}…"
  # `exit`, not the status: `set -e` does not apply in a function that is called in a condition.
  dotnet build "$work/samples/Samples.csproj" --nologo -v q -p:SampleDir="$1" || exit 1
}

sagas=0
for sample in "$root"/samples/sagas/*/; do
  if compile_folder "${sample%/}"; then sagas=$((sagas + 1)); fi
done
echo "Compiled $sagas saga sample folders."

library=0
for sample in "$root"/samples/library/*/; do
  for dir in "${sample%/}" "${sample}generated"; do
    if compile_folder "$dir"; then library=$((library + 1)); fi
  done
done
echo "Compiled $library library folders."
