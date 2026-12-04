"""Run alongside ../colab-opt/align.py on a CUDA Colab worker.
python scripts/framework-ui/align-model.py packet.json predictions.json --batch 12
"""
import importlib.util
import json
from pathlib import Path

engine_path = Path(__file__).resolve().parent.parent / "colab-opt" / "align.py"
spec = importlib.util.spec_from_file_location("colab_alignment", engine_path)
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)
base_prompt = engine.prompt


def contextual(row, language, terms, policies):
    if not row.get("observed"):
        raise ValueError("Every candidate must have public DOM evidence")
    messages = base_prompt(row, language, terms, policies)
    evidence = [{k: item[k] for k in ("url", "kind", "surface", "action")}
                for item in row["observed"][:3]]
    messages[0]["content"] += "\nPublic UI origin and control context: " + json.dumps(evidence, ensure_ascii=False)
    draft = row["translations"].get(language)
    if draft:
        messages[0]["content"] += "\nExisting translation to review: " + draft
    messages[1]["content"] = row["key"]
    return messages


if __name__ == "__main__":
    engine.prompt = contextual
    engine.main()
