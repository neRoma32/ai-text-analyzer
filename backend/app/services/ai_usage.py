"""Спільний для локальних процесів облік розпочатих генерацій."""

import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timedelta


class Denied(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class Usage:
    used: int | None
    code: str | None = None
    retry_at: float | None = None


class UsageLedger:
    def __init__(self, config, clock=time.time):
        self.path = config.USAGE_PATH
        self.daily = config.AI_DAILY_LIMIT
        self.rate = config.AI_RATE_LIMIT
        self.window = config.AI_WINDOW_SECONDS
        self.clock = clock

    def reserve(self):
        status = self.status(reserve=True)
        if status.code:
            raise Denied(status.code)

    def status(self, *, reserve=False):
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(self.path, timeout=2)) as db, db:
                # Час читаємо після отримання блокування, включно на межі доби.
                db.execute("BEGIN IMMEDIATE")
                db.execute("CREATE TABLE IF NOT EXISTS attempts (started REAL NOT NULL)")
                now = self.clock()
                midnight = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0, fold=0)
                start = midnight.timestamp()
                recent = now - self.window
                used, count, latest = db.execute(
                    """SELECT count(*) FILTER (WHERE started >= ?),
                              count(*) FILTER (WHERE started > ?), max(started) FROM attempts""",
                    (start, recent),
                ).fetchone()
                if latest is not None and latest > now:
                    return Usage(None, "storage")
                if self.daily <= 0 or self.rate <= 0 or not 1 <= self.window <= 86400:
                    return Usage(used, "zero_budget")

                code = retry_at = None
                if count >= self.rate:
                    # Після зменшення ліміту може знадобитися звільнити кілька місць.
                    oldest = db.execute(
                        "SELECT started FROM attempts ORDER BY started DESC LIMIT 1 OFFSET ?",
                        (self.rate - 1,),
                    ).fetchone()[0]
                    code, retry_at = "frequency", oldest + self.window
                if used >= self.daily:
                    code = "budget"
                    retry_at = max(retry_at or 0, (midnight + timedelta(days=1)).timestamp())
                if reserve and not code:
                    db.execute("DELETE FROM attempts WHERE started < ?", (min(start, now - 86400),))
                    db.execute("INSERT INTO attempts VALUES (?)", (now,))
                return Usage(used, code, retry_at)
        except (OSError, sqlite3.Error, OverflowError):
            return Usage(None, "storage")
