using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Build.Locator;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.FindSymbols;
using Microsoft.CodeAnalysis.MSBuild;

// Spike #632, option a): reads a C# project with Roslyn and writes JSON facts the tree-sitter importer could use as
// hints. It does not build a diagram: it answers what syntax cannot (types, where a method really is, values).
// Usage: ariadne-roslyn-facts <project.csproj> [--root <dir>] [-p:Name=Value]...

if (args.Length == 0)
{
    Console.Error.WriteLine("usage: ariadne-roslyn-facts <project.csproj> [--root <dir>] [-p:Name=Value]...");
    return 2;
}
System.Globalization.CultureInfo.DefaultThreadCurrentUICulture = System.Globalization.CultureInfo.InvariantCulture;
System.Globalization.CultureInfo.CurrentUICulture = System.Globalization.CultureInfo.InvariantCulture;
MSBuildLocator.RegisterDefaults();
return await Facts.Run(args);

internal static partial class Facts
{
    private const int MaxDepth = 6;

    public static async Task<int> Run(string[] args)
    {
        var project = Path.GetFullPath(args[0]);
        var root = Directory.GetCurrentDirectory();
        var properties = new Dictionary<string, string>();
        for (var i = 1; i < args.Length; i++)
        {
            if (args[i] == "--root" && i + 1 < args.Length) root = Path.GetFullPath(args[++i]);
            else if (args[i].StartsWith("-p:", StringComparison.Ordinal))
            {
                var kv = args[i][3..].Split('=', 2);
                properties[kv[0]] = kv.Length > 1 ? kv[1] : "";
            }
        }

        var started = System.Diagnostics.Stopwatch.StartNew();
        using var workspace = MSBuildWorkspace.Create(properties);
        var loaded = await workspace.OpenProjectAsync(project);
        var opened = started.ElapsedMilliseconds;
        var compilation = await loaded.GetCompilationAsync() ?? throw new InvalidOperationException("no compilation");
        var errors = compilation.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error).Take(5)
            .Select(d => d.ToString()).ToList();

        var machine = compilation.GetTypeByMetadataName("MassTransit.MassTransitStateMachine`1");
        var reader = new Reader(workspace.CurrentSolution, compilation, root);
        var sagas = new List<SagaFacts>();
        if (machine is not null)
        {
            foreach (var type in AllTypes(compilation.Assembly.GlobalNamespace))
            {
                if (type.IsAbstract || !Derives(type, machine)) continue;
                sagas.Add(await reader.Saga(type, machine));
            }
        }

        var output = new
        {
            project = reader.Rel(project),
            properties,
            msBuildMs = opened,
            totalMs = started.ElapsedMilliseconds,
            compileErrors = errors,
            workspaceDiagnostics = workspace.Diagnostics.Select(d => d.Message).Take(5),
            sagas,
        };
        Console.WriteLine(JsonSerializer.Serialize(output, Json));
        return 0;
    }

    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static IEnumerable<INamedTypeSymbol> AllTypes(INamespaceSymbol ns)
    {
        foreach (var t in ns.GetTypeMembers()) yield return t;
        foreach (var child in ns.GetNamespaceMembers())
            foreach (var t in AllTypes(child)) yield return t;
    }

    private static bool Derives(INamedTypeSymbol type, INamedTypeSymbol machine)
    {
        for (var t = type.BaseType; t is not null; t = t.BaseType)
            if (SymbolEqualityComparer.Default.Equals(t.OriginalDefinition, machine)) return true;
        return false;
    }

    [GeneratedRegex(@"^TimeSpan\.From(\w+)\(\s*(\d+(?:\.\d+)?)\s*\)$")]
    internal static partial Regex ImporterDuration();
}

