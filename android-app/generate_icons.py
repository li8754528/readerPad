import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP_RES = os.path.join(ROOT, "android-app", "res")
PUBLIC_DIR = os.path.join(ROOT, "public")

FONT_SERIF_CANDIDATES = [
    r"C:\Windows\Fonts\STZHONGS.TTF",
    r"C:\Windows\Fonts\simsun.ttc",
    r"C:\Windows\Fonts\STSONG.TTF",
    r"C:\Windows\Fonts\msyhbd.ttc",
]
FONT_MONO_CANDIDATES = [
    r"C:\Windows\Fonts\consolab.ttf",
    r"C:\Windows\Fonts\consola.ttf",
    r"C:\Windows\Fonts\courbd.ttf",
]

def pick_font(candidates, size):
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def render_icon(size: int) -> Image.Image:
    # Draw at 4x supersampling for crisp edges
    s = size * 4
    img = Image.new("RGBA", (s, s), (255, 255, 255, 255))
    d = ImageDraw.Draw(img)

    # Outer double border (matches public/icon.svg)
    pad1 = round(s * 0.0625)
    w1 = max(2, round(s * 0.042))
    d.rectangle([pad1, pad1, s - pad1, s - pad1], outline=(0, 0, 0, 255), width=w1)

    pad2 = round(s * 0.125)
    w2 = max(1, round(s * 0.015))
    d.rectangle([pad2, pad2, s - pad2, s - pad2], outline=(0, 0, 0, 255), width=w2)

    # Top double rules
    lx1, lx2 = round(s * 0.1875), round(s * 0.8125)
    d.line([lx1, round(s * 0.255), lx2, round(s * 0.255)], fill=(0, 0, 0, 255), width=max(2, round(s * 0.031)))
    d.line([lx1, round(s * 0.305), lx2, round(s * 0.305)], fill=(0, 0, 0, 255), width=max(1, round(s * 0.012)))

    # Center "墨" character
    serif = pick_font(FONT_SERIF_CANDIDATES, round(s * 0.34))
    bbox = d.textbbox((0, 0), "墨", font=serif)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (s - tw) / 2 - bbox[0]
    ty = s * 0.515 - th / 2 - bbox[1]
    d.text((tx, ty), "墨", fill=(0, 0, 0, 255), font=serif)

    # Bottom rule
    d.line([lx1, round(s * 0.725), lx2, round(s * 0.725)], fill=(0, 0, 0, 255), width=max(1, round(s * 0.017)))

    # Subtitle "READERPAD"
    mono = pick_font(FONT_MONO_CANDIDATES, max(8, round(s * 0.072)))
    label = "READERPAD"
    mb = d.textbbox((0, 0), label, font=mono)
    mw, mh = mb[2] - mb[0], mb[3] - mb[1]
    d.text(((s - mw) / 2 - mb[0], s * 0.79 - mh / 2 - mb[1]), label, fill=(0, 0, 0, 255), font=mono)

    return img.resize((size, size), Image.LANCZOS)

def main():
    densities = {
        "mipmap-mdpi": 48,
        "mipmap-hdpi": 72,
        "mipmap-xhdpi": 96,
        "mipmap-xxhdpi": 144,
        "mipmap-xxxhdpi": 192,
    }
    for folder, px in densities.items():
        out_dir = os.path.join(APP_RES, folder)
        os.makedirs(out_dir, exist_ok=True)
        out_path = os.path.join(out_dir, "ic_launcher.png")
        render_icon(px).save(out_path, "PNG")
        print(f"Wrote {out_path} ({px}x{px})")

    for px in (192, 512):
        out_path = os.path.join(PUBLIC_DIR, f"icon-{px}.png")
        render_icon(px).save(out_path, "PNG")
        print(f"Wrote {out_path} ({px}x{px})")

if __name__ == "__main__":
    main()
