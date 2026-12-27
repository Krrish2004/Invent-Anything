"""Resolve checkout-relative references when building the standalone docs site."""

from pathlib import Path
import re
from urllib.parse import quote, urlsplit


def github_slug(value, separator):
    """Preserve the double separator around punctuation used by GitHub links."""
    return re.sub(r"[^\w -]", "", value.lower()).replace(" ", separator)


def on_config(config):
    config["mdx_configs"].setdefault("toc", {})["slugify"] = github_slug
    return config


def on_page_markdown(markdown, page, config, files):
    root = Path(config.docs_dir).parent
    source = Path(page.file.abs_src_path)
    repo = config.repo_url.rstrip("/")

    def rewrite(match):
        destination = urlsplit(match.group(1))
        if destination.scheme or not destination.path:
            return match.group(0)
        target = (source.parent / destination.path).resolve()
        if not target.is_relative_to(root) or not target.exists():
            return match.group(0)
        relative = target.relative_to(root)
        if relative.is_relative_to("docs") and not relative.is_relative_to("docs/audits"):
            return match.group(0)
        kind = "tree" if target.is_dir() else "blob"
        fragment = f"#{destination.fragment}" if destination.fragment else ""
        return f"]({repo}/{kind}/main/{quote(relative.as_posix())}{fragment})"

    return re.sub(r"\]\(([^\s)]+)\)", rewrite, markdown)