internal sealed record At(string File, int Line);
internal sealed record Origin(string Kind, string Assembly, At? Source);
internal sealed record BaseFact(string Type, Origin Origin);
internal sealed record MemberFact(string Name, string Kind, string DeclaredIn, Origin Origin, string? Message);
internal sealed record CallFact(At At, string Name, string Method, bool Extension, Origin Origin, int SameArityOverloads, bool Followed);
internal sealed record ValueFact(At At, string Text, string? Value, bool ImporterReads, string? Why = null);
internal sealed record VarFact(At At, string Name, string Type);
internal sealed record SagaFacts(
    string Class, At At, string Instance,
    List<BaseFact> BaseChain, List<MemberFact> Members, List<CallFact> Calls,
    List<ValueFact> Constants, List<ValueFact> Durations, List<VarFact> Vars);

internal sealed class Reader(Solution solution, Compilation compilation, string root)
{
    private const int MaxDepth = 6;

    public string Rel(string path) => Path.GetRelativePath(root, path).Replace('\\', '/');

    private At AtOf(Location location)
    {
        var span = location.GetLineSpan();
        return new At(Rel(span.Path), span.StartLinePosition.Line + 1);
    }

    /// <summary>Where a symbol comes from: this project, another project of the solution (source), or metadata only.</summary>
    private async Task<Origin> OriginOf(ISymbol symbol)
    {
        var assembly = symbol.ContainingAssembly?.Name ?? "?";
        var inThis = symbol.Locations.FirstOrDefault(l => l.IsInSource && compilation.SyntaxTrees.Contains(l.SourceTree));
        if (inThis is not null) return new Origin("this project", assembly, AtOf(inThis));
        var source = await SymbolFinder.FindSourceDefinitionAsync(symbol, solution);
        var at = source?.Locations.FirstOrDefault(l => l.IsInSource);
        return at is not null ? new Origin("project in solution", assembly, AtOf(at)) : new Origin("metadata", assembly, null);
    }

    private async Task<ISymbol> SourceOf(ISymbol symbol) =>
        symbol.Locations.Any(l => l.IsInSource) ? symbol : await SymbolFinder.FindSourceDefinitionAsync(symbol, solution) ?? symbol;

    private Compilation? CompilationOf(SyntaxTree tree)
    {
        if (compilation.SyntaxTrees.Contains(tree)) return compilation;
        var document = solution.GetDocument(tree);
        return document?.Project.GetCompilationAsync().GetAwaiter().GetResult();
    }

    private static bool IsMassTransit(ISymbol s) =>
        s.ContainingAssembly?.Name.StartsWith("MassTransit", StringComparison.Ordinal) == true;

    private static bool IsFramework(ISymbol s) =>
        s.ContainingAssembly?.Name is { } n && (n.StartsWith("System", StringComparison.Ordinal) || n == "mscorlib" || n.StartsWith("Microsoft.", StringComparison.Ordinal));

