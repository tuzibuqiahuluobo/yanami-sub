"""Adapt source identity for the pinned core, without changing path ownership."""

from contextlib import contextmanager

from finesub.pipeline import OutputClaims

from desktop.backend.batches.item_settings import is_batch_url


class BatchOutputClaims(OutputClaims):
    def claim_source(self, source: str) -> None:
        if not is_batch_url(source):
            return super().claim_source(source)
        key = source.strip()
        # shortcut: the pinned core uses Windows normcase even for URLs.
        with self._lock:
            if key in self._sources:
                raise ValueError(f"source {source!r} is listed twice")
            self._sources.add(key)

    @contextmanager
    def claiming(self, opts):
        source = str(opts["source"]).strip()
        if not is_batch_url(source):
            with super().claiming(opts):
                yield
            return
        with self._lock:
            existing = source in self._sources
        try:
            with super().claiming(opts):
                yield
        except BaseException:
            # Core still rolls back output/artifact claims. Release only the
            # exact URL reserved by this row (not a previous duplicate).
            if not existing:
                with self._lock:
                    self._sources.discard(source)
            raise
