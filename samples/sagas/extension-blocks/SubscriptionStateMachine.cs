using MassTransit;

namespace Shop.Subscriptions;

public class SubscriptionState : SagaStateMachineInstance
{
    public Guid CorrelationId { get; set; }
    public string CurrentState { get; set; } = null!;
}

public record OrderSubmitted(Guid OrderId);
public record OrderPaid(Guid OrderId);
public record OrderCancelled(Guid OrderId);
public record ReserveSeat(Guid OrderId);
public record SubscriptionChanged(Guid OrderId);

public class SubscriptionStateMachine : MassTransitStateMachine<SubscriptionState>
{
    public SubscriptionStateMachine()
    {
        InstanceState(x => x.CurrentState);

        Event(() => Submitted, x => x.CorrelateById(c => c.Message.OrderId));
        Event(() => Paid, x => x.CorrelateById(c => c.Message.OrderId));
        Event(() => Withdrawn, x => x.CorrelateById(c => c.Message.OrderId));

        Initially(
            When(Submitted).Accept(Accepted));

        During(Accepted,
            When(Paid).MoveTo(Shipping),
            When(Withdrawn).MoveTo(Cancelled));
    }

    public State Accepted { get; private set; } = null!;
    public State Shipping { get; private set; } = null!;
    public State Cancelled { get; private set; } = null!;

    public Event<OrderSubmitted> Submitted { get; private set; } = null!;
    public Event<OrderPaid> Paid { get; private set; } = null!;
    public Event<OrderCancelled> Withdrawn { get; private set; } = null!;
}
