"""Local layout sidecar. Downloads are an explicit separate command, never part of conversion."""
import argparse
import json
import os
import sys
import time
import resource
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--artifacts", required=True)
parser.add_argument("--download", action="store_true")
parser.add_argument("--pdf")
parser.add_argument("--output")
args = parser.parse_args()
artifacts = Path(args.artifacts).resolve()
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
if args.download:
    from docling.utils.model_downloader import download_models
    download_models(output_dir=artifacts, with_layout=True, with_tableformer=False,
                    with_form_field_classifier=False, with_code_formula=False,
                    with_picture_classifier=False, with_rapidocr=False, progress=True)
    sys.exit(0)

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions
from docling.datamodel.accelerator_options import AcceleratorOptions, AcceleratorDevice
from docling.document_converter import DocumentConverter, PdfFormatOption

if not artifacts.is_dir():
    raise ValueError("Local Docling model artifacts are required")
started = time.perf_counter()
options = PdfPipelineOptions(artifacts_path=artifacts, do_ocr=False, do_table_structure=False,
                             enable_remote_services=False, allow_external_plugins=False,
                             document_timeout=300,
                             accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU, num_threads=4))
converter = DocumentConverter(allowed_formats=[InputFormat.PDF], format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})
result = converter.convert(Path(args.pdf))
output = {"document": result.document.export_to_dict(), "elapsedMs": (time.perf_counter() - started) * 1000,
          "status": result.status.value,
          "peakRssBytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)}
if args.output:
    Path(args.output).write_text(json.dumps(output, ensure_ascii=False))
else:
    json.dump(output, sys.stdout, ensure_ascii=False)
