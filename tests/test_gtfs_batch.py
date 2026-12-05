import contextlib
import importlib.util
import io
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("gtfs_builder", Path(__file__).resolve().parents[1] / "scripts/build_regional_gtfs.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class BatchTests(unittest.TestCase):
    def invoke(self, args, results):
        with patch.object(sys, "argv", ["build_regional_gtfs.py", *args]), patch("subprocess.run", side_effect=[subprocess.CompletedProcess([], code) for code in results]) as run:
            builder.main()
            return run.call_args_list

    def test_deduplication(self):
        calls = self.invoke(["--out", "/tmp/gtfs-test", "--networks", "plm-paray", "monten-bus-monteux", "plm-paray"], [0, 0])
        self.assertEqual([c.args[0][-1] for c in calls], ["plm-paray", "monten-bus-monteux"])
        self.assertTrue(all(c.args[0][-3] == "/tmp/gtfs-test" for c in calls))

    def test_continue_after_failure(self):
        with patch.object(sys, "argv", ["build_regional_gtfs.py", "--networks", "plm-paray", "uggo-gard-rhodanien"]), patch("subprocess.run", side_effect=[subprocess.CompletedProcess([], 1), subprocess.CompletedProcess([], 0)]) as run:
            with self.assertRaisesRegex(SystemExit, "plm-paray"):
                builder.main()
            self.assertEqual(run.call_count, 2)

    def test_incompatible_modes(self):
        with patch.object(sys, "argv", ["build_regional_gtfs.py", "--networks", "plm-paray", "--offline"]), patch("subprocess.run") as run, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as error:
                builder.main()
            self.assertEqual(error.exception.code, 2)
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
