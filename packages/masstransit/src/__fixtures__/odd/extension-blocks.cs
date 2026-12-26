// ODD: C# 14 extension blocks: generic with a constraint, without a receiver name, with a property, a
// static member and an operator, next to a classic extension method.
using MassTransit;

namespace Odd;

public static class BlockExtensions
{
    extension<TSaga, TMessage>(EventActivityBinder<TSaga, TMessage> binder)
        where TSaga : class, SagaStateMachineInstance
        where TMessage : class
    {
        public EventActivityBinder<TSaga, TMessage> Begin(State next) => binder.TransitionTo(next);

        public EventActivityBinder<TSaga, TMessage> End()
        {
            return binder.Finalize();
        }

        public bool Ready => true;

        public static void Nothing() { }
    }

    extension(string)
    {
        public static string Blank => "";
    }

    extension(int number)
    {
        public static int operator *(int left, string right) => number;
    }

    public static string Classic(this string text) => text;
}

public class BlockStateMachine : MassTransitStateMachine<BlockState>
{
    public BlockStateMachine()
    {
        Initially(When(Started).Begin(Working));
        During(Working, When(Stopped).End());
    }

    public State Working { get; private set; } = null!;
    public Event<Started> Started { get; private set; } = null!;
    public Event<Stopped> Stopped { get; private set; } = null!;
}
