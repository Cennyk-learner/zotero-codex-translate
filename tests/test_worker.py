import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

worker_path = Path(__file__).resolve().parents[1] / "addon/content/worker.py"
spec = importlib.util.spec_from_file_location("worker", worker_path)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class WorkerContract(unittest.TestCase):
    def test_four_layouts_including_compatibility(self):
        for order in ["lort", "ltro", "uodt", "utdo"]:
            for compat in [True, False]:
                with self.subTest(order=order, compat=compat):
                    args = worker.layout_options({"dualMode": order, "enhanceCompatibility": compat})
                    self.assertEqual(args["dual_translate_first"], order in ["ltro", "utdo"])
                    self.assertEqual(args["use_alternating_pages_dual"], order in ["uodt", "utdo"])
                    self.assertEqual(args["skip_clean"], compat)

    def test_output_selection(self):
        for mode, flags in [("dual", (False, True)), ("translation", (True, False)), ("all", (False, False))]:
            opts = worker.layout_options({"translateMode": mode})
            self.assertEqual((opts["no_dual"], opts["no_mono"]), flags)

    def test_cli_boundary(self):
        observed = []
        def fake(argv, **kwargs):
            observed.append((argv, kwargs))
            Path(argv[argv.index("--output-last-message") + 1]).write_text("译文", encoding="utf-8")
            return subprocess.CompletedProcess(argv, 0, "", "")
        with patch.object(worker.subprocess, "run", side_effect=fake):
            self.assertEqual(worker.run_codex(["codex"], {"mcp_servers":{"example":{}}},
                                              "example-model", "high", "text with punct. & quotes"), "译文")
        argv, kwargs = observed[0]
        self.assertEqual(argv[argv.index("--model") + 1], "example-model")
        self.assertIn('model_reasoning_effort="high"', argv)
        self.assertIn('mcp_servers={"example"={enabled=false}}', argv)
        self.assertIn("features.plugins=false", argv)
        self.assertNotIn(kwargs["input"], argv)
        self.assertEqual(worker.model_arguments("", ""), [])
        for args in [("--config", "low"), ("abc", "invented")]:
            with self.assertRaises(ValueError):
                worker.model_arguments(*args)

    def test_failure_and_empty_response_are_not_success(self):
        def empty(argv, **kwargs):
            Path(argv[argv.index("--output-last-message") + 1]).write_text(" ")
            return subprocess.CompletedProcess(argv, 0, "", "")
        failed = subprocess.CompletedProcess([], 1, json.dumps({"type":"turn.failed", "error":{"message":"Unsupported model"}}), "")
        with patch.object(worker.subprocess, "run", return_value=failed):
            with self.assertRaisesRegex(RuntimeError, "Unsupported model"):
                worker.run_codex(["codex"], {}, "", "", "test")
        with patch.object(worker.subprocess, "run", side_effect=empty):
            with self.assertRaisesRegex(RuntimeError, "empty"):
                worker.run_codex(["codex"], {}, "", "", "test")

    def test_completed_worker_job_is_reused_on_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp)
            (job / "output").mkdir()
            (job / "output/dual.pdf").write_bytes(b"%PDF-1.7")
            worker.write_json(job / "request.json", {})
            worker.write_json(job / "status.json", {"state":"ready", "files":{"dual":"dual.pdf"}})
            with patch("sys.argv", ["worker", "run", str(job)]), patch.object(worker, "translate") as translate:
                worker.main()
                translate.assert_not_called()
