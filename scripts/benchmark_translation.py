"""Compare real Codex settings through the bundled PDF worker on authored English text.

Run with the BabelDOC Python environment and a signed-in CLI. This uses model quota.
Each tier/effort pair translates the entire sample twice. Results stay in .test-work.
"""
import argparse
import asyncio
from collections import Counter
import importlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
from unittest.mock import patch

import pymupdf

ROOT = Path(__file__).resolve().parents[1]
ARMS = [("fast", "low"), ("default", "medium"), ("fast", "high"),
        ("fast", "max"), ("fast", "medium"), ("default", "max")]
STANDARD_CONTROLS = [("default", "low"), ("default", "high")]
PAGES = [
    ("Training protocol", [
        "Each joint is a point on the skeleton. Joint training updates both the encoder and the decoder, whereas a joint angle is measured between two bones. We call the binary switch that holds a planted foot in place the contact latch. The set of possible support locations is the anchor bank.",
        "The reported error fell from 12.4 mm to 10.1 mm at 200 ms, but rose from 18.0 mm to 19.3 mm at 800 ms. The gain at the shorter horizon does not imply an improvement at the longer horizon. Only trials with a valid reference pose entered the average."]),
    ("Ablation study", [
        "A rollout feeds a sequence of predicted poses back into the decoder. Disabling the contact latch lets the ankle drift even when the anchor bank contains a valid support location. Removing the anchor bank leaves the switch active but gives it no location to select.",
        "The baseline used neither the contact labels nor the extra sensor. Adding the sensor alone did not significantly reduce error (p = 0.08). This observation does not establish that the two methods are equivalent. We kept the held-out subjects separate from the training subjects."]),
    ("Deployment and uncertainty", [
        "In the deployment log, rollout means releasing the software to a second laboratory. This rollout was delayed by two weeks. In our pose evaluation a rollout instead denotes repeated prediction, and a joint angle is still measured between two bones. The contact latch and the anchor bank have separate roles.",
        "Sensitivity was 92%, not 29%. The 95% confidence interval for the difference extended from -0.4 to 1.2 mm and included zero. As described in [7], the estimate is conditional on ground contact. It should not be generalized to airborne frames."]),
]


def make_pdf(path):
    with pymupdf.open() as doc:
        for title, paragraphs in PAGES:
            page = doc.new_page(width=612, height=792)
            page.insert_text((56, 104), title, fontsize=19, fontname="hebo")
            for i, paragraph in enumerate(paragraphs):
                top = 151 + i * 160
                if page.insert_textbox((56, top, 550, top + 150), paragraph,
                                       fontsize=13, fontname="tiro", lineheight=1.4) < 0:
                    raise RuntimeError("Paragraph does not fit: " + title)
        doc.save(path)


def save(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def trial(pdf, job, model, tier, effort):
    from babeldoc import const
    with patch.object(const, "CACHE_FOLDER", job / "cache"):
        importlib.import_module("babeldoc.translator.cache")
    spec = importlib.util.spec_from_file_location("worker", ROOT / "addon/content/worker.py")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    invoke = worker.run_codex
    records, usage = [], Counter()
    lock = threading.Lock()

    def call(command, config, model, effort, prompt, service_tier=""):
        start = time.perf_counter()
        answer = invoke(command, config, model, effort, prompt, service_tier)
        with lock:
            records.append(dict(prompt=prompt, answer=answer,
                                seconds=round(time.perf_counter() - start, 2)))
        return answer

    def run_cli(*args, **kwargs):
        result = subprocess.run(*args, **kwargs)
        for line in result.stdout.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "turn.completed":
                with lock:
                    usage.update({k: v for k, v in event.get("usage", {}).items() if type(v) is int})
        return result

    worker.run_codex = call
    worker.subprocess = SimpleNamespace(run=run_cli)
    start = time.perf_counter()
    asyncio.run(worker.translate(job, dict(attachmentPath=str(pdf), targetLanguage="zh-CN",
        translateModel=model, reasoningEffort=effort, serviceTier=tier, translateMode="dual",
        requestConcurrency=4, autoExtractGlossary=False)))
    seconds = round(time.perf_counter() - start, 2)
    with pymupdf.open(job / "output/dual.pdf") as doc:
        if len(doc) != len(PAGES) or not records:
            raise RuntimeError("Missing translated pages or model calls")
        pages = [p.get_text(clip=pymupdf.Rect(p.rect.width / 2, 0, p.rect.width, p.rect.height)) for p in doc]
    save(job / "calls.json", records)
    save(job / "result.json", dict(model=model, tier=tier, effort=effort, seconds=seconds,
                                   calls=len(records), usage=dict(usage), pages=pages))


def run_arms(out, model, order, first=1):
    pdf = out / "sample.pdf"
    for index, (tier, effort) in enumerate(order, first):
        job = out / f"{index:02d}-{tier}-{effort}"
        job.mkdir()
        print(f"Trial {index}: {tier} {effort}", flush=True)
        with (job / "worker.log").open("w", encoding="utf-8") as log:
            process = subprocess.run([sys.executable, "-X", "utf8", __file__, "--model", model,
                                     "--trial", str(pdf), str(job), tier, effort],
                                     cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
        if process.returncode:
            raise RuntimeError(f"Trial failed. See {job / 'worker.log'}")
        result = json.loads((job / "result.json").read_text(encoding="utf-8"))
        print(f"  {result['seconds']} s, {result['calls']} model calls", flush=True)


def collect_results(out):
    records = [json.loads(path.read_text(encoding="utf-8")) for path in sorted(out.glob("*/result.json"))]
    save(out / "results.json", records)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default="gpt-6.2-sol")
    parser.add_argument("--trial", nargs=4, metavar=("PDF", "JOB", "TIER", "EFFORT"),
                        help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.trial:
        pdf, job, tier, effort = args.trial
        trial(Path(pdf), Path(job), args.model, tier, effort)
        return
    work = ROOT / ".test-work"
    work.mkdir(exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix="translation-benchmark-", dir=work))
    make_pdf(out / "sample.pdf")
    order = ARMS + ARMS[::-1] + STANDARD_CONTROLS + STANDARD_CONTROLS[::-1]
    print(out, flush=True)
    run_arms(out, args.model, order)
    collect_results(out)


if __name__ == "__main__":
    main()
