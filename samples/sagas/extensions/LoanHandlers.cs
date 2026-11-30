using MassTransit;

namespace Library.Loans;

// Handlers built in extension methods: the importer follows them like helper methods of the class, the receiver
// standing for the binder and each parameter for its argument. Overloads are told apart by their arguments.
public static class LoanHandlers
{
    public static EventActivityBinder<LoanState, LoanRequested> Lend(
        this EventActivityBinder<LoanState, LoanRequested> binder, State next) =>
        binder
            .Send(context => new ReserveCopy(context.Message.LoanId))
            .TransitionTo(next);

    public static EventActivityBinder<LoanState, T> Close<T>(
        this EventActivityBinder<LoanState, T> binder, State closed)
        where T : class =>
        binder.Close(closed, true);

    public static EventActivityBinder<LoanState, T> Close<T>(
        this EventActivityBinder<LoanState, T> binder, State closed, bool notify)
        where T : class =>
        binder
            .Publish(context => new LoanClosed(context.Saga.CorrelationId))
            .TransitionTo(closed);
}
