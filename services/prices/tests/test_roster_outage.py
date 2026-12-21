"""Public filename lists captured from Cerberus, plus the actual empty XML."""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from bp import ingest, sources
from bp.db import SCHEMA

FIX = Path(__file__).parent / "fixtures"


class RosterOutage(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def test_source_has_no_roster(self):
        for key, count in (("ramilevy", 4301), ("osherad", 954)):
            with self.subTest(key=key):
                names = json.loads((FIX / f"{key}-20261221.json").read_text())
                self.assertEqual(len(names), count)
                session = Mock(base="https://example.test")
                session.list_names.return_value = names
                with patch.object(sources, "load_portal_user", return_value="public"):
                    with self.assertRaisesRegex(RuntimeError, "absent from source.*listed=0"):
                        sources.list_cerberus(sources.Fetcher(), key, sources.CHAINS[key].chain_id,
                                              session_factory=lambda *a, **kw: session)
                session.get.assert_not_called()

    def test_real_empty_roster_keeps_last_prices_and_date(self):
        chain = sources.CHAINS["osherad"]
        self.db.execute("INSERT INTO chains(key,chain_id,name_he,online_only,last_ok_at,prices) VALUES(?,?,?,0,?,1)",
                        (chain.key, chain.chain_id, chain.name_he, "2026-12-18"))
        self.db.execute("INSERT INTO prices VALUES('osherad','1','123',9.5,'2026-12-18')")
        file = FIX / "Stores7290103152017-000-20261220-080500.xml"
        fetch = Mock()
        fetch.get.return_value = file.read_bytes()
        refs = [sources.FileRef("stores", "roster", file.name), sources.FileRef("pricefull", "price", "p.gz")]
        result = ingest.ingest_chain(self.db, chain, None, fetch, Path(self.tmp.name), refs)
        self.assertIn("empty Stores", result["error"])
        fetch.get.assert_called_once_with("roster")
        self.assertEqual(self.db.execute("SELECT price FROM prices").fetchone(), (9.5,))
        self.assertEqual(self.db.execute("SELECT last_ok_at FROM chains").fetchone(), ("2026-12-18",))
