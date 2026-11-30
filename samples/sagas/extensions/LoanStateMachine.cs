using MassTransit;

namespace Library.Loans;

public class LoanState : SagaStateMachineInstance
{
    public Guid CorrelationId { get; set; }
    public string CurrentState { get; set; } = null!;
}

public record LoanRequested(Guid LoanId);
public record BookReturned(Guid LoanId);
public record LoanOverdue(Guid LoanId);
public record ReserveCopy(Guid LoanId);
public record LoanClosed(Guid LoanId);

public class LoanStateMachine : MassTransitStateMachine<LoanState>
{
    public LoanStateMachine()
    {
        InstanceState(x => x.CurrentState);

        Event(() => Requested, x => x.CorrelateById(c => c.Message.LoanId));
        Event(() => Returned, x => x.CorrelateById(c => c.Message.LoanId));
        Event(() => Overdue, x => x.CorrelateById(c => c.Message.LoanId));

        Initially(
            When(Requested).Lend(OnLoan));

        During(OnLoan,
            When(Returned).Close(Closed),
            When(Overdue).Close(Closed, false));
    }

    public State OnLoan { get; private set; } = null!;
    public State Closed { get; private set; } = null!;

    public Event<LoanRequested> Requested { get; private set; } = null!;
    public Event<BookReturned> Returned { get; private set; } = null!;
    public Event<LoanOverdue> Overdue { get; private set; } = null!;
}
