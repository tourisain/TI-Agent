import argparse
import json
import sys
from pathlib import Path

from read_docx_structure import analyze  # type: ignore


def diff(before: Path, after: Path) -> dict:
    left = analyze(before)
    right = analyze(after)
    return {
        "before": str(before),
        "after": str(after),
        "summary": {
            "paragraphDelta": right["summary"]["paragraphs"] - left["summary"]["paragraphs"],
            "tableDelta": right["summary"]["tables"] - left["summary"]["tables"],
            "drawingDelta": right["summary"]["drawings"] - left["summary"]["drawings"],
            "sectionDelta": right["summary"]["sections"] - left["summary"]["sections"],
        },
        "structure": {
            "beforeSectionTypes": [s.get("type") for s in left["sections"]],
            "afterSectionTypes": [s.get("type") for s in right["sections"]],
            "beforeTitlePg": [s.get("titlePg") for s in left["sections"]],
            "afterTitlePg": [s.get("titlePg") for s in right["sections"]],
        },
        "styles": {
            "beforeUsedParagraphStyles": left["styles"]["usedParagraphStyles"],
            "afterUsedParagraphStyles": right["styles"]["usedParagraphStyles"],
        },
        "annotations": {
            "beforeComments": len(left["comments"]["definitions"]),
            "afterComments": len(right["comments"]["definitions"]),
            "beforeRevisions": left["revisions"]["counts"],
            "afterRevisions": right["revisions"]["counts"],
        },
        "references": {
            "beforeHyperlinks": len(left["hyperlinks"]),
            "afterHyperlinks": len(right["hyperlinks"]),
            "beforeBookmarks": len(left["bookmarks"]["pairs"]),
            "afterBookmarks": len(right["bookmarks"]["pairs"]),
            "beforeFieldKinds": left["fields"]["kindCountsAllParts"],
            "afterFieldKinds": right["fields"]["kindCountsAllParts"],
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Diff two DOCX files at the structure-summary level.")
    parser.add_argument("before")
    parser.add_argument("after")
    args = parser.parse_args()

    before = Path(args.before).expanduser().resolve()
    after = Path(args.after).expanduser().resolve()
    print(json.dumps(diff(before, after), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # pragma: no cover
        print(f"diff_docx_structure.py failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
