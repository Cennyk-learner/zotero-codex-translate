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
    def test_contextual_rule_only_changes_the_template_for_an_automatic_glossary(self):
        rule = "## Glossary\nIf a glossary is provided:\n- Always use the exact target term."
        table = "\n### Glossary: auto_extracted_glossary\n| rollout | A / B |"
        boundary = "\n## Here is the input:\n"
        source = rule + table
        prompt = rule + table + boundary + source
        changed, _, kept_source = worker.contextual_glossary_prompt(prompt).partition(boundary)
        self.assertIn("choose only the sense", changed)
        self.assertEqual(kept_source, source)
        for untouched in [None, "plain text", rule + boundary + source, rule + table,
                          rule + table.replace("auto_extracted_glossary", "manual") + boundary + source]:
            self.assertEqual(worker.contextual_glossary_prompt(untouched), untouched)

    def test_glossary_and_concurrency_defaults_and_saved_jobs(self):
        self.assertFalse(worker.layout_options({})["auto_extract_glossary"])
        self.assertTrue(worker.layout_options({"autoExtractGlossary": True})["auto_extract_glossary"])
        self.assertEqual(worker.request_concurrency({}), 4)
        for value, expected in [(1, 1), (6, 6), (100, 8), (-1, 1), (True, 4), ("bad", 4)]:
            with self.subTest(value=value):
                self.assertEqual(worker.request_concurrency({"requestConcurrency": value}), expected)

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
        self.assertFalse(any(arg.startswith("service_tier=") for arg in argv))
        self.assertEqual(worker.model_arguments("", ""), [])
        for args in [("--config", "low"), ("abc", "invented"), ("abc", "low", "invented")]:
            with self.assertRaises(ValueError):
                worker.model_arguments(*args)

    def test_speed_is_an_independent_cli_override(self):
        def fake(argv, **kwargs):
            Path(argv[argv.index("--output-last-message") + 1]).write_text("ok")
            return subprocess.CompletedProcess(argv, 0, "", "")
        for tier in ("default", "fast"):
            with self.subTest(tier=tier), patch.object(worker.subprocess, "run", side_effect=fake) as run:
                worker.run_codex(["codex"], {}, "sample", "medium", "text", tier)
                argv = run.call_args.args[0]
                self.assertIn('model_reasoning_effort="medium"', argv)
                self.assertIn(f'service_tier="{tier}"', argv)
                self.assertEqual(worker.model_arguments("", "", tier), ["-c", f'service_tier="{tier}"'])

    def test_runtime_check_uses_the_translation_tier(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp)
            worker.write_json(job / "request.json", dict(translateModel="sample", reasoningEffort="low",
                                                         serviceTier="fast"))
            with patch("sys.argv", ["worker", "check", str(job)]), patch.object(worker, "check_engine"), \
                    patch.object(worker, "codex_command", return_value=["codex"]), \
                    patch.object(worker, "read_config", return_value={}), patch.object(worker.subprocess, "run"), \
                    patch.object(worker, "run_codex", return_value="ok") as call:
                worker.main()
            self.assertEqual(call.call_args.args[2:4], ("sample", "low"))
            self.assertEqual(call.call_args.args[-1], "fast")
            self.assertEqual(json.loads((job / "status.json").read_text(encoding="utf-8"))["state"], "ready")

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

    def test_explicit_fast_surfaces_a_cli_tier_warning(self):
        message = "Configured service tier `priority` is not advertised as supported for model `sample` and will be omitted from requests."
        def fake(argv, **kwargs):
            Path(argv[argv.index("--output-last-message") + 1]).write_text("ok")
            event = {"type": "item.completed", "item": {"type": "error", "message": message}}
            return subprocess.CompletedProcess(argv, 0, json.dumps(event), "")
        with patch.object(worker.subprocess, "run", side_effect=fake):
            with self.assertRaisesRegex(RuntimeError, "supports Fast"):
                worker.run_codex(["codex"], {}, "sample", "medium", "text", "fast")
            self.assertEqual(worker.run_codex(["codex"], {}, "sample", "medium", "text"), "ok")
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
