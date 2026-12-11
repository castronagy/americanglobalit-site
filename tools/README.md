# Site tools

Run from the repo root.

## Markdown twins
Every HTML page has a `.md` twin for AI crawlers (`<link rel="alternate" type="text/markdown">` in the head, `Content-Type: text/markdown` in `_headers`).

    pip install beautifulsoup4 markdownify --break-system-packages   # once
    python3 -I tools/mdgen.py /tmp/mdout/
    cp /tmp/mdout/<page>.md ./<page>.md

Then fix relative links in the new twin so they are absolute (`(bill-review)` becomes `(https://www.americanglobalit.com/bill-review)`) and drop an H2 that repeats the H1. The page list lives at the bottom of `mdgen.py`; add a line for every new page.

## Copy lint (optional)
`copy-lint.mjs` from https://github.com/Leonxlnx/taste-skill (`skills/taste-skill/scripts/copy-lint.mjs`):

    git clone https://github.com/Leonxlnx/taste-skill /tmp/taste
    node /tmp/taste/skills/taste-skill/scripts/copy-lint.mjs index.html --kind service

Target: 0 FAIL. Warnings about contrast frames and triads are advisory.

## New page checklist
1. Copy a service page (`bill-review.html` is the template): head meta, canonical, OG, twitter, `<link rel="alternate" type="text/markdown">`, schema graph (Organization, WebSite, BreadcrumbList, Service, WebPage, FAQPage).
2. Write the body in Smart Brevity (lede in bold, Why it matters, one table, How it works, Signs, FAQ, quick-quote form with hidden `need`, `page` and `size`).
3. Add to `sitemap.xml` (lastmod), `llms.txt`, `_headers` (the `.md` twin), the Insights guides list (`insights/index.html`), the footer Solutions column in `index.html`, and `tools/mdgen.py`.
4. Generate the `.md` twin, lint, commit as "American Global IT Consultants" <solutions@americanglobalit.com>, push `main`. Netlify deploys in about a minute.
