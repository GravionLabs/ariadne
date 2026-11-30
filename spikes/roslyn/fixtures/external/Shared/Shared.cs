using MassTransit;

namespace Insurance.Shared;

// Lives in another project (or, built, in a NuGet package): the case the tree-sitter importer cannot see when it is
// given the saga's own folder only.
public abstract class AuditedStateMachine<TInstance> : MassTransitStateMachine<TInstance>
    where TInstance : class, SagaStateMachineInstance
{
    protected AuditedStateMachine()
    {
        Event(() => Archive, x => x.CorrelateById(c => c.Message.Id));

        DuringAny(
            When(Archive)
                .TransitionTo(Archived));
    }

    public State Archived { get; private set; } = null!;
    public Event<ArchiveRequested> Archive { get; private set; } = null!;
}

public record ArchiveRequested(Guid Id);

public static class SagaExtensions
{
    // Two overloads with the same number of arguments: only types tell them apart.
    public static EventActivityBinder<TInstance, TMessage> Escalate<TInstance, TMessage>(
        this EventActivityBinder<TInstance, TMessage> binder, State to)
        where TInstance : class, SagaStateMachineInstance
        where TMessage : class =>
        binder.TransitionTo(to);

    public static EventActivityBinder<TInstance, TMessage> Escalate<TInstance, TMessage>(
        this EventActivityBinder<TInstance, TMessage> binder, string reason)
        where TInstance : class, SagaStateMachineInstance
        where TMessage : class =>
        binder.Then(_ => Console.WriteLine(reason));
}

public static class Timeouts
{
    public const int ReminderMinutes = 15;
    public static readonly TimeSpan Reminder = TimeSpan.FromMinutes(ReminderMinutes);
    public const string HighValue = "high-value";
}
