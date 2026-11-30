using System.Collections.Generic;
using System.Collections.Immutable;
using System.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;

namespace Ariadne.Roslyn.Analyzers;

/// <summary>Spike #632: the rules of #633 on MassTransit state machines, as far as the compiler can see them.</summary>
[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed class SagaAnalyzer : DiagnosticAnalyzer
{
    private const string Category = "Saga";

    public static readonly DiagnosticDescriptor TransitionAfterIf = new(
        "ARS001", "TransitionTo after an If that transitions",
        "The saga always ends in '{0}': the If before it enters '{1}' first, then this TransitionTo runs too; use IfElse",
        Category, DiagnosticSeverity.Warning, isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor StateNeverEntered = new(
        "ARS002", "State never entered",
        "The state '{0}' is declared but no TransitionTo enters it",
        Category, DiagnosticSeverity.Warning, isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor EventWithoutHandler = new(
        "ARS003", "Event without a handler",
        "The event '{0}' is declared but no When, Ignore or CompositeEvent uses it",
        Category, DiagnosticSeverity.Warning, isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor InitiallyStays = new(
        "ARS004", "Handler in Initially stays in the initial state",
        "This handler in Initially has no TransitionTo or Finalize: the instance stays in Initial",
        Category, DiagnosticSeverity.Warning, isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor DuringAnyWithoutTransition = new(
        "ARS005", "DuringAny without a transition",
        "This DuringAny handler has no TransitionTo or Finalize: it runs in every state and leaves the saga where it is",
        Category, DiagnosticSeverity.Info, isEnabledByDefault: true);

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics { get; } = ImmutableArray.Create(
        TransitionAfterIf, StateNeverEntered, EventWithoutHandler, InitiallyStays, DuringAnyWithoutTransition);

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();
        context.RegisterCompilationStartAction(start =>
        {
            var types = SagaTypes.From(start.Compilation);
            if (types is null) return;
            start.RegisterSymbolAction(c => Analyze(c, types), SymbolKind.NamedType);
        });
    }

    private static void Analyze(SymbolAnalysisContext context, SagaTypes types)
    {
        var type = (INamedTypeSymbol)context.Symbol;
        if (type.IsAbstract || !types.IsStateMachine(type)) return;

        var walk = new SagaWalk(context.Compilation, types);
        walk.Run(type);

        foreach (var finding in walk.Findings)
            context.ReportDiagnostic(Diagnostic.Create(finding.Rule, finding.Location, finding.Args));

        foreach (var member in walk.Members)
        {
            var location = member.Symbol.Locations.FirstOrDefault(l => l.IsInSource);
            if (location is null) continue; // declared in a referenced assembly: nothing to point at
            if (member.IsState && !walk.Entered.Contains(member.Symbol) && !walk.MaybeEntered.Contains(member.Symbol))
                context.ReportDiagnostic(Diagnostic.Create(StateNeverEntered, location, member.Symbol.Name));
            if (!member.IsState && !walk.Handled.Contains(member.Symbol) && !walk.MaybeHandled.Contains(member.Symbol))
                context.ReportDiagnostic(Diagnostic.Create(EventWithoutHandler, location, member.Symbol.Name));
        }
    }
}

public sealed class SagaTypes
{
    public required INamedTypeSymbol StateMachine { get; init; }
    public required INamedTypeSymbol State { get; init; }
    public required INamedTypeSymbol Event { get; init; }
    public required INamedTypeSymbol EventOf { get; init; }

    public static SagaTypes? From(Compilation compilation)
    {
        var machine = compilation.GetTypeByMetadataName("MassTransit.MassTransitStateMachine`1");
        var state = compilation.GetTypeByMetadataName("MassTransit.State");
        var ev = compilation.GetTypeByMetadataName("MassTransit.Event");
        var evOf = compilation.GetTypeByMetadataName("MassTransit.Event`1");
        return machine is null || state is null || ev is null || evOf is null
            ? null
            : new SagaTypes { StateMachine = machine, State = state, Event = ev, EventOf = evOf };
    }

    public bool IsStateMachine(INamedTypeSymbol type)
    {
        for (var t = type.BaseType; t is not null; t = t.BaseType)
            if (SymbolEqualityComparer.Default.Equals(t.OriginalDefinition, StateMachine)) return true;
        return false;
    }

    public bool IsState(ITypeSymbol? type) => SymbolEqualityComparer.Default.Equals(type, State);

    public bool IsEvent(ITypeSymbol? type) =>
        SymbolEqualityComparer.Default.Equals(type, Event) ||
        SymbolEqualityComparer.Default.Equals(type?.OriginalDefinition, EventOf);

    public static bool IsMassTransit(ISymbol symbol) =>
        symbol.ContainingAssembly?.Name.StartsWith("MassTransit", System.StringComparison.Ordinal) == true;
}

public readonly record struct SagaMember(ISymbol Symbol, bool IsState);

public readonly record struct Finding(DiagnosticDescriptor Rule, Location Location, object[] Args);

public enum Outcome { None, Transitions, Unknown }

/// <summary>
/// Walks the constructors of a state machine (and of its bases in this compilation) and follows helper and extension
/// methods whose source is in this compilation, six levels deep, like the tree-sitter importer. A call into a method
/// of a referenced assembly that takes a state, an event or a binder is opaque: what it does is unknown.
/// </summary>
public sealed class SagaWalk(Compilation compilation, SagaTypes types)
{
    private const int MaxDepth = 6;
    private readonly HashSet<IMethodSymbol> _visiting = new(SymbolEqualityComparer.Default);
    private readonly HashSet<(string, Location)> _reported = [];

    public List<SagaMember> Members { get; } = [];
    public HashSet<ISymbol> Entered { get; } = new(SymbolEqualityComparer.Default);
    public HashSet<ISymbol> Handled { get; } = new(SymbolEqualityComparer.Default);
    public HashSet<ISymbol> MaybeEntered { get; } = new(SymbolEqualityComparer.Default);
    public HashSet<ISymbol> MaybeHandled { get; } = new(SymbolEqualityComparer.Default);
    public List<Finding> Findings { get; } = [];
    public List<IMethodSymbol> OpaqueCalls { get; } = [];

    private sealed class Scope(Dictionary<IParameterSymbol, ISymbol?> bound)
    {
        public static readonly Scope Empty = new(new(SymbolEqualityComparer.Default));
        public ISymbol? Resolve(ISymbol? symbol) =>
            symbol is IParameterSymbol p && bound.TryGetValue(p, out var value) ? value : symbol;
    }

    public void Run(INamedTypeSymbol type)
    {
        for (var t = type; t is not null && !SagaTypes.IsMassTransit(t); t = t.BaseType)
        {
            foreach (var member in t.GetMembers())
            {
                var memberType = member switch { IPropertySymbol p => p.Type, IFieldSymbol f => f.Type, _ => null };
                if (member is IFieldSymbol { IsImplicitlyDeclared: true }) continue;
                if (types.IsState(memberType)) Members.Add(new SagaMember(member.OriginalDefinition, true));
                else if (types.IsEvent(memberType)) Members.Add(new SagaMember(member.OriginalDefinition, false));
            }
            foreach (var ctor in t.InstanceConstructors)
                foreach (var reference in ctor.DeclaringSyntaxReferences)
                    if (InCompilation(reference.SyntaxTree)) Body(reference.GetSyntax(), Scope.Empty, 0);
        }
    }

    private bool InCompilation(SyntaxTree tree) => compilation.SyntaxTrees.Contains(tree);

    private SemanticModel Model(SyntaxNode node) => compilation.GetSemanticModel(node.SyntaxTree);

    private IMethodSymbol? MethodOf(InvocationExpressionSyntax invocation, SemanticModel model)
    {
        var info = model.GetSymbolInfo(invocation);
        return (info.Symbol ?? info.CandidateSymbols.FirstOrDefault()) as IMethodSymbol;
    }

    private ISymbol? Argument(ExpressionSyntax expression, SemanticModel model, Scope scope) =>
        scope.Resolve(model.GetSymbolInfo(expression).Symbol);

    private void Body(SyntaxNode node, Scope scope, int depth)
    {
        var model = Model(node);
        foreach (var invocation in node.DescendantNodesAndSelf().OfType<InvocationExpressionSyntax>())
            Invocation(invocation, model, scope, depth);
    }

    private void Invocation(InvocationExpressionSyntax invocation, SemanticModel model, Scope scope, int depth)
    {
        var method = MethodOf(invocation, model);
        var args = invocation.ArgumentList.Arguments;
        if (method is null)
        {
            // Code that does not compile (a fragment, or while typing): fall back to the name, as "maybe".
            var name = (invocation.Expression as MemberAccessExpressionSyntax)?.Name.Identifier.ValueText
                ?? (invocation.Expression as IdentifierNameSyntax)?.Identifier.ValueText;
            if (args.Count > 0 && name == "TransitionTo") Add(MaybeEntered, Argument(args[0].Expression, model, scope));
            if (args.Count > 0 && name is "When" or "Ignore") Add(MaybeHandled, Argument(args[0].Expression, model, scope));
            return;
        }

        if (SagaTypes.IsMassTransit(method))
        {
            switch (method.Name)
            {
                case "TransitionTo" when args.Count > 0:
                    Add(Entered, Argument(args[0].Expression, model, scope));
                    CheckTransitionAfterIf(invocation, model, scope, depth);
                    break;
                case "When" or "Ignore" when args.Count > 0:
                    Add(Handled, Argument(args[0].Expression, model, scope));
                    break;
                case "CompositeEvent":
                    foreach (var arg in args.Skip(1)) Add(Handled, Argument(arg.Expression, model, scope));
                    break;
                case "Initially" or "DuringAny":
                    foreach (var arg in args)
                    {
                        if (HandlerOutcome(arg.Expression, scope, depth) != Outcome.None) continue;
                        Report(method.Name == "Initially" ? SagaAnalyzer.InitiallyStays : SagaAnalyzer.DuringAnyWithoutTransition,
                            arg.GetLocation());
                    }
                    break;
            }
            return;
        }

        if (Follow(method, invocation, model, scope, depth) is { } followed)
        {
            if (_visiting.Add(followed.Method))
            {
                Body(followed.Body, followed.Scope, depth + 1);
                _visiting.Remove(followed.Method);
            }
            return;
        }

        if (!TouchesSaga(method)) return;
        OpaqueCalls.Add(method);
        foreach (var arg in args)
        {
            var symbol = Argument(arg.Expression, model, scope);
            var symbolType = symbol switch { IPropertySymbol p => p.Type, IFieldSymbol f => f.Type, _ => null };
            if (types.IsState(symbolType)) Add(MaybeEntered, symbol);
            if (types.IsEvent(symbolType)) Add(MaybeHandled, symbol);
        }
    }

    private sealed record Followed(IMethodSymbol Method, SyntaxNode Body, Scope Scope);

    /// <summary>A helper or extension method whose source is in this compilation, with its parameters bound.</summary>
    private Followed? Follow(IMethodSymbol method, InvocationExpressionSyntax invocation, SemanticModel model, Scope scope, int depth)
    {
        if (depth >= MaxDepth) return null;
        var definition = (method.ReducedFrom ?? method).OriginalDefinition;
        var declaration = definition.DeclaringSyntaxReferences
            .Where(r => InCompilation(r.SyntaxTree))
            .Select(r => r.GetSyntax())
            .OfType<MethodDeclarationSyntax>()
            .FirstOrDefault();
        SyntaxNode? body = (SyntaxNode?)declaration?.Body ?? declaration?.ExpressionBody;
        if (declaration is null || body is null) return null;

        var bound = new Dictionary<IParameterSymbol, ISymbol?>(SymbolEqualityComparer.Default);
        var parameters = definition.Parameters;
        var offset = method.ReducedFrom is not null ? 1 : 0;
        var args = invocation.ArgumentList.Arguments;
        for (var i = 0; i < args.Count; i++)
        {
            var name = args[i].NameColon?.Name.Identifier.ValueText;
            var parameter = name is null
                ? (i + offset < parameters.Length ? parameters[i + offset] : null)
                : parameters.FirstOrDefault(p => p.Name == name);
            if (parameter is not null) bound[parameter] = Argument(args[i].Expression, model, scope);
        }
        return new Followed(definition, body, new Scope(bound));
    }

    /// <summary>Takes or returns MassTransit types (a binder, a state, an event): its effect on the saga is unknown.</summary>
    private static bool TouchesSaga(IMethodSymbol method)
    {
        static bool FromMassTransit(ITypeSymbol? t) =>
            t?.ContainingNamespace?.ToDisplayString().StartsWith("MassTransit", System.StringComparison.Ordinal) == true;
        var m = method.ReducedFrom ?? method;
        return FromMassTransit(m.ReturnType) || m.Parameters.Any(p => FromMassTransit(p.Type));
    }

    /// <summary>Whether a handler (or If branch) ends in TransitionTo/Finalize; Unknown when it calls opaque code.</summary>
    private Outcome HandlerOutcome(SyntaxNode node, Scope scope, int depth)
    {
        var model = Model(node);
        var unknown = false;
        foreach (var invocation in node.DescendantNodesAndSelf().OfType<InvocationExpressionSyntax>())
        {
            var method = MethodOf(invocation, model);
            if (method is null) { unknown = true; continue; }
            if (SagaTypes.IsMassTransit(method))
            {
                if (method.Name is "TransitionTo" or "Finalize") return Outcome.Transitions;
                continue;
            }
            if (Follow(method, invocation, model, scope, depth) is { } followed && _visiting.Add(followed.Method))
            {
                var inner = HandlerOutcome(followed.Body, followed.Scope, depth + 1);
                _visiting.Remove(followed.Method);
                if (inner == Outcome.Transitions) return inner;
                if (inner == Outcome.Unknown) unknown = true;
                continue;
            }
            if (TouchesSaga(method)) unknown = true;
        }
        return unknown ? Outcome.Unknown : Outcome.None;
    }

    private void CheckTransitionAfterIf(InvocationExpressionSyntax transition, SemanticModel model, Scope scope, int depth)
    {
        var receiver = (transition.Expression as MemberAccessExpressionSyntax)?.Expression;
        while (receiver is InvocationExpressionSyntax call)
        {
            var method = MethodOf(call, model);
            if (method is not null && SagaTypes.IsMassTransit(method) && method.Name is "If" or "IfAsync"
                && call.ArgumentList.Arguments.Count > 1
                && HandlerOutcome(call.ArgumentList.Arguments[1].Expression, scope, depth) == Outcome.Transitions)
            {
                var target = transition.ArgumentList.Arguments.FirstOrDefault()?.Expression.ToString() ?? "?";
                var inner = call.ArgumentList.Arguments[1].Expression
                    .DescendantNodes().OfType<InvocationExpressionSyntax>()
                    .FirstOrDefault(i => i.Expression is MemberAccessExpressionSyntax { Name.Identifier.ValueText: "TransitionTo" })
                    ?.ArgumentList.Arguments.FirstOrDefault()?.Expression.ToString() ?? "another state";
                Report(SagaAnalyzer.TransitionAfterIf, transition.GetLocation(), target, inner);
                return;
            }
            receiver = (call.Expression as MemberAccessExpressionSyntax)?.Expression;
        }
    }

    private void Report(DiagnosticDescriptor rule, Location location, params object[] args)
    {
        if (_reported.Add((rule.Id, location))) Findings.Add(new Finding(rule, location, args));
    }

    private static void Add(HashSet<ISymbol> set, ISymbol? symbol)
    {
        if (symbol is not null) set.Add(symbol.OriginalDefinition);
    }
}
