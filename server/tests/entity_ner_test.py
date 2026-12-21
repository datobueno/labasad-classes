import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location("entity_ner", Path(__file__).parents[1] / "services" / "entity-ner.py")
ner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ner)


def entity(text, start, end, label):
    return SimpleNamespace(text=text, start_char=start, end_char=end, label_=label)


class EntityNerTests(unittest.TestCase):
    def test_language_detection_ignores_short_false_segments_but_rejects_sustained_mixture(self):
        def score(language):
            return SimpleNamespace(language=SimpleNamespace(iso_code_639_1=SimpleNamespace(name=language)), value=1.0)

        class Detector:
            def compute_language_confidence_values(self, text):
                return [score("EN" if len(text) > 600 or text.startswith("E") else "ES")]

            def detect_multiple_languages_of(self, text):
                raise AssertionError("Short noisy segments must not determine document language")

        self.assertEqual(ner.detect("E" * 2400 + "S" * 600, Detector()), {"language": "en", "reason": None})
        self.assertEqual(ner.detect("E" * 2400 + "S" * 1200, Detector()), {"language": None, "reason": "mixed_language"})

    def test_unicode_and_repeated_mentions_keep_literal_offsets(self):
        text = "😀 María\n\nMaría en Madrid"
        doc = SimpleNamespace(ents=[entity("María", 2, 7, "PER"), entity("María", 9, 14, "PER"), entity("Madrid", 18, 24, "LOC")])
        mentions = ner.mentions_from_doc(text, doc, "es")
        self.assertEqual([(m["startOffset"], m["endOffset"]) for m in mentions], [(3, 8), (10, 15), (19, 25)])
        encoded = text.encode("utf-16-le")
        for mention in mentions:
            self.assertEqual(encoded[mention["startOffset"] * 2:mention["endOffset"] * 2].decode("utf-16-le"), mention["text"])

    def test_only_agreed_categories_are_returned(self):
        doc = SimpleNamespace(ents=[entity("2026", 0, 4, "DATE"), entity("NASA", 5, 9, "ORG")])
        self.assertEqual(ner.mentions_from_doc("2026 NASA", doc, "en"), [
            {"text": "NASA", "label": "ORG", "category": "organization", "startOffset": 5, "endOffset": 9}])

    def test_invalid_ranges_fail_instead_of_publishing_wrong_text(self):
        with self.assertRaisesRegex(ValueError, "INVALID_MODEL_OFFSETS"):
            ner.mentions_from_doc("Madrid", SimpleNamespace(ents=[entity("Madrid", 1, 6, "LOC")]), "es")

    def test_models_are_loaded_once_and_empty_text_is_valid(self):
        calls, cache = [], {}

        class Model:
            meta = {"version": "test"}

            def __call__(self, text):
                return SimpleNamespace(ents=[])

        def load(name):
            calls.append(name)
            return Model()

        request = {"version": 1, "language": "es", "text": ""}
        for _ in range(2):
            self.assertEqual(ner.handle(request, cache, load)["mentions"], [])
        self.assertEqual(calls, ["es_core_news_sm"])

    def test_rejects_unsupported_language_and_oversized_blocks(self):
        for patch, error in [({"language": "fr"}, "UNSUPPORTED_LANGUAGE"),
                             ({"text": "a" * 100001}, "INVALID_TEXT"),
                             ({"version": 2}, "INVALID_PROTOCOL")]:
            with self.assertRaisesRegex(ValueError, error):
                ner.handle({"version": 1, "language": "es", "text": "Madrid", **patch}, {}, lambda _: None)


if __name__ == "__main__":
    unittest.main()