    public async Task<SagaFacts> Saga(INamedTypeSymbol type, INamedTypeSymbol machine)
    {
        var chain = new List<BaseFact>();
        for (var t = type.BaseType; t is not null; t = t.BaseType)
        {
            chain.Add(new BaseFact(t.ToDisplayString(), await OriginOf(t.OriginalDefinition)));
            if (SymbolEqualityComparer.Default.Equals(t.OriginalDefinition, machine)) break;
        }

        var stateType = compilation.GetTypeByMetadataName("MassTransit.State");
        var members = new List<MemberFact>();
        for (var t = (INamedTypeSymbol?)type; t is not null && !IsMassTransit(t); t = t.BaseType)
        {
            foreach (var m in t.GetMembers())
            {
                var mt = m switch { IPropertySymbol p => p.Type, IFieldSymbol { IsImplicitlyDeclared: false } f => f.Type, _ => null };
                if (mt is null) continue;
                string? kind = null, message = null;
                if (SymbolEqualityComparer.Default.Equals(mt, stateType)) kind = "state";
                else if (mt is INamedTypeSymbol { Name: "Event", ContainingNamespace.Name: "MassTransit" } ev)
                {
                    kind = "event";
                    message = ev.TypeArguments.FirstOrDefault()?.ToDisplayString();
                }
                if (kind is not null)
                    members.Add(new MemberFact(m.Name, kind, t.ToDisplayString(), await OriginOf(m), message));
            }
        }

        // The syntax to read: the class (all partial parts), the constructors of its bases wherever their source is
        // in the solution, and every non-MassTransit method they call that has source, six levels deep.
        var calls = new List<CallFact>();
        var constants = new List<ValueFact>();
        var durations = new List<ValueFact>();
        var vars = new List<VarFact>();
        var visited = new HashSet<SyntaxNode>();
        var queue = new Queue<(SyntaxNode Node, int Depth)>();
        foreach (var r in type.DeclaringSyntaxReferences) queue.Enqueue((await r.GetSyntaxAsync(), 0));
        for (var t = type.BaseType; t is not null && !IsMassTransit(t); t = t.BaseType)
        {
            var source = await SourceOf(t.OriginalDefinition);
            foreach (var r in source.DeclaringSyntaxReferences) queue.Enqueue((await r.GetSyntaxAsync(), 0));
        }

        while (queue.Count > 0)
        {
            var (node, depth) = queue.Dequeue();
            if (!visited.Add(node)) continue;
            var nodeCompilation = CompilationOf(node.SyntaxTree);
            if (nodeCompilation is null) continue;
            var model = nodeCompilation.GetSemanticModel(node.SyntaxTree);

            foreach (var invocation in node.DescendantNodes().OfType<InvocationExpressionSyntax>())
            {
                var info = model.GetSymbolInfo(invocation);
                if ((info.Symbol ?? info.CandidateSymbols.FirstOrDefault()) is not IMethodSymbol method) continue;
                if (IsMassTransit(method) || IsFramework(method)) continue;
                var definition = (method.ReducedFrom ?? method).OriginalDefinition;
                var origin = await OriginOf(definition);
                var sameArity = definition.ContainingType.GetMembers(definition.Name).OfType<IMethodSymbol>()
                    .Count(m => m.Parameters.Length == definition.Parameters.Length);
                var source = await SourceOf(definition);
                var declaration = source.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).OfType<MethodDeclarationSyntax>().FirstOrDefault();
                var follow = declaration is not null && depth < MaxDepth && !node.Contains(declaration);
                if (follow) queue.Enqueue((declaration!, depth + 1));
                calls.Add(new CallFact(AtOf(invocation.GetLocation()), definition.Name, definition.ToDisplayString(),
                    method.ReducedFrom is not null || definition.IsExtensionMethod, origin, sameArity, follow));
            }

            foreach (var expression in node.DescendantNodes().OfType<ExpressionSyntax>())
            {
                if (expression is LiteralExpressionSyntax || expression.Parent is MemberAccessExpressionSyntax { Name: var n } && n == expression)
                    continue;
                if (expression is IdentifierNameSyntax or MemberAccessExpressionSyntax)
                {
                    var constant = model.GetConstantValue(expression);
                    if (constant.HasValue && model.GetSymbolInfo(expression).Symbol is IFieldSymbol or ILocalSymbol)
                        constants.Add(new ValueFact(AtOf(expression.GetLocation()), expression.ToString(), Format(constant.Value), false));
                }
                if (model.GetTypeInfo(expression).Type?.ToDisplayString() != "System.TimeSpan") continue;
                if (model.GetSymbolInfo(expression).Symbol is ITypeSymbol) continue;
                if (expression.Parent is ArgumentSyntax { Parent.Parent: InvocationExpressionSyntax outer } &&
                    model.GetTypeInfo(outer).Type?.ToDisplayString() == "System.TimeSpan") continue;
                if (expression is not (InvocationExpressionSyntax or IdentifierNameSyntax or MemberAccessExpressionSyntax)) continue;
                if (expression is MemberAccessExpressionSyntax && expression.Parent is InvocationExpressionSyntax) continue;
                var text = Regex.Replace(expression.ToString(), @"\s+", " ");
                var (value, why) = await Duration(expression, model, 0);
                durations.Add(new ValueFact(AtOf(expression.GetLocation()), text, value, Facts.ImporterDuration().IsMatch(text), why));
            }

            foreach (var declaration in node.DescendantNodes().OfType<VariableDeclarationSyntax>().Where(d => d.Type.IsVar))
            {
                foreach (var v in declaration.Variables)
                {
                    if (model.GetDeclaredSymbol(v) is ILocalSymbol local)
                        vars.Add(new VarFact(AtOf(v.GetLocation()), v.Identifier.ValueText, local.Type.ToDisplayString()));
                }
            }
        }

