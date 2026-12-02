# Owns local Markdown link, anchor and numbered section checks for the author documents.
from pathlib import Path
import re
import sys
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
# The numbered documents of docs/ are found by their names (012-plugins.md, 014-plugin-reference.md, ...); the
# files of the root are listed here, so that a link or a section reference in them is checked too.
ROOT_FILES = ["README.md", "GLOSSARY.md", "CONTRIBUTING.md", "SECURITY.md", "INVARIANTS.md"]
FILES = sorted({*(ROOT / name for name in ROOT_FILES), *ROOT.glob("docs/**/*.md"),
                *(path for path in ROOT.glob("examples/**/*.md") if "node_modules" not in path.parts)})
LINK = re.compile(r"\[[^\]\n]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
NUMBER = r"\d+(?:\.\d+)*"
SECTION = re.compile(rf"\bsections?\s+({NUMBER}(?:(?:,\s*|\s+and\s+){NUMBER})*)", re.I)
DOCUMENTS = {path.name[:3]: path for path in FILES if re.match(r"\d{3}-", path.name)}


def prose(path):
    """Keep line positions while excluding fenced examples from reference checks."""
    lines = []
    fence = None
    for line in path.read_text().splitlines():
        marker = re.match(r"\s*(`{3,}|~{3,})", line)
        if marker:
            fence = None if fence else marker[1][0]
            lines.append("")
        else:
            lines.append("" if fence else line)
    return "\n".join(lines)


def headings(path):
    """Read numbered headings and GitHub-style anchors, including duplicate suffixes."""
    numbers, anchors, seen = set(), set(), {}
    for match in re.finditer(r"^#{1,6} (.+)$", prose(path), re.M):
        title = match[1]
        number = re.match(rf"({NUMBER})\s", title)
        if number:
            numbers.add(number[1])
        slug = re.sub(r"[^\w\s-]", "", title.lower()).replace(" ", "-")
        count = seen.get(slug, 0)
        seen[slug] = count + 1
        anchors.add(f"{slug}-{count}" if count else slug)
    anchors.update(re.findall(r'<a\s+(?:id|name)="([^"]+)"', path.read_text()))
    return numbers, anchors


def target(path, value):
    """Resolve a relative link without treating URLs as local files."""
    if re.match(r"[a-zA-Z][\w+.-]*:", value) or value.startswith("//"):
        return None
    name, _, anchor = unquote(value).partition("#")
    return (path.parent / name).resolve() if name else path, anchor


def section_target(path, paragraph, match):
    """Resolve explicit document references; an unqualified section is local."""
    before, after = paragraph[:match.start()], paragraph[match.end():]
    named = re.search(r"\b(\d{3}),?\s*$", before)
    if named:
        return DOCUMENTS[named[1]]
    following = re.match(r"\s+of\s+(\[[^]]+\]\([^)]+\))", after)
    links = list(LINK.finditer(following[1] if following else before))
    if links:
        link = links[-1]
        between = before[link.end():]
        same = re.match(r"\s+of the same document", after)
        if following or same or not re.search(r"[.!?](?:\s|$)", between):
            resolved = target(path, link[1])
            if resolved and resolved[0].suffix == ".md":
                return resolved[0]
    return path


errors, links_checked, sections_checked = [], 0, 0
for path in FILES:
    text = prose(path)
    for link in LINK.finditer(text):
        resolved = target(path, link[1])
        if resolved is None:
            continue
        links_checked += 1
        dest, anchor = resolved
        if not dest.exists():
            errors.append(f"{path.relative_to(ROOT)}: missing {link[1]}")
        elif anchor and dest.suffix == ".md" and anchor not in headings(dest)[1]:
            errors.append(f"{path.relative_to(ROOT)}: missing anchor {link[1]}")
    # Each table row is a separate reference context; prose may wrap across lines.
    for paragraph in re.split(r"\n\s*\n|\n(?=\|)", text):
        for match in SECTION.finditer(paragraph):
            dest = section_target(path, paragraph, match)
            for number in re.findall(NUMBER, match[1]):
                sections_checked += 1
                if number not in headings(dest)[0]:
                    errors.append(f"{path.relative_to(ROOT)}: {match[0]} -> {dest.relative_to(ROOT)} lacks {number}")
print(f"Checked {links_checked} relative links and {sections_checked} section references in {len(FILES)} documents.")
for error in errors:
    print(error)
print(f"{len(errors)} failures.")
sys.exit(bool(errors))
