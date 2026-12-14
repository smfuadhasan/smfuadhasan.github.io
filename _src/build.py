#!/usr/bin/env python3
"""Builds the site. Edit content.json, then run: python3 _src/build.py"""
import json, html, pathlib, shutil, re
import urllib.request, urllib.error
ROOT = pathlib.Path(__file__).resolve().parent.parent
C = json.loads((ROOT / "_src/content.json").read_text(encoding="utf-8"))

def decode(v):
    k, x = next(iter(v.items()))
    if k == "mapValue": return {a: decode(b) for a, b in x.get("fields", {}).items()}
    if k == "arrayValue": return [decode(a) for a in x.get("values", [])]
    if k == "integerValue": return int(x)
    if k == "nullValue": return ""
    return x

def load_firestore():
    """Replace the file content with what was saved in the admin panel."""
    cfg = json.loads((ROOT / "malik/config.json").read_text(encoding="utf-8"))
    if not cfg.get("projectId") or not cfg.get("apiKey"):
        print("Firebase not set up yet, using content.json"); return
    base = f'https://firestore.googleapis.com/v1/projects/{cfg["projectId"]}/databases/(default)/documents'
    try:
        with urllib.request.urlopen(f'{base}/site/content?key={cfg["apiKey"]}', timeout=60) as r:
            C.update({k: decode(v) for k, v in json.load(r).get("fields", {}).items()})
    except urllib.error.HTTPError as err:
        if err.code != 404: raise
        print("Nothing saved in the admin panel yet, using content.json"); return
    query = {"structuredQuery": {"from": [{"collectionId": "posts"}], "where": {"fieldFilter": {
        "field": {"fieldPath": "published"}, "op": "EQUAL", "value": {"booleanValue": True}}}}}
    req = urllib.request.Request(f'{base}:runQuery?key={cfg["apiKey"]}', json.dumps(query).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        found = [x["document"] for x in json.load(r) if "document" in x]
    posts = [{**{k: decode(v) for k, v in d["fields"].items()}, "slug": d["name"].rsplit("/", 1)[1]} for d in found]
    C["posts"] = sorted(posts, key=lambda x: x.get("date", ""), reverse=True)

load_firestore()

def slugify(text, used):
    s = re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-") or "item"
    n, out = 2, s
    while out in used: out, n = f"{s}-{n}", n + 1
    used.add(out); return out

for key in ("projects", "posts"):
    used = set()
    for item in C[key]: item["slug"] = slugify(item.get("slug") or item.get("title"), used)

# remove old item pages so deleted or unpublished ones disappear
for folder in ("projects", "writing"):
    for child in (ROOT / folder).glob("*"):
        if child.is_dir(): shutil.rmtree(child)
BASE = "https://smfuadhasan.github.io"
e = lambda s: html.escape(str(s), quote=True)
NAV = [("/", "Home"), ("/cv/", "CV"), ("/projects/", "Projects"), ("/certifications/", "Certifications"), ("/writing/", "Writing"), ("/gallery/", "Gallery")]
pages = []

def link(url, text, cls=""):
    ext = ' target="_blank" rel="noopener"' if url.startswith("http") else ""
    c = f' class="{cls}"' if cls else ""
    return f'<a href="{e(url)}"{c}{ext}>{e(text)}</a>'

def page(path, title, desc, body, extra=""):
    full = C["name"] if path == "/" else f'{title} | {C["name"]}'
    cur = lambda u: ' aria-current="page"' if (u == path or (u != "/" and path.startswith(u))) else ""
    nav = "".join(f'<a href="{u}"{cur(u)}>{t}</a>' for u, t in NAV)
    doc = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{e(full)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{BASE}{path}">
<meta property="og:title" content="{e(full)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{BASE}{path}">
<meta property="og:image" content="{e(C["photo"])}">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Noto+Serif+Bengali:wght@400;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/style.css">
{extra}</head>
<body>
<header><div class="wrap bar"><a class="brand" href="/">{e(C["name"])}</a><nav>{nav}</nav></div></header>
<main class="wrap">
{body}
</main>
<footer><div class="wrap">&copy; {e(C["name"])}</div></footer>
</body>
</html>
'''
    d = ROOT / path.strip("/"); d.mkdir(parents=True, exist_ok=True)
    (d / "index.html").write_text(doc, encoding="utf-8")
    pages.append(path)

def jobs(items):
    return "".join(f'<article class="item"><h3>{e(j["role"])}</h3><p>{link(j["url"], j["org"])}</p><p class="meta">{e(j["period"])} · {e(j["place"])}</p></article>' for j in items)

def preview(url):
    if not url.startswith("https://"): return ""
    m = re.search(r"drive\.google\.com/file/d/([\w-]+)", url)
    if m:
        inner = f'<iframe src="https://drive.google.com/file/d/{m[1]}/preview" loading="lazy" title="Certificate preview"></iframe>'
    elif url.split("?")[0].lower().endswith(".pdf"):
        inner = f'<iframe src="{e(url)}#toolbar=0" loading="lazy" title="Certificate preview"></iframe>'
    else:
        inner = f'<img src="{e(url)}" alt="Certificate preview" loading="lazy">'
    return f'<details class="preview"><summary>Preview</summary>{inner}</details>'

def paragraphs(text):
    return "".join(f"<p>{e(x)}</p>" for x in str(text).split("\n\n") if x.strip())

def certs(items):
    out = ""
    for c in items:
        v = f' {link(c["url"], "Verify", "verify")}' if c.get("url") else ""
        out += f'<li><strong>{e(c["title"])}</strong> <span class="meta">{e(c.get("by", ""))}</span>{v}{preview(c.get("preview", ""))}</li>'
    return f'<ul class="list">{out}</ul>'

def cards(items):
    return '<div class="grid">' + "".join(
        f'<a class="card" href="/projects/{p["slug"]}/"><h3>{e(p["title"])}</h3><p>{e(p["summary"])}</p></a>' for p in items) + "</div>"

def gallery(items):
    return '<div class="photos">' + "".join(
        f'<figure><img src="{e(g["src"])}" alt="{e(g["caption"])}" loading="lazy"><figcaption>{e(g["caption"])}</figcaption></figure>' for g in items) + "</div>"

def section(title, body, more=None):
    m = f'<a class="more" href="{more}">See all</a>' if more else ""
    return f'<section><div class="head"><h2>{title}</h2>{m}</div>{body}</section>'

def posts(items):
    if not items:
        return '<p class="meta">Posts will be added soon.</p>'
    return "".join(f'<article class="item"><p class="meta">{e(p["category"])}</p><h3><a href="/writing/{p["slug"]}/">{e(p["title"])}</a></h3><p>{e(p["body"][:180])}… <a href="/writing/{p["slug"]}/">See more</a></p></article>' for p in items)

contact = " ".join(link(c["url"], c["label"], "btn") for c in C["contact"])
pubs = '<ul class="list">' + "".join(f'<li>{link(p["url"], p["title"])}</li>' for p in C["publications"]) + "</ul>"

hero = f'''<div class="hero"><img src="{e(C["photo"])}" alt="{e(C["name"])}"><div>
<h1>{e(C["name"])}</h1><p class="role">{e(C["title"])}</p><p>{e(C["tagline"])}</p><p class="actions">{contact}</p></div></div>'''
schema = json.dumps({"@context": "https://schema.org", "@type": "Person", "name": C["name"], "jobTitle": C["title"], "url": BASE + "/", "sameAs": C["same_as"]})
page("/", C["name"], f'{C["name"]}, {C["title"]} in Bangladesh. {C["tagline"]}',
     hero + section("About", f'<p>{e(C["about_short"])}</p>')
     + section("Recent experience", jobs(C["experience"][:2]), "/cv/")
     + section("Projects", cards(C["projects"][:4]), "/projects/")
     + section("Certifications", certs(C["certifications"][:4]), "/certifications/")
     + section("Publications and writing", pubs + posts(C["posts"][:3]), "/writing/")
     + section("Gallery", gallery(C["gallery"][:3]), "/gallery/"),
     f'<script type="application/ld+json">{schema}</script>\n')

edu = "".join(f'<article class="item"><h3>{e(x["degree"])}</h3><p>{e(x["at"])}</p><p class="meta">{e(x["year"])}</p></article>' for x in C["education"])
trn = '<ul class="list">' + "".join(f'<li><strong>{e(t["title"])}</strong> <span class="meta">{e(t.get("by", ""))}</span></li>' for t in C["training"]) + "</ul>"
skl = "".join(f'<h3>{e(g["group"])}</h3><ul class="tags">' + "".join(f"<li>{e(s)}</li>" for s in g["items"]) + "</ul>" for g in C["skills"])
page("/cv/", "CV", f'Experience, education, training and skills of {C["name"]}.',
     f'<h1>Curriculum Vitae</h1><p>{e(C["about"])}</p><p class="actions">{link(C["cv_download"], "Download CV", "btn")}</p>'
     + section("Experience", jobs(C["experience"])) + section("Education", edu) + section("Training", trn) + section("Skills", skl))

tools = "".join(f'<article class="item"><h3>{e(t["title"])} <span class="badge">{e(t["status"])}</span></h3><p>{e(t["summary"])}</p></article>' for t in C["tools"])
page("/projects/", "Projects", f'Development and TVET projects {C["name"]} has worked on.',
     "<h1>Projects</h1>" + cards(C["projects"]) + section("Tools I've built", tools))
for p in C["projects"]:
    more = f'<p class="actions">{link(p["url"], "Project details", "btn")}</p>' if p.get("url") else ""
    page(f'/projects/{p["slug"]}/', p["title"], p["summary"],
         f'<p><a href="/projects/">← All projects</a></p><h1>{e(p["title"])}</h1><p>{e(p["summary"])}</p>{paragraphs(p.get("details", ""))}{more}')

page("/certifications/", "Certifications", f'Certifications held by {C["name"]}.', "<h1>Certifications</h1>" + certs(C["certifications"]))
cats = "".join(section(c, posts([p for p in C["posts"] if p["category"] == c])) for c in ["Articles", "Research", "Poems"] if c != "Research")
page("/writing/", "Writing", f'Research, articles and poems by {C["name"]}.', "<h1>Writing</h1>" + section("Research", pubs + (posts([p for p in C["posts"] if p["category"] == "Research"]) if C["posts"] else "")) + cats)
for p in C["posts"]:
    body = paragraphs(p["body"])
    page(f'/writing/{p["slug"]}/', p["title"], p["body"][:150], f'<h1>{e(p["title"])}</h1><div class="post">{body}</div>')
page("/gallery/", "Gallery", f'Photos from the work of {C["name"]}.', "<h1>Gallery</h1>" + gallery(C["gallery"]))

(ROOT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "".join(f"<url><loc>{BASE}{p}</loc></url>\n" for p in pages) + "</urlset>\n", encoding="utf-8")
(ROOT / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {BASE}/sitemap.xml\n")
(ROOT / ".nojekyll").write_text("")
print(len(pages), "pages")