        var at = AtOf(type.Locations.First(l => l.IsInSource));
        var instance = chain.Count > 0 ? type.BaseType!.TypeArguments.FirstOrDefault()?.ToDisplayString() ?? "?" : "?";
        for (var t = type.BaseType; t is not null; t = t.BaseType)
            if (SymbolEqualityComparer.Default.Equals(t.OriginalDefinition, machine)) instance = t.TypeArguments[0].ToDisplayString();
        return new SagaFacts(type.ToDisplayString(), at, instance, chain, members,
            Distinct(calls), Distinct(constants), Distinct(durations), vars.Distinct().ToList());
    }

    private static List<T> Distinct<T>(List<T> items) => items.Distinct().ToList();

    private static string? Format(object? value) => value switch
    {
        null => "null",
        string s => s,
        IFormattable f => f.ToString(null, System.Globalization.CultureInfo.InvariantCulture),
        _ => value.ToString(),
    };

    /// <summary>The value of a TimeSpan expression: TimeSpan.FromX(constant), or a field whose initializer is one.</summary>
    private async Task<(string? Value, string? Why)> Duration(ExpressionSyntax expression, SemanticModel model, int depth)
    {
        if (depth > MaxDepth) return (null, "too deep");
        if (expression is InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax access } invocation &&
            access.Name.Identifier.ValueText.StartsWith("From", StringComparison.Ordinal) &&
            invocation.ArgumentList.Arguments.Count == 1)
        {
            var constant = model.GetConstantValue(invocation.ArgumentList.Arguments[0].Expression);
            if (!constant.HasValue) return (null, "argument is not a constant");
            var amount = Convert.ToDouble(constant.Value, System.Globalization.CultureInfo.InvariantCulture);
            TimeSpan? span = access.Name.Identifier.ValueText switch
            {
                "FromMilliseconds" => TimeSpan.FromMilliseconds(amount),
                "FromSeconds" => TimeSpan.FromSeconds(amount),
                "FromMinutes" => TimeSpan.FromMinutes(amount),
                "FromHours" => TimeSpan.FromHours(amount),
                "FromDays" => TimeSpan.FromDays(amount),
                _ => null,
            };
            return span is { } s ? (System.Xml.XmlConvert.ToString(s), null) : (null, "unknown factory");
        }
        var symbol = model.GetSymbolInfo(expression).Symbol;
        if (symbol is IFieldSymbol or IPropertySymbol)
        {
            var source = await SourceOf(symbol);
            var syntax = source.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).FirstOrDefault();
            var initializer = syntax switch
            {
                VariableDeclaratorSyntax v => v.Initializer?.Value,
                PropertyDeclarationSyntax p => p.Initializer?.Value ?? p.ExpressionBody?.Expression,
                _ => null,
            };
            if (initializer is null)
                return (null, source.Locations.Any(l => l.IsInSource) ? "no initializer" : $"in metadata ({symbol.ContainingAssembly?.Name})");
            var other = CompilationOf(initializer.SyntaxTree);
            return other is null ? (null, "no compilation") : await Duration(initializer, other.GetSemanticModel(initializer.SyntaxTree), depth + 1);
        }
        return (null, "not a constant expression");
    }
}
