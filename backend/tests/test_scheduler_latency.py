"""Exercise the real timer without opening a bank or enqueueing financial jobs."""
import threading
import time

from app.scheduler import scheduler


def test_scheduler_starts_immediately_and_rechecks_within_one_second(monkeypatch):
    calls = []
    twice = threading.Event()

    def tick():
        calls.append(time.monotonic())
        if len(calls) >= 2:
            twice.set()

    monkeypatch.setattr(scheduler, 'tick', tick)
    timer = scheduler.AutomationScheduler()
    started = time.monotonic()
    timer.start()
    try:
        assert twice.wait(2.5), 'Due schedules must not wait for the old 30-second poll'
        assert calls[0] - started < 1
        assert calls[1] - calls[0] < 2
    finally:
        timer.stop()
