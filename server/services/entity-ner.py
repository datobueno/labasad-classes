"""Local JSON-lines NER worker. No downloads or text normalization at runtime.

Each request supplies an explicitly selected language and an unchanged text block.
Language detection, block ownership and durable jobs belong to the Node coordinator.
"""
import json
import sys

PROTOCOL_VERSION = 1
MAX_TEXT_LENGTH = 100_000
MODELS = {"es": "es_core_news_sm", "en": "en_core_web_sm"}
CATEGORIES = {
    "es": {"PER": "person", "ORG": "organization", "LOC": "place"},
    "en": {"PERSON": "person", "ORG": "organization", "GPE": "place", "LOC": "place"},
}


def utf16_offsets(text):
    offsets = [0]
    for char in text:
        offsets.append(offsets[-1] + (2 if ord(char) > 0xFFFF else 1))
    return offsets


def mentions_from_doc(text, doc, language):
    offsets = utf16_offsets(text)
    mentions = []
    for entity in doc.ents:
        category = CATEGORIES[language].get(entity.label_)
        if category is None:
            continue
        start, end = entity.start_char, entity.end_char
        if not (0 <= start < end <= len(text)) or text[start:end] != entity.text:
            raise ValueError("INVALID_MODEL_OFFSETS")
        mentions.append({"text": entity.text, "label": entity.label_, "category": category,
                         "startOffset": offsets[start], "endOffset": offsets[end]})
    return mentions


def handle(request, models, loader):
    if not isinstance(request, dict) or request.get("version") != PROTOCOL_VERSION:
        raise ValueError("INVALID_PROTOCOL")
    language, text = request.get("language"), request.get("text")
    if language not in MODELS:
        raise ValueError("UNSUPPORTED_LANGUAGE")
    if not isinstance(text, str) or len(text) > MAX_TEXT_LENGTH:
        raise ValueError("INVALID_TEXT")
    if language not in models:
        models[language] = loader(MODELS[language])
    model = models[language]
    return {"model": MODELS[language], "modelVersion": model.meta.get("version"),
            "mentions": mentions_from_doc(text, model(text), language)}


def detect(text, detector):
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT_LENGTH:
        return {"language": None, "reason": "uncertain_language"}
    scores = detector.compute_language_confidence_values(text)
    if not scores or scores[0].value < 0.7 or (len(scores) > 1 and scores[0].value - scores[1].value < 0.2):
        return {"language": None, "reason": "uncertain_language"}
    language = scores[0].language.iso_code_639_1.name.lower()
    if language not in MODELS:
        return {"language": None, "reason": "unsupported_language"}
    # Short multilingual segments are unreliable for academic names/references.
    # Require two substantial windows confidently supporting the same other
    # language, rather than rejecting a document for a single short fragment.
    foreign_evidence = {}
    for start in range(0, len(text), 600):
        window = text[start:start + 600]
        if len(window) < 400:
            continue
        local = detector.compute_language_confidence_values(window)
        if not local or local[0].value < 0.9 or (len(local) > 1 and local[0].value - local[1].value < 0.3):
            continue
        other = local[0].language.iso_code_639_1.name.lower()
        if other != language:
            foreign_evidence[other] = foreign_evidence.get(other, 0) + len(window)
            if foreign_evidence[other] >= 1200:
                return {"language": None, "reason": "mixed_language"}
    return {"language": language, "reason": None}


def main():
    # Import lazily so deterministic offset/protocol tests need no spaCy install.
    import spacy
    from lingua import LanguageDetectorBuilder
    detector = LanguageDetectorBuilder.from_all_languages().with_low_accuracy_mode().build()
    models = {}
    for line in sys.stdin:
        request_id = None
        try:
            request = json.loads(line)
            if isinstance(request, dict):
                request_id = request.get("id")
            if not isinstance(request_id, str) or not 1 <= len(request_id) <= 80:
                raise ValueError("INVALID_REQUEST_ID")
            if request.get("version") != PROTOCOL_VERSION:
                raise ValueError("INVALID_PROTOCOL")
            result = detect(request.get("text"), detector) if request.get("operation") == "detect" else handle(request, models, spacy.load)
            response = {"id": request_id, "version": PROTOCOL_VERSION, **result}
        except Exception as error:
            # Never include source text or model exception messages in the protocol/logs.
            code = str(error) if isinstance(error, ValueError) and str(error) in {
                "INVALID_PROTOCOL", "UNSUPPORTED_LANGUAGE", "INVALID_TEXT", "INVALID_MODEL_OFFSETS", "INVALID_REQUEST_ID"
            } else "NER_FAILED"
            response = {"id": request_id, "version": PROTOCOL_VERSION, "error": code}
        print(json.dumps(response, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
