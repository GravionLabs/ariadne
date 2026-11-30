using MassTransit;
using Insurance.Shared;

namespace Insurance.Claims;

public class ClaimState : SagaStateMachineInstance
{
    public Guid CorrelationId { get; set; }
    public string CurrentState { get; set; } = null!;
    public decimal Amount { get; set; }
    public Guid? ReminderToken { get; set; }
}

public record ClaimSubmitted(Guid ClaimId, decimal Amount);
public record ClaimAssessed(Guid ClaimId, bool Approved);
public record ClaimPaid(Guid ClaimId);
public record ClaimReminder(Guid ClaimId);
public record AssessmentRequested(Guid ClaimId, string Category);

public class ClaimStateMachine : AuditedStateMachine<ClaimState>
{
    private const decimal Threshold = 10_000m;

    public ClaimStateMachine()
    {
        InstanceState(x => x.CurrentState);

        Event(() => Submitted, x => x.CorrelateById(c => c.Message.ClaimId));
        Event(() => Assessed, x => x.CorrelateById(c => c.Message.ClaimId));
        Event(() => Paid, x => x.CorrelateById(c => c.Message.ClaimId));
        Event(() => Withdrawn, x => x.CorrelateById(c => c.Message.ClaimId));

        Schedule(() => Reminder, x => x.ReminderToken, s => s.Delay = Timeouts.Reminder);

        Initially(
            When(Submitted)
                .Then(c => c.Saga.Amount = c.Message.Amount)
                .If(c => c.Saga.Amount > Threshold, b => b.TransitionTo(InReview))
                .TransitionTo(Assessing)
                .PublishAsync(c =>
                {
                    var category = c.Saga.Amount > Threshold ? Timeouts.HighValue : "standard";
                    return c.Init<AssessmentRequested>(new { c.Saga.CorrelationId, Category = category });
                })
                .Schedule(Reminder, c => new ClaimReminder(c.Saga.CorrelationId)));

        During(Assessing, InReview,
            When(Assessed, c => c.Message.Approved)
                .Unschedule(Reminder)
                .TransitionTo(Paying),
            When(Assessed, c => !c.Message.Approved)
                .Escalate("rejected")
                .Finalize(),
            When(Reminder.Received)
                .Escalate(InReview));

        During(Paying,
            When(Paid)
                .Finalize());

        // Never entered, never handled: what the analyzer rules look for.
        DuringAny(
            When(Withdrawn)
                .Then(c => Console.WriteLine($"withdrawn {c.Saga.CorrelationId}")));
    }

    public State Assessing { get; private set; } = null!;
    public State InReview { get; private set; } = null!;
    public State Paying { get; private set; } = null!;
    public State Forgotten { get; private set; } = null!;

    public Event<ClaimSubmitted> Submitted { get; private set; } = null!;
    public Event<ClaimAssessed> Assessed { get; private set; } = null!;
    public Event<ClaimPaid> Paid { get; private set; } = null!;
    public Event<ClaimSubmitted> Withdrawn { get; private set; } = null!;
    public Event<ClaimPaid> Reopened { get; private set; } = null!;

    public Schedule<ClaimState, ClaimReminder> Reminder { get; private set; } = null!;
}
