using MassTransit;

namespace Fancy;

// A base class of the project, in a file of its own. Give it together with FancyStateMachine.cs and the importer
// follows it: what the base declares and configures is part of the saga, read before the derived class.
public abstract class AuditedStateMachine<TInstance> : MassTransitStateMachine<TInstance>
    where TInstance : class, SagaStateMachineInstance
{
    protected AuditedStateMachine()
    {
        Event(() => FancyCancelled, x => x.CorrelateById(c => c.Message.FancyId));

        DuringAny(
            When(FancyCancelled)
                .Finalize());
    }

    public Event<FancyCancelled> FancyCancelled { get; private set; } = null!;
}
