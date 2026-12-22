import re, sys
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/md/'
from bs4 import BeautifulSoup
from markdownify import markdownify as md

def convert(path, title):
    s = open(path, encoding='utf-8').read()
    soup = BeautifulSoup(s, 'html.parser')
    main = soup.find('main') or soup.body
    hero = soup.find('header', class_='hero')
    if hero is not None and main.name == 'main':      # homepage: the hero sits above <main>
        main.insert(0, hero.extract())
    for b in main.select('.row > button'):              # accordion titles become headings
        first = b.find('span')
        if first is not None:
            h = soup.new_tag('h3'); h.string = first.get_text(strip=True); b.replace_with(h)
    for t in main.find_all(['style', 'script', 'svg', 'canvas', 'form', 'button', 'noscript', 'picture', 'video', 'img', 'input', 'select', 'textarea']):
        t.decompose()
    for t in main.find_all(attrs={'aria-hidden': 'true'}):
        t.decompose()
    for t in main.find_all(attrs={'hidden': True}):
        t.decompose()
    for t in main.find_all(class_=['cue', 'draft', 'skip']):
        t.decompose()
    for t in main.find_all('summary'):
        t.name = 'h3'
    out = md(str(main), heading_style='ATX', bullets='-', strip=['span'])
    out = re.sub(r'\[([^\]]*)\]\(#[^)]*\)', r'\1', out)          # drop in-page anchors, keep text
    out = re.sub(r'\(\.\./([a-z]+)\.html\)', lambda m: '(https://www.americanglobalit.com/%s.html)' % m.group(1), out)
    out = re.sub(r'\(([a-z]+)\.html\)', lambda m: '(https://www.americanglobalit.com/%s.html)' % m.group(1), out)
    out = re.sub(r'\]\(/(?!/)', '](https://www.americanglobalit.com/', out)   # root-relative links become absolute
    out = re.sub(r'[ \t]+\n', '\n', out)
    out = re.sub(r'\n{3,}', '\n\n', out).strip()
    out = out.replace('—', ', ')
    out = re.sub(r'(?<![*\w])(\*\*[^*\n]+?\*\*)(?=[A-Za-z0-9])', r'\1 ', out)
    out = out.replace('Get a Quote[Book a Consultation]', 'Get a Quote · [Book a Consultation]')
    out = re.sub(r'\n(Managed AI workspaceCustom AI builds|Scroll to tour the city\.)\n', '\n', out)
    out = re.sub(r'\n{3,}', '\n\n', out)
    if out.startswith('# '):
        return out + '\n'
    out = re.sub(r'^# ', '## ', out, flags=re.M)
    return '# ' + title + '\n\n' + out + '\n'

for path, title, dest in [
    ('index.html', 'American Global IT Consultants: Carrier-Agnostic IT Advisor', 'index.md'),
    ('privacy.html', 'Privacy Policy', 'privacy.md'),
    ('terms.html', 'Terms of Use', 'terms.md'),
    ('accessibility.html', 'Accessibility Statement', 'accessibility.md'),
    ('ai-readiness.html', 'AI Readiness Assessment', 'ai-readiness.md'),
    ('quote.html', 'Get a Quote', 'quote.md'),
    ('business-internet-quotes.html', 'Business Internet Quotes', 'business-internet-quotes.md'),
    ('bill-review.html', 'Spend and Renewal Review (Free Telecom Bill Audit)', 'bill-review.md'),
    ('how-we-get-paid.html', 'How We Get Paid', 'how-we-get-paid.md'),
    ('telecom-broker-south-florida.html', 'Business Telecom Broker in South Florida', 'telecom-broker-south-florida.md'),
    ('ai-cybersecurity.html', 'AI Cybersecurity for South Florida Businesses', 'ai-cybersecurity.md'),
    ('business-internet-fort-lauderdale.html', 'Business Internet in Fort Lauderdale', 'business-internet-fort-lauderdale.md'),
    ('managed-leo-miami.html', 'Managed LEO Satellite Internet in Miami', 'managed-leo-miami.md'),
    ('insights/satellite-backup-south-florida-office.html', 'Starlink, Amazon Leo or OneWeb: which satellite backup fits a South Florida office?', 'insights/satellite-backup-south-florida-office.md'),
    ('business-internet-boca-raton.html', 'Business Internet in Boca Raton', 'business-internet-boca-raton.md'),
    ('secure-ai-west-palm-beach.html', 'Secure AI for West Palm Beach Financial and Law Firms', 'secure-ai-west-palm-beach.md'),
    ('private-ai-for-business.html', 'Private AI for Business: Your Options Compared', 'private-ai-for-business.md'),
    ('ai-policy-template.html', 'Free AI Acceptable Use Policy Template for Business', 'ai-policy-template.md'),
    ('insights/moving-office-west-palm-beach-it-checklist.html', 'Moving your office to West Palm Beach? Order the internet the week you sign', 'insights/moving-office-west-palm-beach-it-checklist.md'),
    ('insights/small-business-ai-without-a-developer.html', 'Small business AI: start with the phones, not a chatbot', 'insights/small-business-ai-without-a-developer.md'),
]:
    txt = convert(path, title)
    open(OUT + dest, 'w').write(txt)
    print(dest, len(txt.split()), 'words')
