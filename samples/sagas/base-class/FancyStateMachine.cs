using MassTransit;

namespace Fancy;

public class FancyState : SagaStateMachineInstance
{
    public Guid CorrelationId { get; set; }
    public string CurrentState { get; set; } = null!;
}

public record FancyHappened(Guid FancyId);
public record FancyCancelled(Guid FancyId);

// Derived from a base class of the project (AuditedStateMachine.cs), not from MassTransitStateMachine itself. Given
// with that file, the importer follows the base classes; given alone, it cannot know that this is a MassTransit
// state machine, and says so.
public class FancyStateMachine : AuditedStateMachine<FancyState>
{
    public FancyStateMachine()
    {
        InstanceState(x => x.CurrentState);

        Event(() => FancyHappened, x => x.CorrelateById(c => c.Message.FancyId));

        Initially(
            When(FancyHappened)
                .TransitionTo(Done));
    }

    public State Done { get; private set; } = null!;
    public Event<FancyHappened> FancyHappened { get; private set; } = null!;
}
