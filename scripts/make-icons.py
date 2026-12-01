"""Generate the PWA icons (two facing knights on a violet→cyan gradient) with Pillow."""
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
os.makedirs(OUT, exist_ok=True)
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
S = 1024

def gradient(size):
    a, b, c = (139, 92, 246), (99, 102, 241), (34, 211, 238)
    img = Image.new('RGB', (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * size)
            if t < 0.45:
                k = t / 0.45; c0, c1 = a, b
            else:
                k = (t - 0.45) / 0.55; c0, c1 = b, c
            px[x, y] = tuple(int(c0[i] + (c1[i] - c0[i]) * k) for i in range(3))
    return img

def glyph(ch, size, fill, outline=None):
    font = ImageFont.truetype(FONT, size)
    l, t, r, b = font.getbbox(ch)
    im = Image.new('RGBA', (r - l + 40, b - t + 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if outline:
        d.text((20 - l, 20 - t), ch, font=font, fill=outline, stroke_width=int(size * 0.03), stroke_fill=outline)
    d.text((20 - l, 20 - t), ch, font=font, fill=fill)
    return im

def art(size, safe):
    """safe = fraction of the canvas the art may use (maskable icons need ~0.8)."""
    base = gradient(256).resize((S, S), Image.BICUBIC).convert('RGBA')
    # soft checker hint
    chk = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(chk)
    n = 4; cell = S // n
    for i in range(n):
        for j in range(n):
            if (i + j) % 2:
                d.rectangle([i * cell, j * cell, (i + 1) * cell, (j + 1) * cell], fill=(255, 255, 255, 18))
    base = Image.alpha_composite(base, chk)
    kh = int(S * 0.62 * safe)
    white = glyph('\u265e', kh, (250, 248, 255, 255))           # solid knight, white
    black = glyph('\u265e', kh, (24, 18, 48, 255), (250, 248, 255, 255))
    white = white.transpose(Image.FLIP_LEFT_RIGHT)               # face each other
    def shadow(im):
        sh = Image.new('RGBA', im.size, (0, 0, 0, 0))
        sh.putalpha(im.getchannel('A').point(lambda v: int(v * 0.45)))
        return sh.filter(ImageFilter.GaussianBlur(18))
    cx, cy = S // 2, int(S * 0.53)
    off = int(S * 0.16 * safe)
    for im, x in ((black, cx + off - black.width // 2), (white, cx - off - white.width // 2)):
        y = cy - im.height // 2
        base.alpha_composite(shadow(im), (x + 10, y + 22))
        base.alpha_composite(im, (x, y))
    return base

def rounded(img, radius_frac):
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], int(img.size[0] * radius_frac), fill=255)
    out = Image.new('RGBA', img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out

full = art(S, 1.0)
mask_art = art(S, 0.78)
rounded(full, 0.22).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon-512.png'))
rounded(full, 0.22).resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, 'icon-192.png'))
mask_art.convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'maskable-512.png'))
full.convert('RGB').resize((180, 180), Image.LANCZOS).save(os.path.join(OUT, 'apple-touch-icon.png'))  # iOS rounds it itself
rounded(full, 0.22).resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, 'favicon-32.png'))
print('icons written to', os.path.abspath(OUT))
