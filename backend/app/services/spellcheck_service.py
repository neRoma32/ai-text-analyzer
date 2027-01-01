"""One serialized spelling worker per Backend process, created on demand."""
import asyncio
import ctypes
import multiprocessing
import os
import shutil
import signal
import time
from contextlib import suppress

from app.core.config import settings


def run_worker(pipe):
    # A missing/broken adapter must not prevent importing the API.
    try:
        from app.services.spell_worker import serve
    except Exception:
        pipe.close()
        return
    serve(pipe)


class SpellingFailure(Exception):
    pass


def windows_job(process):
    # Assign before sending "start", so even a hung constructor can be stopped
    # together with its descendants. On Windows sentinel is the process HANDLE.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = ctypes.c_void_p
    job = ctypes.c_void_p(kernel.CreateJobObjectW(None, None))
    if not job:
        raise ctypes.WinError(ctypes.get_last_error())
    if not kernel.AssignProcessToJobObject(job, ctypes.c_void_p(process.sentinel)):
        error = ctypes.get_last_error()
        kernel.CloseHandle(job)
        raise ctypes.WinError(error)
    return kernel, job


def terminate_job(kernel, job):
    # TerminateJobObject initiates termination. Waiting just for the Python
    # process is not enough: Java can still be exiting at that point.
    class Accounting(ctypes.Structure):
        _fields_ = [
            ("times", ctypes.c_int64 * 4),
            ("page_faults", ctypes.c_uint32),
            ("total", ctypes.c_uint32),
            ("active", ctypes.c_uint32),
            ("terminated", ctypes.c_uint32),
        ]

    try:
        if not kernel.TerminateJobObject(job, 1):
            raise ctypes.WinError(ctypes.get_last_error())
        stats = Accounting()
        deadline = time.monotonic() + 5
        while True:
            # JobObjectBasicAccountingInformation = 1
            if not kernel.QueryInformationJobObject(
                job, 1, ctypes.byref(stats), ctypes.sizeof(stats), None
            ):
                raise ctypes.WinError(ctypes.get_last_error())
            if not stats.active:
                return
            if time.monotonic() >= deadline:
                raise TimeoutError("LanguageTool job did not stop")
            time.sleep(0.01)
    finally:
        kernel.CloseHandle(job)


class Worker:
    def __init__(self, target):
        ctx = multiprocessing.get_context("spawn")
        self.pipe, child = ctx.Pipe()
        self.process = ctx.Process(target=target, args=(child,), daemon=True)
        self.job = None
        try:
            self.process.start()
            if os.name == "nt":
                self.job = windows_job(self.process)
        except Exception:
            self.stop()
            raise
        finally:
            child.close()

    def exchange(self, value):
        self.pipe.send(value)
        return self.pipe.recv()

    def stop(self, graceful=False):
        process = self.process
        try:
            if process.pid is None:
                return
            if graceful and process.is_alive():
                with suppress(OSError):
                    self.pipe.send(None)
                process.join(2)
            if self.job:
                terminate_job(*self.job)
            elif os.name != "nt":
                with suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
        finally:
            if process.is_alive():
                process.kill()
            if process.pid is not None:
                process.join()
            self.pipe.close()
            process.close()


class SpellCheckService:
    def __init__(self, *, target=run_worker, startup=30, timeout=10, cooldown=60):
        self.target = target
        self.startup = startup
        self.timeout = timeout
        self.cooldown = cooldown
        self.enabled = settings.LANGUAGETOOL_ENABLED
        self.lock = asyncio.Lock()
        self.worker = None
        self.retry_at = 0
        self.failure = None
        self.state = "idle"

    def status(self):
        if not self.enabled:
            return "disabled"
        if self.failure and time.monotonic() >= self.retry_at:
            return "idle"
        if self.state == "ready" and (not self.worker or not self.worker.process.is_alive()):
            return "unavailable"
        return self.state

    async def _stop(self, graceful=False):
        worker, self.worker = self.worker, None
        if worker:
            await asyncio.to_thread(worker.stop, graceful)

    async def close(self):
        async with self.lock:
            await self._stop(graceful=True)
            self.state = "idle"
            self.failure = None

    async def get_detailed_stats(self, text):
        if not self.enabled:
            raise SpellingFailure("disabled")
        try:
            await asyncio.wait_for(self.lock.acquire(), self.startup + self.timeout)
        except TimeoutError:
            raise SpellingFailure("busy") from None
        try:
            if self.failure and time.monotonic() < self.retry_at:
                raise SpellingFailure(self.failure)
            self.failure = None
            return await self._check(text)
        finally:
            self.lock.release()

    async def _check(self, text):
        try:
            if not self.worker:
                self.state = "starting"
                if not shutil.which("java"):
                    raise SpellingFailure("java_missing")
                self.worker = Worker(self.target)
                await asyncio.wait_for(
                    asyncio.to_thread(self.worker.exchange, "start"), self.startup
                )
                self.state = "ready"
            return await asyncio.wait_for(
                asyncio.to_thread(self.worker.exchange, text), self.timeout
            )
        except asyncio.CancelledError:
            self.state = "idle"
            await self._stop()
            raise
        except Exception as exc:
            if isinstance(exc, SpellingFailure):
                code = exc.args[0]
            elif isinstance(exc, TimeoutError):
                code = "start_timeout" if self.state == "starting" else "check_timeout"
            else:
                code = "start_failed" if self.state == "starting" else "spelling"
            # A cancelled await alone leaves a blocked pipe reader and JVM alive.
            self.state = "unavailable"
            self.failure = code
            try:
                await self._stop()
            finally:
                self.retry_at = time.monotonic() + self.cooldown
            raise SpellingFailure(code) from None


spell_service = SpellCheckService()
