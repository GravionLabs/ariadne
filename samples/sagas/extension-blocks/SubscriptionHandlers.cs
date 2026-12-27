using MassTransit;

namespace Shop.Subscriptions;

// Handlers built in C# 14 extension blocks: the importer follows their methods like extension methods with a `this`
// parameter, the receiver of the block standing for the binder.
public static class SubscriptionHandlers
{
    extension(EventActivityBinder<SubscriptionState, OrderSubmitted> binder)
    {
        public EventActivityBinder<SubscriptionState, OrderSubmitted> Accept(State next) =>
            binder
                .Send(context => new ReserveSeat(context.Message.OrderId))
                .TransitionTo(next);
    }

    extension<T>(EventActivityBinder<SubscriptionState, T> binder)
        where T : class
    {
        public EventActivityBinder<SubscriptionState, T> MoveTo(State next)
        {
            return binder
                .Publish(context => new SubscriptionChanged(context.Saga.CorrelationId))
                .TransitionTo(next);
        }
    }
}
