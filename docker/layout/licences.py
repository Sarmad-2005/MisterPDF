"""Refuse a layout image carrying a copyleft Python package — CON-03, LIC-03.

`scripts/check-licences.mjs` reads what npm installs; nothing here is. This is the layout
image's tripwire, run once at build time: it reads every installed distribution's declared
licence (its `License-Expression`, a short `License` field, and its trove classifiers) and
fails the build on the families that gate refuses. The set it reads is the one OI-04
reviewed by hand and `requirements.txt` pins, so a package that changes it arrives as a
reviewed diff, and this catches the one that declares itself.

It is a tripwire, not the boundary: a package that declares nothing passes it, as it would
not pass the npm gate. Review of `requirements.txt` is the boundary.
"""

import re
import sys
from importlib.metadata import distributions

FORBIDDEN = re.compile(r"\b(AGPL|GPL|SSPL|OSL|CPAL|EUPL|RPL|BUSL)(-|\b)", re.IGNORECASE)
FORBIDDEN_CLASSIFIERS = (
    "License :: OSI Approved :: GNU Affero General Public License",
    "License :: OSI Approved :: GNU General Public License",
    "License :: Other/Proprietary License",
)
# A short field is a licence's name. A long one is its text, which for permissive licences
# can mention the GPL (the GCC runtime exception bundled in a wheel) without being it.
NAME_LENGTH = 100


def refusals():
    for dist in distributions():
        meta = dist.metadata
        name = meta["Name"]
        declared = [meta.get("License-Expression") or ""]
        short = meta.get("License") or ""
        if len(short) <= NAME_LENGTH:
            declared.append(short)
        for text in declared:
            # LGPL is weak copyleft and a different question (see check-licences.mjs); the
            # negative lookbehind keeps it from reading as GPL.
            if re.search(r"(?<!L)" + FORBIDDEN.pattern, text, re.IGNORECASE):
                yield f"{name}: {text}"
        for classifier in meta.get_all("Classifier") or []:
            if classifier.startswith(FORBIDDEN_CLASSIFIERS):
                yield f"{name}: {classifier}"


def main():
    found = sorted(set(refusals()))
    for line in found:
        print(f"forbidden licence: {line}", file=sys.stderr)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
