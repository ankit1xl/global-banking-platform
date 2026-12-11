"""Refresh bundled identity assets from fixed public bank/payment-network sources."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import fitz
import httpx

ASSETS = {
    'adcb': 'https://aep.ae/media/m20lbal1/adcb.png',
    'adib': 'https://aep.ae/media/pw3nblky/adib-resized.png',
    'al-hilal': 'https://aep.ae/media/eobj5hif/al-hilal-bank.jpeg',
    'bob': 'https://www.bankofbarodauae.ae/-/media/project/bob/countrywebsites/uae/logo/logo-ai-file08-05.svg',
    'citibank': 'https://aep.ae/media/twvfw00b/citi.jpeg',
    'cbd': 'https://aep.ae/media/xecpw4az/commercial-bank-of-dubai.jpeg',
    'dib': 'https://aep.ae/media/o24iss43/dubai-logo_320x184.png',
    'emirates-islamic': 'https://aep.ae/media/qusdr2ub/emirates-islamic.jpeg',
    'enbd': 'https://aep.ae/media/m15hg3u3/enbd.png',
    'hsbc': 'https://aep.ae/media/rtifd4xj/hsbc_320x184.png',
    'mashreq': 'https://aep.ae/media/flqnfguo/mashreq.png',
    'rakbank': 'https://aep.ae/media/x4pjjsir/rakbank.jpeg',
    'standard-chartered': 'https://www.sc.com/en/uploads/sites/66/content/images/sc-lock-up-english-grey-rgb.png',
    'wio': 'https://aep.ae/media/kbfnyh05/wio.jpg',
}
DEST = Path(__file__).resolve().parents[1] / 'assets' / 'bank-logos'


def download(item):
    code, url = item
    response = httpx.get(url, follow_redirects=True, timeout=45)
    response.raise_for_status()
    content = response.content
    if len(content) > 8*1024*1024:
        raise ValueError('Oversized logo')
    if url.endswith('.svg'):
        with fitz.open(stream=content, filetype='svg') as doc:
            with fitz.open(stream=doc.convert_to_pdf(), filetype='pdf') as pdf:
                png = pdf[0].get_pixmap(matrix=fitz.Matrix(2,2), alpha=True).tobytes('png')
    else:
        pix = fitz.Pixmap(content)
        while pix.width > 1200 or pix.height > 1200:
            pix.shrink(1)
        png = pix.tobytes('png')
    DEST.mkdir(parents=True, exist_ok=True)
    (DEST / f'{code}.png').write_bytes(png)
    return code, {'source': url, 'source_page': 'https://aep.ae/en/services/aani/' if 'aep.ae' in url else 'https://www.sc.com/en/media/' if 'sc.com' in url else 'https://www.bankofbarodauae.ae/', 'sha256':hashlib.sha256(png).hexdigest(), 'bytes':len(png)}


if __name__ == '__main__':
    results = dict(ThreadPoolExecutor(6).map(download, ASSETS.items()))
    (DEST / 'sources.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
    print(f'Bundled {len(results)} bank logos')
