// ODD: state machines nested in classes, two levels deep, with a nested base class and extension method.
using MassTransit;

namespace Odd;

public static class Sagas
{
    public record Started(System.Guid CorrelationId);

    public class Helper { public State NotAState { get; } = null!; }

    public abstract class Audited<T> : MassTransitStateMachine<T>
        where T : class, SagaStateMachineInstance
    {
        public State Failed { get; private set; } = null!;
    }

    public static class Extensions
    {
        public static EventActivityBinder<NestedState, Started> Accept(
            this EventActivityBinder<NestedState, Started> binder, State next) =>
            binder.TransitionTo(next);
    }

    public static class Deeper
    {
        public class NestedSagaStateMachine : Audited<NestedState>
        {
            public State Working { get; private set; } = null!;
            public Event<Started> Started { get; private set; } = null!;

            public NestedSagaStateMachine()
            {
                Initially(When(Started).Accept(Working));
            }
        }
    }
}
