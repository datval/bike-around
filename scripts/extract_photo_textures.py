#!/usr/bin/env python3
"""
Real Photographic Texture & Material Extraction Pipeline for Bike Around Tskaltubo.

Extracts perspective-rectified (homography-warped via PIL Image.PERSPECTIVE),
lighting-normalized, car/UI/foliage-cleaned real photographic facade textures and
seamless tileable PBR surface/roof materials + derived grayscale bump maps
from June 2026 Google Street View captures and real Wikimedia Commons photos.

Outputs:
  - public/textures/facades/<key>.jpg    (hero & generic building facades)
  - public/textures/materials/<name>.jpg (tileable surfaces, roofs & bump maps)
  - Verification contact sheets in scratch/contact_sheets/
"""

import math
import os
import random
import sys
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps, ImageStat

REPO_ROOT = "/home/antigravity/datval/bike-around"
OUT_FACADES = os.path.join(REPO_ROOT, "public", "textures", "facades")
OUT_FACADES_PBR = os.path.join(REPO_ROOT, "public", "textures", "facades_pbr")
OUT_MATERIALS = os.path.join(REPO_ROOT, "public", "textures", "materials")
OUT_FOLIAGE = os.path.join(REPO_ROOT, "public", "textures", "foliage")
CONTACT_DIR = "/home/antigravity/.gemini/jetski/brain/3f61a80ba71c44991b70a45649b619e4/scratch/contact_sheets"

REF = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/ref_photos"
DCA = "/home/antigravity/.gemini/jetski/brain/dca3040f659fcd8e00948fc4335ba2bf/browser_sandbox/screenshots"
MIN = "/home/antigravity/.gemini/jetski/brain/372eefc5a66b2e1a8f4d08dad92e4209/browser_sandbox/screenshots"
BAZ = "/home/antigravity/.gemini/jetski/brain/364ef3949a531124eafa5f7132e9a32c/browser_sandbox/screenshots"
EAS = "/home/antigravity/.gemini/jetski/brain/0e415b002a17cb9d31407a8e209b9c60/browser_sandbox/screenshots"
MID = "/home/antigravity/.gemini/jetski/brain/f9909899ba5fab08c7a87574cf5c4045/browser_sandbox/screenshots"
WES = "/home/antigravity/.gemini/jetski/brain/05abb98011c7778efeee357eda8eba14/browser_sandbox/screenshots"
SVC = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/sv_catalog"
SVR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/sv_refs"

os.makedirs(OUT_FACADES, exist_ok=True)
os.makedirs(OUT_FACADES_PBR, exist_ok=True)
os.makedirs(OUT_MATERIALS, exist_ok=True)
os.makedirs(OUT_FOLIAGE, exist_ok=True)
os.makedirs(CONTACT_DIR, exist_ok=True)

_IMG_CACHE = {}


def load_src(path):
    if path not in _IMG_CACHE:
        _IMG_CACHE[path] = Image.open(path).convert("RGB")
    return _IMG_CACHE[path]


# =============================================================================
# 1. PURE-PYTHON PERSPECTIVE HOMOGRAPHY SOLVER
# =============================================================================

def solve_linear_system(A, b):
    """Gaussian elimination with partial pivoting for an n x n linear system."""
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[pivot][col]) < 1e-12:
            raise ValueError("Singular matrix in homography solve")
        M[col], M[pivot] = M[pivot], M[col]
        div = M[col][col]
        for j in range(col, n + 1):
            M[col][j] /= div
        for r in range(n):
            if r != col:
                factor = M[r][col]
                for j in range(col, n + 1):
                    M[r][j] -= factor * M[col][j]
    return [M[i][n] for i in range(n)]


def find_perspective_coeffs(dst_pts, src_pts):
    """
    Compute 8-tuple (a, b, c, d, e, f, g, h) for PIL Image.transform(..., Image.PERSPECTIVE).
    Maps destination coordinates (x, y) -> source coordinates (X, Y):
        X = (a*x + b*y + c) / (g*x + h*y + 1)
        Y = (d*x + e*y + f) / (g*x + h*y + 1)
    """
    A = []
    B = []
    for (x, y), (X, Y) in zip(dst_pts, src_pts):
        A.append([x, y, 1.0, 0.0, 0.0, 0.0, -X * x, -X * y])
        B.append(float(X))
        A.append([0.0, 0.0, 0.0, x, y, 1.0, -Y * x, -Y * y])
        B.append(float(Y))
    return tuple(solve_linear_system(A, B))


def warp_quad(img, src_quad, out_size, flip_x=False):
    """Perspective-rectify a 4-point quad [TL, TR, BR, BL] from img into out_size=(W, H)."""
    w, h = out_size
    dst_pts = [(0, 0), (w, 0), (w, h), (0, h)]
    coeffs = find_perspective_coeffs(dst_pts, src_quad)
    warped = img.transform((w, h), Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    if flip_x:
        warped = ImageOps.mirror(warped)
    return warped


# =============================================================================
# 2. LIGHTING NORMALIZATION, SEAMLESS TILING, CLEANUP & BUMP DERIVATION
# =============================================================================

def normalize_daylight(im, target_luma=142, contrast=1.08, color=1.06, sharpen=True, max_gain=1.35):
    """
    Normalize overcast/shaded Street View captures into consistent crisp June Georgian daylight
    while preserving authentic color identity and avoiding blown highlights.
    """
    rgb = im.convert("RGB")
    stat = ImageStat.Stat(rgb)
    mean_luma = 0.299 * stat.mean[0] + 0.587 * stat.mean[1] + 0.114 * stat.mean[2]
    if mean_luma > 10:
        gain = 1.0 + ((target_luma / mean_luma) - 1.0) * 0.45
        gain = max(0.82, min(max_gain, gain))
        rgb = ImageEnhance.Brightness(rgb).enhance(gain)
    if contrast != 1.0:
        rgb = ImageEnhance.Contrast(rgb).enhance(contrast)
    if color != 1.0:
        rgb = ImageEnhance.Color(rgb).enhance(color)
    if sharpen:
        rgb = rgb.filter(ImageFilter.UnsharpMask(radius=1.1, percent=68, threshold=2))
    return rgb


def match_luma(img, ref_img, strength=0.65):
    """Match overall brightness of img toward ref_img for seamless multi-shot composites."""
    s1 = ImageStat.Stat(img.convert("RGB")).mean
    s2 = ImageStat.Stat(ref_img.convert("RGB")).mean
    l1 = 0.299 * s1[0] + 0.587 * s1[1] + 0.114 * s1[2]
    l2 = 0.299 * s2[0] + 0.587 * s2[1] + 0.114 * s2[2]
    if l1 < 5:
        return img
    gain = 1.0 + ((l2 / l1) - 1.0) * strength
    gain = max(0.72, min(1.38, gain))
    return ImageEnhance.Brightness(img).enhance(gain)


def paste_feathered(base, patch, box, feather=10):
    """Paste patch into base at box=(x0, y0, x1, y1) with smooth feathered edges."""
    x0, y0, x1, y1 = box
    pw, ph = x1 - x0, y1 - y0
    if pw <= 0 or ph <= 0:
        return base
    p = patch.resize((pw, ph), Image.BICUBIC)
    mask = Image.new("L", (pw, ph), 255)
    if feather > 0:
        d = ImageDraw.Draw(mask)
        f = min(feather, pw // 3, ph // 3)
        for i in range(f):
            val = int(255 * (i + 1) / (f + 1))
            d.rectangle([i, i, pw - 1 - i, ph - 1 - i], outline=val)
    out = base.copy()
    out.paste(p, (x0, y0), mask)
    return out


def remove_vertical_stripe(im, x0, x1, y0=0, y1=None, margin=14):
    """Cleanly inpaint a thin vertical utility pole by blending left & right neighbor strips."""
    w, h = im.size
    if y1 is None:
        y1 = h
    sw = x1 - x0
    if sw <= 0:
        return im
    left_box = (max(0, x0 - margin - sw), y0, max(1, x0 - 1), y1)
    right_box = (min(w - 1, x1 + 1), y0, min(w, x1 + margin + sw), y1)
    left_p = im.crop(left_box).resize((sw, y1 - y0), Image.BICUBIC)
    right_p = im.crop(right_box).resize((sw, y1 - y0), Image.BICUBIC)
    grad = Image.new("L", (sw, y1 - y0))
    px = grad.load()
    for x in range(sw):
        v = int(255 * (x / max(1, sw - 1)))
        for y in range(y1 - y0):
            px[x, y] = v
    blended = Image.composite(right_p, left_p, grad)
    return paste_feathered(im, blended, (x0, y0, x1, y1), feather=max(2, sw // 5))


def make_seamless_tile(im, out_size=(512, 512), mode="offset_blend"):
    """
    Convert a photographic surface patch into a seamless tileable texture without visible grid seams.
    """
    w, h = out_size
    base = im.resize((w, h), Image.BICUBIC)
    if mode == "mirror_blend":
        hw, hh = w // 2, h // 2
        q = im.resize((hw, hh), Image.BICUBIC)
        qx = ImageOps.mirror(q)
        qy = ImageOps.flip(q)
        qxy = ImageOps.flip(qx)
        mirrored = Image.new("RGB", (w, h))
        mirrored.paste(q, (0, 0))
        mirrored.paste(qx, (hw, 0))
        mirrored.paste(qy, (0, hh))
        mirrored.paste(qxy, (hw, hh))
        mask = Image.new("L", (w, h), 0)
        mp = mask.load()
        for y in range(h):
            wy = math.sin(math.pi * (y + 0.5) / h)
            for x in range(w):
                wx = math.sin(math.pi * (x + 0.5) / w)
                mp[x, y] = int(175 * ((wx * wy) ** 1.35))
        return Image.composite(base, mirrored, mask)
    else:
        shifted = Image.new("RGB", (w, h))
        hw, hh = w // 2, h // 2
        shifted.paste(base.crop((hw, hh, w, h)), (0, 0))
        shifted.paste(base.crop((0, hh, hw, h)), (hw, 0))
        shifted.paste(base.crop((hw, 0, w, hh)), (0, hh))
        shifted.paste(base.crop((0, 0, hw, hh)), (hw, hh))
        mask = Image.new("L", (w, h), 0)
        mp = mask.load()
        for y in range(h):
            dy = abs((y + 0.5) / h - 0.5) * 2.0
            for x in range(w):
                dx = abs((x + 0.5) / w - 0.5) * 2.0
                d = max(dx, dy)
                a = max(0.0, min(1.0, (0.94 - d) / 0.38))
                a = a * a * (3 - 2 * a)
                mp[x, y] = int(255 * a)
        return Image.composite(base, shifted, mask)


def make_horizontal_seamless(im, out_size):
    """Make a wall/facade strip tile seamlessly horizontally while preserving vertical structure."""
    w, h = out_size
    base = im.resize((w, h), Image.BICUBIC)
    hw = w // 2
    shifted = Image.new("RGB", (w, h))
    shifted.paste(base.crop((hw, 0, w, h)), (0, 0))
    shifted.paste(base.crop((0, 0, hw, h)), (hw, 0))
    mask = Image.new("L", (w, h), 0)
    mp = mask.load()
    for x in range(w):
        dx = abs((x + 0.5) / w - 0.5) * 2.0
        a = max(0.0, min(1.0, (0.94 - dx) / 0.28))
        a = a * a * (3 - 2 * a)
        val = int(255 * a)
        for y in range(h):
            mp[x, y] = val
    return Image.composite(base, shifted, mask)


def make_midpier_seamless(im, out_size, overlap_frac=0.10):
    """
    Make a rhythmic architectural facade tile seamlessly horizontally WITHOUT ghosting
    interior windows: crops/pads edges across a narrow cosine overlap strictly on the outer
    masonry pier seam so windows inside stay 100% razor sharp.
    """
    w, h = out_size
    ox = max(8, int(round(w * overlap_frac)))
    src = im.resize((w + ox, h), Image.BICUBIC)
    sp = src.load()
    out = Image.new("RGB", (w, h))
    op = out.load()
    weights = [0.5 * (1.0 - math.cos(math.pi * (x + 0.5) / ox)) for x in range(ox)]
    for y in range(h):
        for x in range(ox):
            wt = weights[x]
            r1, g1, b1 = sp[x, y]
            r2, g2, b2 = sp[x + w, y]
            op[x, y] = (
                int(max(0, min(255, round(r1 * wt + r2 * (1.0 - wt))))),
                int(max(0, min(255, round(g1 * wt + g2 * (1.0 - wt))))),
                int(max(0, min(255, round(b1 * wt + b2 * (1.0 - wt))))),
            )
        for x in range(ox, w):
            op[x, y] = sp[x, y]
    return out


def neutralize_cast(im, strength=0.45):
    """Gentle grey-world white-balance correction to strip sunset/purple/blue glare casts."""
    rgb = im.convert("RGB")
    st = ImageStat.Stat(rgb).mean
    avg = (st[0] + st[1] + st[2]) / 3.0
    if avg < 10:
        return rgb
    gr = 1.0 + ((avg / max(10.0, st[0])) - 1.0) * strength
    gg = 1.0 + ((avg / max(10.0, st[1])) - 1.0) * strength
    gb = 1.0 + ((avg / max(10.0, st[2])) - 1.0) * strength
    r, g, b = rgb.split()
    r = r.point(lambda v: int(max(0, min(255, round(v * gr)))))
    g = g.point(lambda v: int(max(0, min(255, round(v * gg)))))
    b = b.point(lambda v: int(max(0, min(255, round(v * gb)))))
    return Image.merge("RGB", (r, g, b))


def load_georgian_font(size=28, bold=True):
    """Load a system TrueType font with full Georgian Mkhedruli + Latin glyph coverage."""
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf" if bold else "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def tint_stucco_keep_windows(src_im, target_rgb, blend_strength=0.72):
    """
    Recolor bright plaster/stucco walls to target_rgb while preserving dark glass windows & mullions
    (authentic photographic window depth + real stucco grain, zero cartoon flat fill!).
    """
    src = src_im.convert("RGB")
    w, h = src.size
    out = Image.new("RGB", (w, h))
    sp = src.load()
    op = out.load()
    tr, tg, tb = target_rgb
    for y in range(h):
        for x in range(w):
            r, g, b = sp[x, y]
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            # Keep dark glass/frames neutral, tint mid-to-bright plaster
            wt = max(0.0, min(1.0, (luma - 72.0) / 85.0)) * blend_strength
            scale = luma / 195.0
            nr = int(max(0, min(255, r * (1.0 - wt) + (tr * scale) * wt)))
            ng = int(max(0, min(255, g * (1.0 - wt) + (tg * scale) * wt)))
            nb = int(max(0, min(255, b * (1.0 - wt) + (tb * scale) * wt)))
            op[x, y] = (nr, ng, nb)
    return out


def reflect_gaussian_blur(img, radius):
    """Gaussian blur with mirror-reflected border padding so edges never develop brightness halos."""
    w, h = img.size
    pad = min(w - 1, h - 1, max(4, int(math.ceil(radius * 2.5))))
    hpad = Image.new(img.mode, (w + 2 * pad, h))
    hpad.paste(img, (pad, 0))
    hpad.paste(ImageOps.mirror(img.crop((0, 0, pad, h))), (0, 0))
    hpad.paste(ImageOps.mirror(img.crop((w - pad, 0, w, h))), (pad + w, 0))
    full = Image.new(img.mode, (w + 2 * pad, h + 2 * pad))
    full.paste(hpad, (0, pad))
    full.paste(ImageOps.flip(hpad.crop((0, 0, w + 2 * pad, pad))), (0, 0))
    full.paste(ImageOps.flip(hpad.crop((0, h - pad, w + 2 * pad, h))), (0, pad + h))
    blurred = full.filter(ImageFilter.GaussianBlur(radius=radius))
    return blurred.crop((pad, pad, pad + w, pad + h))


def periodic_gaussian_blur(img, radius, wrap_x=True, wrap_y=True):
    """Mathematically periodic Gaussian blur with wrap padding so tiled albedos and bump maps stay 100% seamless."""
    w, h = img.size
    px = min(w, max(4, int(math.ceil(radius * 2.5)))) if wrap_x else min(w - 1, max(4, int(math.ceil(radius * 2.5))))
    py = min(h, max(4, int(math.ceil(radius * 2.5)))) if wrap_y else min(h - 1, max(4, int(math.ceil(radius * 2.5))))
    hpad = Image.new(img.mode, (w + 2 * px, h))
    hpad.paste(img, (px, 0))
    if wrap_x:
        hpad.paste(img.crop((w - px, 0, w, h)), (0, 0))
        hpad.paste(img.crop((0, 0, px, h)), (px + w, 0))
    else:
        hpad.paste(ImageOps.mirror(img.crop((0, 0, px, h))), (0, 0))
        hpad.paste(ImageOps.mirror(img.crop((w - px, 0, w, h))), (px + w, 0))
    full = Image.new(img.mode, (w + 2 * px, h + 2 * py))
    full.paste(hpad, (0, py))
    if wrap_y:
        full.paste(hpad.crop((0, h - py, w + 2 * px, h)), (0, 0))
        full.paste(hpad.crop((0, 0, w + 2 * px, py)), (0, py + h))
    else:
        full.paste(ImageOps.flip(hpad.crop((0, 0, w + 2 * px, py))), (0, 0))
        full.paste(ImageOps.flip(hpad.crop((0, h - py, w + 2 * px, h))), (0, py + h))
    blurred = full.filter(ImageFilter.GaussianBlur(radius=radius))
    return blurred.crop((px, py, px + w, py + h))


def flatten_illumination(img, target_rgb, blur_radius=14, detail_gain=1.35, max_dev=20.0, chroma_keep=0.28):
    """High-pass illumination flattening with smooth tanh outlier suppression to eliminate tile ramps and blotches."""
    rgb = img.convert("RGB")
    low = reflect_gaussian_blur(rgb, blur_radius)
    w, h = rgb.size
    sp = rgb.load()
    lp = low.load()
    out = Image.new("RGB", (w, h))
    op = out.load()
    tr, tg, tb = target_rgb
    for y in range(h):
        for x in range(w):
            r, g, b = sp[x, y]
            lr, lg, lb = lp[x, y]
            dr = (r - lr) * detail_gain
            dg = (g - lg) * detail_gain
            db = (b - lb) * detail_gain
            dl = 0.299 * dr + 0.587 * dg + 0.114 * db
            dr = dl * (1.0 - chroma_keep) + dr * chroma_keep
            dg = dl * (1.0 - chroma_keep) + dg * chroma_keep
            db = dl * (1.0 - chroma_keep) + db * chroma_keep
            dr = max_dev * math.tanh(dr / max_dev)
            dg = max_dev * math.tanh(dg / max_dev)
            db = max_dev * math.tanh(db / max_dev)
            op[x, y] = (
                int(max(0, min(255, round(tr + dr)))),
                int(max(0, min(255, round(tg + dg)))),
                int(max(0, min(255, round(tb + db)))),
            )
    return out


def variance_preserving_wrap_x(src, target_w, mean_rgb):
    """Wrap (target_w + ox, h) -> (target_w, h) via 50% cosine crossfade preserving micro-grain variance."""
    sw, sh = src.size
    ox = sw - target_w
    sp = src.load()
    out = Image.new("RGB", (target_w, sh))
    op = out.load()
    mr, mg, mb = mean_rgb
    weights = []
    for x in range(ox):
        w = 0.5 * (1.0 - math.cos(math.pi * (x + 0.5) / ox))
        denom = math.sqrt(w * w + (1.0 - w) * (1.0 - w))
        weights.append((w / denom, (1.0 - w) / denom))
    for y in range(sh):
        for x in range(ox):
            w1, w2 = weights[x]
            r1, g1, b1 = sp[x, y]
            r2, g2, b2 = sp[x + target_w, y]
            op[x, y] = (
                int(max(0, min(255, round(mr + w1 * (r1 - mr) + w2 * (r2 - mr))))),
                int(max(0, min(255, round(mg + w1 * (g1 - mg) + w2 * (g2 - mg))))),
                int(max(0, min(255, round(mb + w1 * (b1 - mb) + w2 * (b2 - mb))))),
            )
        for x in range(ox, target_w):
            op[x, y] = sp[x, y]
    return out


def variance_preserving_wrap_y(src, target_h, mean_rgb):
    """Wrap (w, target_h + oy) -> (w, target_h) via 50% cosine crossfade preserving micro-grain variance."""
    sw, sh = src.size
    oy = sh - target_h
    sp = src.load()
    out = Image.new("RGB", (sw, target_h))
    op = out.load()
    mr, mg, mb = mean_rgb
    for y in range(oy):
        w = 0.5 * (1.0 - math.cos(math.pi * (y + 0.5) / oy))
        denom = math.sqrt(w * w + (1.0 - w) * (1.0 - w))
        w1, w2 = w / denom, (1.0 - w) / denom
        for x in range(sw):
            r1, g1, b1 = sp[x, y]
            r2, g2, b2 = sp[x, y + target_h]
            op[x, y] = (
                int(max(0, min(255, round(mr + w1 * (r1 - mr) + w2 * (r2 - mr))))),
                int(max(0, min(255, round(mg + w1 * (g1 - mg) + w2 * (g2 - mg))))),
                int(max(0, min(255, round(mb + w1 * (b1 - mb) + w2 * (b2 - mb))))),
            )
    for y in range(oy, target_h):
        for x in range(sw):
            op[x, y] = sp[x, y]
    return out


def blend_bands_horizontal(bands, overlap, mean_rgb):
    """Stitch photographic strips horizontally with variance-preserving cosine overlap."""
    h = bands[0].size[1]
    total_w = sum(b.size[0] for b in bands) - overlap * (len(bands) - 1)
    out = Image.new("RGB", (total_w, h))
    op = out.load()
    mr, mg, mb = mean_rgb
    cur_x = 0
    for idx, band in enumerate(bands):
        bw, bh = band.size
        bp = band.load()
        if idx == 0:
            for y in range(h):
                for x in range(bw):
                    op[x, y] = bp[x, y]
            cur_x = bw
        else:
            start_x = cur_x - overlap
            weights = []
            for dx in range(overlap):
                w_new = 0.5 * (1.0 - math.cos(math.pi * (dx + 0.5) / overlap))
                denom = math.sqrt(w_new * w_new + (1.0 - w_new) * (1.0 - w_new))
                weights.append((w_new / denom, (1.0 - w_new) / denom))
            for y in range(h):
                for dx in range(overlap):
                    wn, wo = weights[dx]
                    xx = start_x + dx
                    r0, g0, b0 = op[xx, y]
                    r1, g1, b1 = bp[dx, y]
                    op[xx, y] = (
                        int(max(0, min(255, round(mr + wo * (r0 - mr) + wn * (r1 - mr))))),
                        int(max(0, min(255, round(mg + wo * (g0 - mg) + wn * (g1 - mg))))),
                        int(max(0, min(255, round(mb + wo * (b0 - mb) + wn * (b1 - mb))))),
                    )
                for dx in range(overlap, bw):
                    op[start_x + dx, y] = bp[dx, y]
            cur_x = start_x + bw
    return out


def blend_bands_vertical(bands, overlap, mean_rgb):
    """Stitch photographic horizontal bands vertically with variance-preserving cosine overlap."""
    w = bands[0].size[0]
    total_h = sum(b.size[1] for b in bands) - overlap * (len(bands) - 1)
    out = Image.new("RGB", (w, total_h))
    op = out.load()
    mr, mg, mb = mean_rgb
    cur_y = 0
    for idx, band in enumerate(bands):
        bw, bh = band.size
        bp = band.load()
        if idx == 0:
            for y in range(bh):
                for x in range(w):
                    op[x, y] = bp[x, y]
            cur_y = bh
        else:
            start_y = cur_y - overlap
            for dy in range(overlap):
                w_new = 0.5 * (1.0 - math.cos(math.pi * (dy + 0.5) / overlap))
                denom = math.sqrt(w_new * w_new + (1.0 - w_new) * (1.0 - w_new))
                wn, wo = w_new / denom, (1.0 - w_new) / denom
                yy = start_y + dy
                for x in range(w):
                    r0, g0, b0 = op[x, yy]
                    r1, g1, b1 = bp[x, dy]
                    op[x, yy] = (
                        int(max(0, min(255, round(mr + wo * (r0 - mr) + wn * (r1 - mr))))),
                        int(max(0, min(255, round(mg + wo * (g0 - mg) + wn * (g1 - mg))))),
                        int(max(0, min(255, round(mb + wo * (b0 - mb) + wn * (b1 - mb))))),
                    )
            for dy in range(overlap, bh):
                yy = start_y + dy
                for x in range(w):
                    op[x, yy] = bp[x, dy]
            cur_y = start_y + bh
    return out


def roll_periodic(img, dx, dy):
    """Cyclically shift an image by (dx, dy) pixels."""
    w, h = img.size
    dx %= w
    dy %= h
    out = Image.new(img.mode, (w, h))
    out.paste(img.crop((w - dx, h - dy, w, h)), (0, 0))
    out.paste(img.crop((0, h - dy, w - dx, h)), (dx, 0))
    out.paste(img.crop((w - dx, 0, w, h - dy)), (0, dy))
    out.paste(img.crop((0, 0, w - dx, h - dy)), (dx, dy))
    return out


def mix_variance_preserving(img1, img2, mean_rgb, weight2=0.30):
    """Energy-preserving mix of two aligned tiles around mean_rgb."""
    w, h = img1.size
    p1 = img1.load()
    p2 = img2.load()
    out = Image.new("RGB", (w, h))
    op = out.load()
    mr, mg, mb = mean_rgb
    a = 1.0 - weight2
    b = weight2
    denom = math.sqrt(a * a + b * b)
    wa, wb = a / denom, b / denom
    for y in range(h):
        for x in range(w):
            r1, g1, b1 = p1[x, y]
            r2, g2, b2 = p2[x, y]
            op[x, y] = (
                int(max(0, min(255, round(mr + wa * (r1 - mr) + wb * (r2 - mr))))),
                int(max(0, min(255, round(mg + wa * (g1 - mg) + wb * (g2 - mg))))),
                int(max(0, min(255, round(mb + wa * (b1 - mb) + wb * (b2 - mb))))),
            )
    return out


def inject_micro_grain(base_img, grain_tile_rgb, strength=0.45):
    """Transfer crisp high-frequency mineral grain (radius 2.5 high-pass) from a periodic photo tile."""
    w, h = base_img.size
    g_luma = grain_tile_rgb.resize((w, h), Image.BICUBIC).convert("L")
    g_low = periodic_gaussian_blur(g_luma, radius=2.5, wrap_x=True, wrap_y=(w == h))
    bp = base_img.load()
    gp = g_luma.load()
    lp = g_low.load()
    out = Image.new("RGB", (w, h))
    op = out.load()
    for y in range(h):
        for x in range(w):
            hp = (gp[x, y] - lp[x, y]) * strength
            r, g, b = bp[x, y]
            op[x, y] = (
                int(max(0, min(255, round(r + hp)))),
                int(max(0, min(255, round(g + hp)))),
                int(max(0, min(255, round(b + hp)))),
            )
    return out


def adjust_exact_mean(img, target_rgb):
    """Shift an RGB image gently so its global mean matches target_rgb."""
    st = ImageStat.Stat(img).mean
    dr, dg, db = target_rgb[0] - st[0], target_rgb[1] - st[1], target_rgb[2] - st[2]
    w, h = img.size
    sp = img.load()
    out = Image.new("RGB", (w, h))
    op = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b = sp[x, y]
            op[x, y] = (
                int(max(0, min(255, round(r + dr)))),
                int(max(0, min(255, round(g + dg)))),
                int(max(0, min(255, round(b + db)))),
            )
    return out


def derive_bump_map(im, out_size=(512, 512), strength=1.7, blur_radius=6, wrap_x=True, wrap_y=True):
    """Derive a clean, mathematically seamless grayscale high-pass bump/height map from a diffuse photo."""
    gray = im.resize(out_size, Image.BICUBIC).convert("L") if im.size != out_size else im.convert("L")
    low = periodic_gaussian_blur(gray, radius=blur_radius, wrap_x=wrap_x, wrap_y=wrap_y)
    g_px = gray.load()
    l_px = low.load()
    out = Image.new("L", out_size)
    o_px = out.load()
    w, h = out_size
    mean_g = ImageStat.Stat(gray).mean[0]
    for y in range(h):
        for x in range(w):
            hp = (g_px[x, y] - l_px[x, y]) * strength + 128.0
            med = (g_px[x, y] - mean_g) * 0.45 + 128.0
            val = int(max(0, min(255, round(0.75 * hp + 0.25 * med))))
            o_px[x, y] = val
    return ImageEnhance.Contrast(out).enhance(1.22)


def save_jpg(im, path, quality=85, subsampling=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    kwargs = {"format": "JPEG", "quality": quality, "optimize": True, "progressive": True}
    if subsampling is not None:
        kwargs["subsampling"] = subsampling
    im.save(path, **kwargs)
    return os.path.getsize(path)


def save_png(im, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, format="PNG", optimize=True)
    return os.path.getsize(path)


# =============================================================================
# 3. EXTRACT ALL TILEABLE SURFACE & ROOF MATERIALS + BUMP MAPS
# =============================================================================

def build_road_and_pavement_materials(save_immediately=False):
    """
    Build truly seamless, illumination-flattened June 2026 Tskaltubo road asphalt,
    primary highway asphalt, red-and-white zebra crosswalk, clean light-grey concrete
    sidewalk, weathered precast concrete curb, and matching periodic bump maps.
    """
    im_sv20 = load_src(f"{SVC}/sv_20_avaliani_e01_terracotta_north_flank.png")
    im_sv25 = load_src(f"{SVC}/sv_25_avaliani_e03_vp1_nw_corridor.png")
    im_sv22 = load_src(f"{SVC}/sv_22_avaliani_e02_corridor_nw_45m.png")
    im_sv19 = load_src(f"{SVC}/sv_19_avaliani_entry_corridor_nw.png")
    im_sv35 = load_src(f"{SVC}/sv_35_avaliani_e07_nw_toward_nikora.png")
    im_sv42 = load_src(f"{SVC}/sv_42_avaliani_m03_magniti_sw_frontal.png")

    # 3.1 Truly Seamless Medium-Cool Grey Tskaltubo Asphalt (ZERO lines, ZERO cracks, ZERO 2x2 seams!)
    ASPH_RGB = (119, 122, 127)
    a_b1 = flatten_illumination(
        warp_quad(im_sv20, [(625, 522), (1182, 522), (1200, 666), (548, 666)], (768, 320)),
        ASPH_RGB, blur_radius=13, detail_gain=1.38, max_dev=19.0, chroma_keep=0.25,
    )
    a_b2_l = flatten_illumination(
        warp_quad(im_sv25, [(490, 460), (630, 460), (610, 565), (415, 565)], (448, 320)),
        ASPH_RGB, blur_radius=13, detail_gain=1.42, max_dev=19.0, chroma_keep=0.25,
    )
    a_b2_r = flatten_illumination(
        warp_quad(im_sv22, [(415, 456), (578, 456), (542, 588), (285, 588)], (448, 320)),
        ASPH_RGB, blur_radius=13, detail_gain=1.55, max_dev=19.0, chroma_keep=0.25,
    )
    a_b2 = blend_bands_horizontal([a_b2_l, a_b2_r], overlap=128, mean_rgb=ASPH_RGB)
    a_b3_l = flatten_illumination(
        warp_quad(im_sv20, [(660, 514), (1140, 514), (1160, 610), (620, 610)], (448, 320)),
        ASPH_RGB, blur_radius=13, detail_gain=1.38, max_dev=19.0, chroma_keep=0.25,
    )
    a_b3_r = flatten_illumination(
        warp_quad(im_sv19, [(695, 415), (905, 420), (955, 488), (665, 480)], (448, 320)),
        ASPH_RGB, blur_radius=12, detail_gain=1.50, max_dev=18.0, chroma_keep=0.25,
    )
    a_b3 = blend_bands_horizontal([a_b3_l, a_b3_r], overlap=128, mean_rgb=ASPH_RGB)

    asph_canvas = blend_bands_vertical([a_b1, a_b2, a_b3], overlap=96, mean_rgb=ASPH_RGB).crop((0, 0, 768, 768))
    asph_plain = variance_preserving_wrap_x(asph_canvas, 512, ASPH_RGB)
    asph_plain = variance_preserving_wrap_y(asph_plain, 512, ASPH_RGB)
    asph_plain = mix_variance_preserving(
        asph_plain, roll_periodic(asph_plain.transpose(Image.ROTATE_90), 173, 311), ASPH_RGB, weight2=0.32
    )
    low_a = periodic_gaussian_blur(asph_plain, radius=44, wrap_x=True, wrap_y=True)
    ap, lp = asph_plain.load(), low_a.load()
    for y in range(512):
        for x in range(512):
            r, g, b = ap[x, y]
            lr, lg, lb = lp[x, y]
            ap[x, y] = (
                int(max(0, min(255, round(ASPH_RGB[0] + (r - lr) + (lr - ASPH_RGB[0]) * 0.25)))),
                int(max(0, min(255, round(ASPH_RGB[1] + (g - lg) + (lg - ASPH_RGB[1]) * 0.25)))),
                int(max(0, min(255, round(ASPH_RGB[2] + (b - lb) + (lb - ASPH_RGB[2]) * 0.25)))),
            )
    asph_plain = adjust_exact_mean(asph_plain, ASPH_RGB)

    # 3.2 Cleaned Primary Highway Asphalt (EXACT same base + subtle weathered white dashed centerline ONLY!)
    asph_primary = asph_plain.copy()
    ap_px = asph_primary.load()
    base_px = asph_plain.load()
    wear_src = roll_periodic(asph_plain.convert("L"), 97, 223).load()
    wear_low = periodic_gaussian_blur(roll_periodic(asph_plain.convert("L"), 151, 79), 12).load()
    paint_rgb = (232, 230, 223)
    dashes = [(48, 208), (304, 464)]  # Two 160px dashes + 96px gaps, periodic across y=0/512
    for y in range(512):
        vy = 0.0
        for y0, y1 in dashes:
            if y0 - 2 <= y <= y1 + 2:
                e_top = max(0.0, min(1.0, (y - (y0 - 2)) / 3.0))
                e_bot = max(0.0, min(1.0, ((y1 + 2) - y) / 3.0))
                vy = max(vy, min(e_top, e_bot))
        if vy <= 0.0:
            continue
        for x in range(246, 267):
            dist_c = abs((x + 0.5) - 256.0)
            if dist_c > 8.5:
                continue
            vx = max(0.0, min(1.0, (7.7 - dist_c) / 1.4))  # ~14px centered at x=256
            br, bg, bb = base_px[x, y]
            bluma = 0.299 * br + 0.587 * bg + 0.114 * bb
            pore_factor = max(0.45, min(1.06, 0.88 + (bluma - 122.0) * 0.016))
            patch_wear = max(0.78, min(1.06, 0.95 + (wear_low[x, y] - 122.0) * 0.025 + (wear_src[x, y] - 122.0) * 0.008))
            alpha = max(0.0, min(0.84, 0.72 * vx * vy * pore_factor * patch_wear))
            ap_px[x, y] = (
                int(max(0, min(255, round(br * (1.0 - alpha) + paint_rgb[0] * alpha)))),
                int(max(0, min(255, round(bg * (1.0 - alpha) + paint_rgb[1] * alpha)))),
                int(max(0, min(255, round(bb * (1.0 - alpha) + paint_rgb[2] * alpha)))),
            )

    # 3.3 Real weathered Georgian Red-and-White Zebra Crosswalk on new seamless asphalt
    zebra_base = asph_plain.resize((512, 256), Image.BICUBIC)
    zebra = zebra_base.copy()
    zd = ImageDraw.Draw(zebra, "RGBA")
    zd.rectangle([0, 0, 512, 256], fill=(182, 52, 46, 195))
    for x in range(18, 500, 84):
        zd.rectangle([x, 18, x + 44, 238], fill=(236, 234, 226, 225))
    zebra = Image.blend(zebra, zebra_base, 0.16)

    # 3.4 Truly Seamless Clean Light Warm-Grey Concrete Sidewalk (ZERO circular pothole/blotch, ZERO 2x2 seam!)
    SW_RGB = (182, 180, 174)
    sw_p1 = flatten_illumination(
        warp_quad(im_sv35, [(1042, 578), (1192, 586), (1205, 646), (1055, 640)], (320, 220)),
        SW_RGB, blur_radius=12, detail_gain=0.92, max_dev=15.0, chroma_keep=0.22,
    )
    sw_p2 = flatten_illumination(
        warp_quad(im_sv42, [(892, 476), (1062, 476), (1076, 514), (888, 514)], (320, 220)),
        SW_RGB, blur_radius=11, detail_gain=1.35, max_dev=14.0, chroma_keep=0.22,
    )
    sw_row1 = blend_bands_horizontal([sw_p1, sw_p2, sw_p1.transpose(Image.ROTATE_180)], overlap=96, mean_rgb=SW_RGB)
    sw_row2 = blend_bands_horizontal([sw_p2.transpose(Image.ROTATE_180), sw_p1, sw_p2], overlap=96, mean_rgb=SW_RGB)
    sw_row3 = blend_bands_horizontal([sw_p1, sw_p2, sw_p1], overlap=96, mean_rgb=SW_RGB)
    sw_row4 = blend_bands_horizontal([sw_p2, sw_p1.transpose(Image.ROTATE_180), sw_p2], overlap=96, mean_rgb=SW_RGB)
    sw_row5 = blend_bands_horizontal([sw_p1.transpose(Image.ROTATE_180), sw_p2, sw_p1], overlap=96, mean_rgb=SW_RGB)
    sw_canvas = blend_bands_vertical([sw_row1, sw_row2, sw_row3, sw_row4, sw_row5], overlap=64, mean_rgb=SW_RGB).crop((0, 0, 768, 768))
    sidewalk = variance_preserving_wrap_x(sw_canvas, 512, SW_RGB)
    sidewalk = variance_preserving_wrap_y(sidewalk, 512, SW_RGB)
    sidewalk = mix_variance_preserving(
        sidewalk, roll_periodic(sidewalk.transpose(Image.ROTATE_90), 197, 283), SW_RGB, weight2=0.34
    )
    sidewalk = inject_micro_grain(sidewalk, roll_periodic(asph_plain, 83, 199), strength=0.62)
    low_s = periodic_gaussian_blur(sidewalk, radius=36, wrap_x=True, wrap_y=True)
    sp, lp = sidewalk.load(), low_s.load()
    for y in range(512):
        for x in range(512):
            r, g, b = sp[x, y]
            lr, lg, lb = lp[x, y]
            sp[x, y] = (
                int(max(0, min(255, round(SW_RGB[0] + (r - lr) + (lr - SW_RGB[0]) * 0.25)))),
                int(max(0, min(255, round(SW_RGB[1] + (g - lg) + (lg - SW_RGB[1]) * 0.25)))),
                int(max(0, min(255, round(SW_RGB[2] + (b - lb) + (lb - SW_RGB[2]) * 0.25)))),
            )
    clean_concrete_base = sidewalk.copy()

    # Subtle authentic weathered concrete slab expansion joints at 128 and 384 (2m x 2m slabs)
    sw_px = sidewalk.load()
    sw_noise = roll_periodic(sidewalk.convert("L"), 131, 353).load()
    for jpos in (128, 384):
        for x in range(512):
            wobble = max(-1, min(1, int(round((sw_noise[x, jpos] - 180.0) * 0.045))))
            gmod = max(0.65, min(1.25, 1.0 + (180.0 - sw_noise[x, (jpos + 3) % 512]) * 0.022))
            for dy, delta in [(-2, -5), (-1, -17), (0, -23), (1, -9), (2, +5)]:
                yy = (jpos + wobble + dy) % 512
                r, g, b = sw_px[x, yy]
                dd = delta * gmod if delta < 0 else delta
                sw_px[x, yy] = (
                    int(max(0, min(255, round(r + dd)))),
                    int(max(0, min(255, round(g + dd)))),
                    int(max(0, min(255, round(b + dd * 1.04)))),
                )
        for y in range(512):
            wobble = max(-1, min(1, int(round((sw_noise[jpos, y] - 180.0) * 0.045))))
            gmod = max(0.65, min(1.25, 1.0 + (180.0 - sw_noise[(jpos + 3) % 512, y]) * 0.022))
            for dx, delta in [(-1, -10), (0, -15), (1, -6), (2, +3)]:
                xx = (jpos + wobble + dx) % 512
                r, g, b = sw_px[xx, y]
                dd = delta * gmod if delta < 0 else delta
                sw_px[xx, y] = (
                    int(max(0, min(255, round(r + dd)))),
                    int(max(0, min(255, round(g + dd)))),
                    int(max(0, min(255, round(b + dd * 1.04)))),
                )
    sidewalk = adjust_exact_mean(sidewalk, SW_RGB)

    # 3.4b Crisp Weathered Precast Concrete Curb (512x256, horizontally seamless, joints every ~1.0m, bottom 12% soil)
    CURB_RGB = (169, 167, 162)
    curb = adjust_exact_mean(roll_periodic(clean_concrete_base, 71, 149).crop((0, 0, 512, 256)), CURB_RGB)
    curb = inject_micro_grain(curb, roll_periodic(asph_plain, 41, 17).crop((0, 0, 512, 256)), strength=0.22)
    cp = curb.load()
    c_noise = roll_periodic(clean_concrete_base.convert("L"), 113, 67).crop((0, 0, 512, 256)).load()
    joints = (85, 256, 427)  # 3 precast blocks across 512px (~1.0m spacing)
    block_shifts = (+2.5, -2.5, +0.5)
    for y in range(256):
        top_boost = 11.0 * ((1.0 - y / 24.0) ** 2) if y < 24 else 0.0
        bot_t = ((y - 225) / 30.0) ** 2 if y >= 225 else 0.0  # Bottom 12% only (y=225..255)
        for x in range(512):
            bshift = block_shifts[0] if (x < 85 or x >= 427) else (block_shifts[1] if x < 256 else block_shifts[2])
            r, g, b = cp[x, y]
            soil_mod = max(0.55, min(1.35, 0.78 + 0.50 * ((c_noise[x, y] - 180.0) / 20.0)))
            cp[x, y] = (
                int(max(0, min(255, round(r + bshift + top_boost - 32.0 * bot_t * soil_mod)))),
                int(max(0, min(255, round(g + bshift + top_boost - 33.0 * bot_t * soil_mod)))),
                int(max(0, min(255, round(b + bshift + top_boost - 37.0 * bot_t * soil_mod)))),
            )
    for jx in joints:
        for y in range(256):
            gmod = max(0.75, min(1.22, 1.0 + (180.0 - c_noise[jx, y]) * 0.02))
            for dx, delta in [(-3, +5), (-2, -12), (-1, -34), (0, -40), (1, -30), (2, -10), (3, +6)]:
                xx = (jx + dx) % 512
                r, g, b = cp[xx, y]
                dd = delta * gmod if delta < 0 else delta
                cp[xx, y] = (
                    int(max(0, min(255, round(r + dd)))),
                    int(max(0, min(255, round(g + dd)))),
                    int(max(0, min(255, round(b + dd * 1.05)))),
                )
    curb = adjust_exact_mean(curb, CURB_RGB)

    road_mats = {
        "asphalt_plain_real": asph_plain,
        "asphalt_real": asph_plain,
        "asphalt_primary_real": asph_primary,
        "zebra_crosswalk_real": zebra,
        "sidewalk_concrete": sidewalk,
        "curb_concrete": curb,
    }
    road_bumps = {
        "asphalt_bump": derive_bump_map(asph_plain, (512, 512), strength=1.8, blur_radius=5, wrap_x=True, wrap_y=True),
        "sidewalk_bump": derive_bump_map(sidewalk, (512, 512), strength=1.6, blur_radius=5, wrap_x=True, wrap_y=True),
        "curb_bump": derive_bump_map(curb, (512, 256), strength=1.7, blur_radius=5, wrap_x=True, wrap_y=False),
    }

    if save_immediately:
        total_bytes = 0
        for name, img in road_mats.items():
            total_bytes += save_jpg(img, os.path.join(OUT_MATERIALS, f"{name}.jpg"), quality=90)
        for bname, bimg in road_bumps.items():
            total_bytes += save_jpg(bimg, os.path.join(OUT_MATERIALS, f"{bname}.jpg"), quality=84)
        print(f"Saved {len(road_mats)} road/pavement diffuse textures + {len(road_bumps)} seamless bump maps ({total_bytes / 1024:.1f} KB)")
    return road_mats, road_bumps


def build_materials():
    print("\n=== EXTRACTING PHOTOGRAPHIC SURFACE & ROOF MATERIALS ===")
    road_mats, road_bumps = build_road_and_pavement_materials(save_immediately=False)
    saved = dict(road_mats)
    asph_local = road_mats["asphalt_plain_real"]
    sidewalk = road_mats["sidewalk_concrete"]
    curb = road_mats["curb_concrete"]

    # 3.5 Real interlocking paver forecourt / park pavers (PURE paver zone from f9909899/step_2.png!)
    im_nik = load_src(f"{MID}/step_2.png")
    pv_patch = warp_quad(im_nik, [(310, 444), (478, 444), (464, 516), (268, 516)], (512, 512))
    paver = make_seamless_tile(normalize_daylight(pv_patch, target_luma=160, contrast=1.14, color=0.94), (512, 512), mode="offset_blend")
    saved["paver_forecourt"] = paver

    # 3.6 Real rough-hewn tan stone retaining wall (PURE leaf-free stone blocks from 05abb980/step_16.png left stone section!)
    im_wsh = load_src(f"{WES}/step_16.png")
    st_patch = warp_quad(im_wsh, [(8, 344), (244, 344), (244, 480), (8, 480)], (512, 512))
    stone_wall = make_seamless_tile(normalize_daylight(st_patch, target_luma=132, contrast=1.16, color=1.06), (512, 512), mode="offset_blend")
    saved["stone_wall_avaliani"] = stone_wall

    # 3.7 Real cut-limestone ashlar masonry (PURE window-free ashlar stone courses from Public School upper wall!)
    im_sch = load_src(f"{MID}/step_10.png")
    # Upper clean stone band above 2F windows (x=340..845, y=166..234) — ZERO windows!
    la_band1 = warp_quad(im_sch, [(340, 174), (840, 152), (840, 224), (340, 238)], (512, 128))
    la_sq = Image.new("RGB", (512, 512))
    la_sq.paste(la_band1, (0, 0))
    la_sq.paste(ImageOps.mirror(la_band1), (0, 128))
    la_sq.paste(la_band1.crop((128, 0, 512, 128)), (0, 256))
    la_sq.paste(la_band1.crop((0, 0, 128, 128)), (384, 256))
    la_sq.paste(ImageOps.mirror(la_band1), (0, 384))
    limestone = make_seamless_tile(normalize_daylight(la_sq, target_luma=170, contrast=1.12, color=1.0), (512, 512), mode="offset_blend")
    saved["limestone_ashlar"] = limestone

    # 3.8 Real unplastered grey cinder-block masonry (PURE cinder-block section from 05abb980/step_16.png)
    cb_patch = warp_quad(im_wsh, [(334, 344), (664, 344), (664, 484), (334, 484)], (512, 512))
    cinder = make_seamless_tile(normalize_daylight(cb_patch, target_luma=136, contrast=1.15, color=0.95), (512, 512), mode="offset_blend")
    saved["cinder_block_real"] = cinder

    # 3.9 Real terracotta corrugated / tiled roof (PURE red tiles from f9909899/step_14.png, ZERO blue sign!)
    im_aph = load_src(f"{MID}/step_14.png")
    rt_patch = warp_quad(im_aph, [(520, 314), (730, 322), (726, 368), (508, 364)], (512, 512))
    roof_terra = make_seamless_tile(normalize_daylight(rt_patch, target_luma=112, contrast=1.18, color=1.15), (512, 512), mode="offset_blend")
    saved["roof_terracotta_real"] = roof_terra

    # 3.10 Real weathered corrugated grey asbestos-cement wave roof (clean parallel corrugations, NO bow-tie!)
    im_ms = load_src(f"{BAZ}/step_12.png")
    ra_patch = warp_quad(im_ms, [(1100, 388), (1395, 362), (1395, 394), (1100, 412)], (512, 512))
    roof_asb = make_seamless_tile(normalize_daylight(ra_patch, target_luma=132, contrast=1.20, color=0.90), (512, 512), mode="offset_blend")
    saved["roof_asbestos_real"] = roof_asb

    # 3.11 Real Sanatorium Miner oxidized rust-red & silver-grey zinc patched metal roof (aerial Wikimedia photo!)
    im_ma = load_src(f"{REF}/Georgia__Imereti_-_Meshakhte_Sanatorium_Building__Tskaltubo_.jpg")
    rm_left = warp_quad(im_ma, [(126, 114), (200, 118), (212, 206), (118, 224)], (256, 512))
    rm_right = warp_quad(im_ma, [(758, 120), (838, 134), (848, 236), (748, 218)], (256, 512))
    rm_comb = Image.new("RGB", (512, 512))
    rm_comb.paste(rm_left, (0, 0))
    rm_comb.paste(rm_right, (256, 0))
    roof_miner = make_seamless_tile(normalize_daylight(rm_comb, target_luma=130, contrast=1.15, color=1.12), (512, 512), mode="offset_blend")
    saved["roof_miner_rust_real"] = roof_miner

    # 3.12 Real dark charcoal standing-seam metal roof (aligned strictly along seams from 0e415b00/step_26.png!)
    im_ch = load_src(f"{EAS}/step_26.png")
    rc_patch = warp_quad(im_ch, [(386, 56), (468, 114), (452, 140), (370, 86)], (512, 512))
    roof_charcoal = make_seamless_tile(normalize_daylight(rc_patch, target_luma=72, contrast=1.24, color=0.92), (512, 512), mode="offset_blend")
    saved["roof_charcoal_seam_real"] = roof_charcoal

    # 3.13 Real teal-green scalloped copper dome tiles (PURE tiles from LEFT Magnolia dome — ZERO streetlight pole!)
    im_mg = load_src(f"{REF}/Park_gates_in_Tskaltubo_2023-08-22.jpg")
    cop_patch = warp_quad(im_mg, [(186, 186), (234, 186), (238, 210), (182, 210)], (512, 512))
    roof_copper = make_seamless_tile(normalize_daylight(cop_patch, target_luma=108, contrast=1.22, color=1.25), (512, 512), mode="offset_blend")
    saved["roof_copper_scallop_real"] = roof_copper

    # 3.14 Real Colchis Tskaltubo sunlit park grass (from 372eefc5/step_17_shot_3.png)
    im_gr = load_src(f"{MIN}/step_17_shot_3.png")
    gr_patch = warp_quad(im_gr, [(752, 424), (854, 434), (862, 510), (744, 492)], (512, 512))
    grass = make_seamless_tile(normalize_daylight(gr_patch, target_luma=120, contrast=1.10, color=1.10), (512, 512), mode="offset_blend")
    saved["grass_real"] = grass

    # 3.15 Clean seamless weathered Georgian mineral stucco plaster (ZERO power lines / seams!)
    stucco = generate_clean_stucco_tile(512)
    saved["stucco_real"] = stucco

    # 3.16 26 May Stadium FIFA Football Pitch Turf w/ alternating mowed stripes (512x512 seamless XY)
    # Derived from real Tskaltubo grass grain with lush mowed light/dark vertical bands!
    turf_base = flatten_illumination(
        grass, (68, 128, 46), blur_radius=18, detail_gain=1.32, max_dev=22.0, chroma_keep=0.38
    )
    turf_base = mix_variance_preserving(
        turf_base, roll_periodic(turf_base.transpose(Image.ROTATE_90), 137, 241), (68, 128, 46), weight2=0.32
    )
    pitch_turf = turf_base.copy()
    tp = pitch_turf.load()
    rng_t = random.Random(2605)
    # 2 full light+dark mowed stripe cycles across 512px (4 bands of 128px, soft 8px mower transition)
    for y in range(512):
        for x in range(512):
            r, g, b = tp[x, y]
            # Smooth square-wave mowing pattern (period 256px)
            s_wave = math.sin(2.0 * math.pi * (x + 0.5) / 256.0)
            stripe = math.tanh(s_wave * 4.5)  # crisp alternating mowed grass direction sheen
            # Subtle vertical blade micro-streaks along mowing direction
            blade = (rng_t.random() - 0.5) * 6.5
            dr = stripe * 8.5 + blade * 0.7
            dg = stripe * 13.5 + blade * 1.15
            db = stripe * 5.0 + blade * 0.55
            tp[x, y] = (
                int(max(0, min(255, round(r + dr)))),
                int(max(0, min(255, round(g + dg)))),
                int(max(0, min(255, round(b + db)))),
            )
    saved["stadium_pitch_turf"] = pitch_turf

    # 3.17 26 May Stadium Terracotta-Red Tartan Athletic Running Track (512x512 seamless XY)
    # Built from real fine mineral asphalt aggregate re-toned to weathered EPDM brick-red track!
    TRACK_RGB = (160, 72, 56)
    track = flatten_illumination(
        asph_local, TRACK_RGB, blur_radius=12, detail_gain=1.38, max_dev=18.0, chroma_keep=0.18
    )
    # Subtle longitudinal lane-wear brush texture + EPDM rubber micro-granules
    track_grain = _combine_bark_layers(512, [(4, 16, 0.7), (10, 40, 0.5), (64, 128, 0.35)], seed_base=2650)
    trp = track.load()
    rng_tr = random.Random(2651)
    for y in range(512):
        row = y * 512
        for x in range(512):
            r, g, b = trp[x, y]
            lane_w = (track_grain[row + x] - 0.5) * 14.0
            epdm = (rng_tr.random() - 0.5) * 10.0
            trp[x, y] = (
                int(max(0, min(255, round(r + lane_w * 0.85 + epdm)))),
                int(max(0, min(255, round(g + lane_w * 0.55 + epdm * 0.65)))),
                int(max(0, min(255, round(b + lane_w * 0.50 + epdm * 0.55)))),
            )
    saved["stadium_track_red"] = adjust_exact_mean(track, TRACK_RGB)

    # 3.18 Cold Lake Stone-Tile / Cobblestone Lakeside Promenade & Terrace (512x512 seamless XY)
    im_lp = load_src(f"{SVR}/scout2_stadium_lake/step_97_shot_1_lake_sw_promenade.png")
    im_lr = load_src(f"{SVR}/scout2_stadium_lake/step_72_shot_2_lakeside_photo_5.png")
    COBBLE_RGB = (164, 166, 162)
    lc_prom = flatten_illumination(
        warp_quad(im_lp, [(532, 464), (924, 464), (1056, 650), (392, 650)], (512, 512)),
        COBBLE_RGB, blur_radius=24, detail_gain=1.22, max_dev=24.0, chroma_keep=0.25,
    )
    lc_terr = flatten_illumination(
        warp_quad(im_lr, [(670, 520), (1016, 515), (1046, 656), (620, 656)], (512, 512)),
        COBBLE_RGB, blur_radius=22, detail_gain=1.18, max_dev=22.0, chroma_keep=0.25,
    )
    lc_mix = Image.blend(lc_prom, lc_terr, 0.35)
    lakeside_cobble = make_seamless_tile(lc_mix, (512, 512), mode="offset_blend")
    # Crisp subtle stone-flagstone course joints (4x4 staggered lakeside stone pavers)
    lcp = lakeside_cobble.load()
    for row_i in range(4):
        jy = row_i * 128
        for x in range(512):
            for dy, d in [(-1, -18), (0, -30), (1, -14), (2, +6)]:
                yy = (jy + dy) % 512
                r, g, b = lcp[x, yy]
                lcp[x, yy] = _clamp_rgb(r + d, g + d, b + d)
        x_off = 64 if (row_i % 2 == 1) else 0
        for col_i in range(4):
            jx = (col_i * 128 + x_off) % 512
            for y in range(jy, jy + 128):
                for dx, d in [(-1, -16), (0, -26), (1, -12), (2, +5)]:
                    xx = (jx + dx) % 512
                    r, g, b = lcp[xx, y]
                    lcp[xx, y] = _clamp_rgb(r + d, g + d, b + d)
    saved["lakeside_cobble"] = adjust_exact_mean(lakeside_cobble, COBBLE_RGB)

    # 3.19 Cold Lake Weathered Wooden Pier & Boardwalk Planks (512x512 seamless XY, shadow-free!)
    im_wp82 = load_src(f"{SVR}/scout2_stadium_lake/step_82.png")
    WOOD_RGB = (150, 128, 106)
    wp_clean = flatten_illumination(
        warp_quad(im_wp82, [(720, 548), (1160, 552), (1160, 676), (704, 676)], (512, 256)),
        WOOD_RGB, blur_radius=12, detail_gain=0.95, max_dev=14.0, chroma_keep=0.25,
    )
    # Build 8 crisp horizontal weathered timber planks (64px each) with staggered butt seams & organic wood fiber grain!
    wood_grain = _combine_bark_layers(512, [(5, 56, 0.95), (14, 128, 0.72), (40, 240, 0.40)], seed_base=3900)
    wood_rings = _combine_bark_layers(512, [(3, 24, 0.8), (8, 64, 0.55)], seed_base=3920)
    wood_planks = Image.new("RGB", (512, 512))
    rng_w = random.Random(3901)
    plank_tones = [(-11, -10, -8), (+8, +6, +3), (-4, -3, -2), (+12, +9, +5), (-9, -7, -6), (+4, +3, +1), (-13, -11, -8), (+7, +5, +3)]
    for pi in range(8):
        y_src = (pi * 23) % 180
        strip = wp_clean.crop((0, y_src, 512, y_src + 64))
        strip = roll_periodic(strip, rng_w.randint(0, 511), 0)
        strip = make_midpier_seamless(strip, (512, 64), overlap_frac=0.12)
        sp = strip.load()
        dr_p, dg_p, db_p = plank_tones[pi]
        butt_x = (pi * 173 + 96) % 512
        for ly in range(64):
            gy_row = (pi * 64 + ly) * 512
            gap = 0
            if ly == 0 or ly == 63:
                gap = -68
            elif ly == 1 or ly == 62:
                gap = -38
            elif ly == 2:
                gap = +10
            for x in range(512):
                r, g, b = sp[x, ly]
                wg = (wood_grain[gy_row + x] - 0.5) * 24.0 + (wood_rings[gy_row + x] - 0.5) * 14.0
                bd = abs(((x - butt_x + 256) % 512) - 256)
                bgap = -54 if bd == 0 else (-24 if bd == 1 else (+6 if bd == 2 else 0))
                d_tot = gap + bgap + wg
                sp[x, ly] = _clamp_rgb(r + dr_p + d_tot, g + dg_p + d_tot * 0.92, b + db_p + d_tot * 0.84)
        wood_planks.paste(strip, (0, pi * 64))
    saved["wood_pier_planks"] = adjust_exact_mean(wood_planks, WOOD_RGB)

    # 3.20 Cold Lake Weathered Vertical Bamboo Pool Privacy Fence (512x512 horizontally seamless)
    im_bm = load_src(f"{SVR}/scout2_stadium_lake/step_97.png")
    bm_raw = warp_quad(im_bm, [(352, 412), (656, 434), (656, 594), (352, 578)], (512, 512))
    bm_clean = normalize_daylight(bm_raw, target_luma=134, contrast=1.14, color=1.08)
    saved["bamboo_fence"] = make_midpier_seamless(bm_clean, (512, 512), overlap_frac=0.12)

    total_bytes = 0
    for name, img in saved.items():
        q = 90 if name in road_mats else 85
        total_bytes += save_jpg(img, os.path.join(OUT_MATERIALS, f"{name}.jpg"), quality=q)

    for bname, bmap in road_bumps.items():
        total_bytes += save_jpg(bmap, os.path.join(OUT_MATERIALS, f"{bname}.jpg"), quality=84)

    bump_sources = {
        "paver_bump": (paver, 1.9, 5),
        "stone_bump": (stone_wall, 2.0, 6),
        "limestone_bump": (limestone, 1.7, 6),
        "cinder_bump": (cinder, 2.0, 5),
        "roof_bump": (roof_terra, 2.1, 4),
        "stucco_bump": (stucco, 1.4, 4),
        "grass_bump": (grass, 1.6, 4),
    }
    for bname, (src_im, st, br) in bump_sources.items():
        bmap = derive_bump_map(src_im, (512, 512), strength=st, blur_radius=br)
        total_bytes += save_jpg(bmap, os.path.join(OUT_MATERIALS, f"{bname}.jpg"), quality=78)

    total_bumps = len(road_bumps) + len(bump_sources)
    print(f"Saved {len(saved)} diffuse materials + {total_bumps} bump maps ({total_bytes / 1024:.1f} KB)")
    return saved


# =============================================================================
# 4. EXTRACT ALL HERO & GENERIC BUILDING FACADES (HOMOGRAPHY RECTIFIED!)
# =============================================================================

def build_facades():
    print("\n=== EXTRACTING PERSPECTIVE-RECTIFIED REAL BUILDING FACADES ===")
    facs = {}

    # -------------------------------------------------------------------------
    # 4.1 Restaurant Magnolia (hero.magnolia)
    # -------------------------------------------------------------------------
    im_mg = load_src(f"{REF}/Park_gates_in_Tskaltubo_2023-08-22.jpg")
    mg_left_upper = warp_quad(im_mg, [(244, 222), (416, 217), (416, 368), (244, 370)], (360, 290))
    mg_left_upper = remove_vertical_stripe(mg_left_upper, 92, 114, 0, 290, margin=14)
    mg_right_upper = ImageOps.mirror(mg_left_upper)
    mg_center = warp_quad(im_mg, [(430, 215), (710, 216), (710, 456), (430, 456)], (480, 512))
    clean_ground = mg_center.crop((185, 340, 290, 510))
    mg_center = paste_feathered(mg_center, clean_ground, (270, 340, 375, 512), feather=12)
    mg_center = paste_feathered(mg_center, clean_ground, (365, 340, 470, 512), feather=12)
    mg_center = paste_feathered(mg_center, clean_ground, (0, 340, 195, 512), feather=16)

    mg_full = Image.new("RGB", (1024, 512))
    mg_full.paste(mg_left_upper.resize((320, 305), Image.BICUBIC), (0, 0))
    mg_full.paste(mg_center.resize((384, 512), Image.BICUBIC), (320, 0))
    mg_full.paste(mg_right_upper.resize((320, 305), Image.BICUBIC), (704, 0))
    mg_bot_bay = mg_center.crop((160, 300, 460, 512)).resize((320, 207), Image.BICUBIC)
    mg_full.paste(mg_bot_bay, (0, 305))
    mg_full.paste(ImageOps.mirror(mg_bot_bay), (704, 305))
    facs["magnolia"] = normalize_daylight(mg_full, target_luma=152, contrast=1.08, color=1.05)

    # -------------------------------------------------------------------------
    # 4.2 Park Hotel Tskaltubo (hero.parkHotel — dead-straight June 2026 sv_02 frontal!)
    # -------------------------------------------------------------------------
    im_ph = load_src(f"{SVC}/sv_02_park_hotel_frontal.png")
    ph_wing = warp_quad(im_ph, [(314, 298), (528, 300), (528, 398), (314, 400)], (512, 512))
    # Clean tiny hedge tips along very bottom (y=430..512) using crisp plaster/window lower edge
    ph_bot = ph_wing.crop((0, 340, 512, 428)).resize((512, 86), Image.BICUBIC)
    ph_wing = paste_feathered(ph_wing, ph_bot, (0, 426, 512, 512), feather=8)
    facs["parkHotel"] = make_horizontal_seamless(normalize_daylight(ph_wing, target_luma=152, contrast=1.10, color=1.04), (512, 512))

    # -------------------------------------------------------------------------
    # 4.3 Abandoned Soviet Post Office / Brutalist Breeze-Block Building
    # -------------------------------------------------------------------------
    im_po = load_src(f"{REF}/Abandoned_post_office_if_Tskaltubo.jpg")
    po_left = warp_quad(im_po, [(58, 266), (340, 250), (340, 358), (58, 378)], (768, 384))
    facs["brutalistBreeze"] = normalize_daylight(po_left, target_luma=126, contrast=1.15, color=0.96)

    po_right = warp_quad(im_po, [(562, 298), (834, 326), (834, 412), (562, 398)], (768, 384))
    facs["postOfficeRight"] = normalize_daylight(po_right, target_luma=128, contrast=1.15, color=0.96)

    po_plinth = warp_quad(im_po, [(150, 446), (320, 446), (320, 514), (150, 514)], (512, 256))
    facs["brutalistPlinth"] = make_horizontal_seamless(normalize_daylight(po_plinth, target_luma=136, contrast=1.14, color=0.95), (512, 256))

    # -------------------------------------------------------------------------
    # 4.4 Red-Brick & Limestone Neoclassical Row (hero.brickNeoclassical)
    # FULL SYMMETRICAL elevation from June 2026 sv_08 + sv_10:
    # [South Red-Brick Wing] — [Buff Limestone Ashlar Center] — [North Red-Brick Wing]!
    # -------------------------------------------------------------------------
    im_bn_sv = load_src(f"{DCA}/step_14.png")
    # Strip the blue Georgian street-address plaque (x=571..594, y=324..334) and white MASSAJ sticker (x=713..755, y=349..377)
    # directly on the source frame so ZERO plaques ever leak into magnitiRearWing, gen_georgianHouse, or house variants!
    im_bn_sv = paste_feathered(im_bn_sv, im_bn_sv.crop((560, 258, 612, 298)), (560, 310, 612, 350), feather=6)
    im_bn_sv = paste_feathered(im_bn_sv, im_bn_sv.crop((710, 258, 760, 296)), (710, 344, 760, 382), feather=6)
    im_bn_s = load_src(f"{SVC}/sv_08_brick_row_south_wing.png")
    im_bn_n = load_src(f"{SVC}/sv_10_brick_row_north_nektari.png")
    bn_south = warp_quad(im_bn_s, [(396, 130), (686, 102), (686, 422), (396, 418)], (288, 512))
    bn_center = warp_quad(im_bn_s, [(692, 102), (1092, 54), (1092, 420), (692, 422)], (448, 512))
    bn_north = warp_quad(im_bn_n, [(296, 184), (528, 152), (522, 418), (282, 418)], (288, 512))
    bn_full = Image.new("RGB", (1024, 512))
    bn_full.paste(bn_south, (0, 0))
    bn_full.paste(bn_center, (288, 0))
    bn_full.paste(match_luma(bn_north, bn_south, 0.65), (736, 0))
    facs["brickNeoclassical"] = normalize_daylight(bn_full, target_luma=148, contrast=1.10, color=1.06)

    # -------------------------------------------------------------------------
    # 4.5 Orion Bas-Relief Hall (hero.orionBasRelief)
    # -------------------------------------------------------------------------
    im_or = load_src(f"{DCA}/step_18.png")
    orion = warp_quad(im_or, [(302, 198), (468, 218), (468, 322), (302, 314)], (768, 576))
    facs["orionBasRelief"] = normalize_daylight(orion, target_luma=152, contrast=1.15, color=1.10)

    # -------------------------------------------------------------------------
    # 4.6 Hotel Prometheus (hero.hotelPrometheus — crisp tiled modern white stucco & glass curtain bands!)
    # Sample strictly the clean white-stucco + dark-glass balcony levels (ZERO tree clutter / messy tiled sign!)
    # -------------------------------------------------------------------------
    im_pr = load_src(f"{DCA}/step_18_shot_2.png")
    # Clean upper white arched pavilion & 2 glazed balcony stories (x=344..496, y=236..308)
    pr_top = warp_quad(im_pr, [(340, 236), (446, 244), (446, 276), (340, 274)], (512, 148))
    pr_mid = warp_quad(im_pr, [(358, 286), (546, 294), (546, 324), (358, 318)], (512, 182))
    pr_full = Image.new("RGB", (512, 512))
    pr_full.paste(pr_top, (0, 0))
    pr_full.paste(pr_mid, (0, 148))
    pr_full.paste(ImageOps.mirror(pr_mid), (0, 330))
    facs["hotelPrometheus"] = make_horizontal_seamless(normalize_daylight(pr_full, target_luma=156, contrast=1.14, color=1.04), (512, 512))

    # -------------------------------------------------------------------------
    # 4.7 Terracotta-Fin Hall (hero.terracottaGlass & hero.terracottaSide)
    # T1 FIX: Extract smooth pale-grey architectural concrete panels from sv_20 (NO dense grid!)
    # -------------------------------------------------------------------------
    im_tg = load_src(f"{MIN}/step_31_shot_2.png")
    t_glass = warp_quad(im_tg, [(752, 166), (892, 142), (896, 386), (754, 388)], (512, 512))
    facs["terracottaGlass"] = normalize_daylight(t_glass, target_luma=92, contrast=1.20, color=1.06)

    im_ts20 = load_src(f"{SVC}/sv_20_avaliani_e01_terracotta_north_flank.png")
    # 100% pure unobstructed pale-grey architectural concrete panel between corner and billboard (ZERO sky/AC/vents!)
    t_panel = warp_quad(im_ts20, [(618, 232), (656, 240), (654, 444), (616, 452)], (170, 512))
    t_side = Image.new("RGB", (512, 512))
    t_side.paste(t_panel, (0, 0))
    t_side.paste(ImageOps.mirror(t_panel), (170, 0))
    t_side.paste(t_panel.resize((172, 512), Image.BICUBIC), (340, 0))
    # Subtle authentic recessed architectural vertical panel seams at 1/3 and 2/3
    td = ImageDraw.Draw(t_side, "RGBA")
    for sx in (170, 340):
        td.line([(sx, 0), (sx, 512)], fill=(72, 76, 78, 125), width=2)
        td.line([(sx + 2, 0), (sx + 2, 512)], fill=(230, 232, 230, 65), width=1)
    facs["terracottaSide"] = make_seamless_tile(normalize_daylight(t_side, target_luma=174, contrast=1.04, color=0.90), (512, 512), mode="offset_blend")

    # -------------------------------------------------------------------------
    # 4.8 Shopping Mall Mertskhali / Old Univermag (4 Akaki Tsereteli St) & Argonauts Relief
    # Re-extracted from June 2026 neutral daylight Street View (step_137_shot_1 & step_125_shot_1):
    # crisp cream/grey limestone tuff upper facade with rhythmic dark vertical slit windows,
    # ZERO purple sunset glare, ZERO baked red cars, seamless horizontal tiling!
    # -------------------------------------------------------------------------
    im_un = load_src(f"{REF}/Georgia__Imereti__Tskaltubo_-_Заброшенный_торговый_центр__Цх.jpg")
    im_un_137 = load_src(f"{SVR}/scout1_lower/step_137_shot_1_sv_42_3278_E.png")
    im_un_125 = load_src(f"{SVR}/scout1_lower/step_125_shot_1_sv_42_3281_E_univermag.png")
    # Clean 2-bay upper limestone tuff wall strictly between solid mid-piers (x=566..982, y=156..345)
    # ZERO banners, ZERO UI card, ZERO ground colonnade or parked cars!
    un_bay_a = warp_quad(im_un_137, [(566, 158), (982, 154), (982, 344), (566, 346)], (1024, 512))
    # Subtle second bay sample from step_125 right clean span (x=828..1034, y=160..344) for tonal cross-check
    un_ref_b = warp_quad(im_un_125, [(828, 160), (1034, 158), (1034, 344), (828, 344)], (512, 512))
    un_wall = match_luma(neutralize_cast(un_bay_a, strength=0.38), neutralize_cast(un_ref_b, strength=0.38), strength=0.35)
    # Clean any subtle dark weathering streaks on bottom lip while keeping authentic limestone ashlar joints
    facs["oldUnivermag"] = make_midpier_seamless(
        normalize_daylight(un_wall, target_luma=156, contrast=1.10, color=0.88),
        (1024, 512),
        overlap_frac=0.08,
    )

    un_relief = warp_quad(im_un, [(14, 232), (924, 200), (942, 380), (10, 376)], (1024, 256))
    facs["univermagArgonauts"] = normalize_daylight(
        neutralize_cast(un_relief, strength=0.30), target_luma=138, contrast=1.16, color=0.96
    )

    # -------------------------------------------------------------------------
    # 4.9 Sanatorium Miner / Shakhtiori (hero.sanatoriumMiner)
    # -------------------------------------------------------------------------
    im_mn = load_src(f"{MIN}/step_25_shot_2.png")
    mn_4bay = warp_quad(im_mn, [(506, 180), (726, 174), (726, 434), (506, 438)], (512, 512))
    mn_8bay = Image.new("RGB", (1024, 512))
    mn_8bay.paste(mn_4bay, (0, 0))
    mn_8bay.paste(ImageOps.mirror(mn_4bay), (512, 0))
    facs["sanatoriumMiner"] = normalize_daylight(mn_8bay, target_luma=148, contrast=1.10, color=1.12)

    # -------------------------------------------------------------------------
    # 4.10 Hotel Tbilisi (hero.hotelTbilisi — DEAD-LEVEL perspective rectification!)
    # Follow exact architectural horizontals on right wing of Tskaltubo_14_14_28_610000.jpeg:
    # Top cornice: (700, 178) -> (956, 4); Ground base: (700, 548) -> (956, 584)
    # -------------------------------------------------------------------------
    im_tb = load_src(f"{REF}/Tskaltubo_14_14_28_610000.jpeg")
    tb_wing = warp_quad(im_tb, [(700, 178), (956, 4), (956, 584), (700, 548)], (512, 512))
    facs["hotelTbilisi"] = make_horizontal_seamless(normalize_daylight(tb_wing, target_luma=136, contrast=1.12, color=1.06), (512, 512))

    # -------------------------------------------------------------------------
    # 4.11 Khinkali House+ & Dental Clinic (hero.khinkaliHouse)
    # -------------------------------------------------------------------------
    im_kh = load_src(f"{EAS}/step_20.png")
    kh = warp_quad(im_kh, [(2, 260), (800, 262), (800, 412), (2, 416)], (1024, 384))
    kh = remove_vertical_stripe(kh, 282, 314, 0, 384, margin=18)
    gate_clean = kh.crop((572, 198, 704, 258)).resize((146, 126), Image.BICUBIC)
    kh = paste_feathered(kh, gate_clean, (562, 258, 708, 384), feather=8)
    bal_clean = kh.crop((778, 280, 910, 344)).resize((140, 44), Image.BICUBIC)
    kh = paste_feathered(kh, bal_clean, (786, 340, 926, 384), feather=8)
    facs["khinkaliHouse"] = normalize_daylight(kh, target_luma=138, contrast=1.14, color=1.08)

    # -------------------------------------------------------------------------
    # 4.12 Nikora Supermarket (hero.nikora)
    # -------------------------------------------------------------------------
    im_nk = load_src(f"{MID}/step_2.png")
    nk = warp_quad(im_nk, [(748, 286), (1008, 290), (1016, 412), (748, 410)], (1024, 384))
    clean_bay_r = nk.crop((815, 225, 902, 378))
    clean_bay_l = nk.crop((46, 225, 134, 374))
    for i in range(7):
        bx0 = 115 + i * 102
        bx1 = min(835, bx0 + 104)
        src_b = clean_bay_r if i % 2 == 0 else clean_bay_l
        if i == 3:
            door = nk.crop((390, 145, 520, 245)).resize((bx1 - bx0, 134), Image.BICUBIC)
            nk = paste_feathered(nk, door, (bx0, 250, bx1, 384), feather=6)
        else:
            nk = paste_feathered(nk, src_b, (bx0, 250, bx1, 384), feather=6)
    facs["nikora"] = normalize_daylight(nk, target_luma=134, contrast=1.14, color=1.12)

    # -------------------------------------------------------------------------
    # 4.13 Silknet / Impex / Kido-Kido / Hotel Imereti White Block (hero.silknet + hero.silknetSouth!)
    # Upgraded to DEAD-STRAIGHT June 2026 frontals sv_38 (38.4m West) & sv_37 (12.7m South)!
    # -------------------------------------------------------------------------
    im_sl = load_src(f"{MID}/step_6.png")
    im_sl_w = load_src(f"{SVC}/sv_38_tsereteli_silknet_west_frontage.png")
    sl = warp_quad(im_sl_w, [(168, 232), (1070, 200), (1080, 424), (154, 422)], (1024, 512))
    # Clean thin utility pole & meter box at x=286..336 (y=120..512) using adjacent white stucco & dark entrance
    sl = remove_vertical_stripe(sl, 286, 336, 0, 512, margin=26)
    # Clean small parked car tops touching bottom edge (y=462..512) by extending lower storefront glass cleanly
    for bx0, bx1 in [(350, 560), (630, 820)]:
        patch = sl.crop((bx0, 396, bx1, 458)).resize((bx1 - bx0, 54), Image.BICUBIC)
        sl = paste_feathered(sl, patch, (bx0, 458, bx1, 512), feather=6)
    facs["silknet"] = normalize_daylight(sl, target_luma=160, contrast=1.10, color=1.08)

    # hero.silknetSouth (12.7m South end facing Avaliani St: bright blue SILKNET|GEOCELL left + green door right, sv_37!)
    im_sl_s = load_src(f"{SVC}/sv_37_avaliani_m02_silknet_south_end.png")
    sl_south = warp_quad(im_sl_s, [(598, 108), (984, 158), (998, 422), (596, 424)], (512, 512))
    # Replace diagonal pine trunk cleanly with pure adjacent white stucco (x=272..326) — ZERO trunk!
    pure_white = sl_south.crop((272, 60, 326, 480))
    sl_south = paste_feathered(sl_south, pure_white.resize((86, 512), Image.BICUBIC), (176, 0, 262, 512), feather=6)
    # Clean standing person inside right green door (x=378..434, y=356..490) using clean dark glass above
    s_door = sl_south.crop((374, 302, 434, 360)).resize((62, 134), Image.BICUBIC)
    sl_south = paste_feathered(sl_south, s_door, (374, 358, 436, 492), feather=8)
    facs["silknetSouth"] = normalize_daylight(sl_south, target_luma=160, contrast=1.10, color=1.06)

    # -------------------------------------------------------------------------
    # 4.14 Clean House + Arched Barbershop (hero.cleanHouse) & Fast-Food Corner (hero.cleanHouseFastFood)
    # Upgraded to DEAD-STRAIGHT June 2026 sv_43 frontal!
    # -------------------------------------------------------------------------
    im_chf = load_src(f"{SVC}/sv_43_avaliani_m03_clean_house_frontal.png")
    ch_front = warp_quad(im_chf, [(386, 218), (882, 252), (882, 458), (386, 464)], (1024, 384))
    # Clean car roofs poking into bottom edge (y=328..384) cleanly from each bay's unobstructed lower storefront!
    for bx0, bx1 in [(120, 340), (470, 880)]:
        p = ch_front.crop((bx0, 262, bx1, 326)).resize((bx1 - bx0, 60), Image.BICUBIC)
        ch_front = paste_feathered(ch_front, p, (bx0, 324, bx1, 384), feather=8)
    facs["cleanHouse"] = normalize_daylight(ch_front, target_luma=150, contrast=1.12, color=1.10)

    # Clean House East Fast-Food elevation — ZERO blue umbrella baked onto wall!
    im_che = load_src(f"{MID}/step_8.png")
    ch_e_ff = warp_quad(im_che, [(668, 206), (598, 254), (598, 444), (668, 462)], (512, 384))
    ch_e_cornice = warp_quad(im_che, [(598, 254), (522, 304), (522, 362), (598, 326)], (512, 130))
    ch_e_arch = ch_front.crop((200, 118, 450, 380)).resize((512, 254), Image.BICUBIC)
    ch_e_right = Image.new("RGB", (512, 384))
    ch_e_right.paste(ch_e_cornice, (0, 0))
    ch_e_right.paste(match_luma(ch_e_arch, ch_e_ff, 0.7), (0, 130))
    ch_east = Image.new("RGB", (1024, 384))
    ch_east.paste(ch_e_ff, (0, 0))
    ch_east.paste(ch_e_right, (512, 0))
    facs["cleanHouseFastFood"] = normalize_daylight(ch_east, target_luma=144, contrast=1.12, color=1.08)

    # -------------------------------------------------------------------------
    # 4.15 Magniti & Hotel Terrace SW Frontal (sv_42) + East Tsereteli Elevation (sv_39)!
    # -------------------------------------------------------------------------
    im_sch = load_src(f"{MID}/step_10.png")
    im_mside = load_src(f"{MID}/step_6.png")
    im_mag_sw = load_src(f"{SVC}/sv_42_avaliani_m03_magniti_sw_frontal.png")
    im_mag_e = load_src(f"{SVC}/sv_39_tsereteli_magniti_east_elevation.png")

    # hero.magnitiSide: DEAD-STRAIGHT June 2026 East Tsereteli elevation (სასტუმრო N HOTEL + 2F white balconies + red-orange CRYSTAL!)
    ms_e = warp_quad(im_mag_e, [(584, 136), (1168, 56), (1186, 472), (588, 464)], (1024, 512))
    # Clean black hatchback car roof overlapping lower center (x=190..820, y=426..512) using unobstructed glass/plinth!
    ms_e_glass = ms_e.crop((190, 344, 790, 424)).resize((630, 88), Image.BICUBIC)
    ms_e = paste_feathered(ms_e, ms_e_glass, (190, 424, 820, 512), feather=10)
    facs["magnitiSide"] = normalize_daylight(ms_e, target_luma=152, contrast=1.10, color=1.08)

    # hero.magnitiHotel: DEAD-STRAIGHT June 2026 SW Avaliani frontal (Hotel Terrace left + red მაგნიტი + 6 crisp M bays!)
    mg_sw = warp_quad(im_mag_sw, [(106, 54), (754, 34), (754, 516), (106, 488)], (1024, 512))
    # Hard-paste clean right 2F sandstone bay over top-left Google search bar + SV card (ZERO outer feather fringe!)
    mg_2f_clean = mg_sw.crop((500, 0, 995, 200)).resize((495, 200), Image.BICUBIC)
    mg_sw.paste(mg_2f_clean, (0, 0))
    # Clean white van hood overlapping bottom-left Hotel doorway (x=0..280, y=418..512)
    mg_door_clean = mg_sw.crop((34, 316, 232, 412)).resize((276, 98), Image.BICUBIC)
    mg_sw = paste_feathered(mg_sw, mg_door_clean, (0, 414, 276, 512), feather=10)
    facs["magnitiHotel"] = normalize_daylight(mg_sw, target_luma=150, contrast=1.10, color=1.08)

    # Magniti Rear Wing (crisp high-res pale cream-grey stucco + clean dark-framed windows — ZERO blue plaques or ghosting!)
    mr_raw = warp_quad(im_bn_sv, [(446, 22), (830, 12), (830, 376), (446, 378)], (512, 512))
    mr_bays = mr_raw.crop((16, 0, 382, 512))
    mr_2bay = Image.new("RGB", (512, 512))
    mr_2bay.paste(mr_bays.resize((256, 512), Image.BICUBIC), (0, 0))
    mr_2bay.paste(ImageOps.mirror(mr_bays.resize((256, 512), Image.BICUBIC)), (256, 0))
    mr_crisp = tint_stucco_keep_windows(mr_2bay, (224, 220, 212), blend_strength=0.72)
    facs["magnitiRearWing"] = make_midpier_seamless(
        normalize_daylight(mr_crisp, target_luma=160, contrast=1.08, color=0.96), (512, 512), overlap_frac=0.06
    )

    # -------------------------------------------------------------------------
    # 4.15b Public & Art School (hero.publicSchoolAvaliani)
    # -------------------------------------------------------------------------
    ps = warp_quad(im_sch, [(172, 166), (1018, 134), (1026, 476), (170, 472)], (1024, 512))
    lime_patch = ps.crop((200, 12, 395, 130)).resize((190, 122), Image.BICUBIC)
    ps = paste_feathered(ps, lime_patch, (0, 0, 190, 122), feather=12)
    plinth_sample = ps.crop((4, 434, 114, 506))
    for px0 in range(110, 868, 102):
        ps = paste_feathered(ps, plinth_sample, (px0, 434, min(876, px0 + 110), 512), feather=10)
    facs["publicSchoolAvaliani"] = normalize_daylight(ps, target_luma=152, contrast=1.12, color=1.02)

    # -------------------------------------------------------------------------
    # 4.16 Bank of Georgia & Market "Sesili" (hero.bankOfGeorgiaSesili) & Side Pavilion (hero.marketSesili)
    # -------------------------------------------------------------------------
    im_ses = load_src(f"{MIN}/step_37_shot_3.png")
    bog_left = warp_quad(im_ses, [(98, 114), (498, 224), (498, 466), (72, 502)], (446, 512))
    ochre_patch = bog_left.crop((188, 18, 345, 118)).resize((182, 108), Image.BICUBIC)
    bog_left = paste_feathered(bog_left, ochre_patch, (0, 0, 182, 108), feather=14)
    ses_glass_l = bog_left.crop((24, 340, 200, 494)).resize((236, 100), Image.BICUBIC)
    bog_left = paste_feathered(bog_left, ses_glass_l, (210, 412, 446, 512), feather=10)

    im_bog = load_src(f"{MID}/step_12.png")
    bog_center_right = warp_quad(im_bog, [(582, 186), (798, 232), (798, 424), (582, 426)], (578, 512))
    bog_center_right = remove_vertical_stripe(bog_center_right, 116, 162, 0, 512, margin=22)
    bank_glass = bog_center_right.crop((185, 340, 320, 412)).resize((310, 106), Image.BICUBIC)
    bog_center_right = paste_feathered(bog_center_right, bank_glass, (215, 406, 525, 512), feather=10)
    orange_pier = bog_center_right.crop((534, 344, 576, 378)).resize((46, 162), Image.BICUBIC)
    bog_center_right = paste_feathered(bog_center_right, orange_pier, (532, 350, 578, 512), feather=6)

    bog_full = Image.new("RGB", (1024, 512))
    bog_full.paste(bog_left, (0, 0))
    bog_full.paste(match_luma(bog_center_right, bog_left, 0.55), (446, 0))
    facs["bankOfGeorgiaSesili"] = normalize_daylight(bog_full, target_luma=152, contrast=1.10, color=1.08)

    ms_pav = warp_quad(im_bog, [(30, 310), (206, 338), (206, 434), (30, 442)], (512, 256))
    facs["marketSesili"] = normalize_daylight(ms_pav, target_luma=134, contrast=1.14, color=1.10)

    # -------------------------------------------------------------------------
    # 4.17 Tskaltubo Market Arched Glass Hall (hero.marketHallGlass & hero.marketHallFlank)
    # Upgraded SW flank to crisp June 2026 sv_53!
    # -------------------------------------------------------------------------
    im_mh = load_src(f"{BAZ}/step_12_shot_1.png")
    mh_left = warp_quad(im_mh, [(296, 292), (508, 292), (508, 464), (296, 464)], (512, 512))
    mh_right = warp_quad(im_mh, [(686, 294), (848, 306), (848, 464), (686, 464)], (512, 512))
    mh_glass = Image.new("RGB", (1024, 512))
    mh_glass.paste(mh_left, (0, 0))
    mh_glass.paste(mh_right, (512, 0))
    facs["marketHallGlass"] = make_horizontal_seamless(normalize_daylight(mh_glass, target_luma=144, contrast=1.16, color=1.02), (1024, 512))

    # SW Avaliani flank from June 2026 sv_53 (tall frosted glass grid + off-white lower plaster + green canopy!)
    im_mhf = load_src(f"{SVC}/sv_53_market_hall_sw_avaliani_flank.png")
    mh_flank = warp_quad(im_mhf, [(714, 280), (1274, 4), (1274, 496), (714, 420)], (1024, 512))
    flank_plaster = mh_flank.crop((460, 296, 980, 382)).resize((664, 132), Image.BICUBIC)
    mh_flank = paste_feathered(mh_flank, flank_plaster, (360, 380, 1024, 512), feather=14)
    facs["marketHallFlank"] = normalize_daylight(mh_flank, target_luma=148, contrast=1.12, color=1.04)

    # -------------------------------------------------------------------------
    # 4.18 Market Plaza Strip (hero.marketPlazaStrip)
    # -------------------------------------------------------------------------
    im_ms1 = load_src(f"{BAZ}/step_12.png")
    im_ms2 = load_src(f"{BAZ}/step_15.png")
    bay1 = warp_quad(im_ms2, [(136, 412), (576, 444), (576, 558), (136, 616)], (256, 256))
    rack_patch = bay1.crop((105, 110, 175, 240)).resize((62, 110), Image.BICUBIC)
    bay1 = paste_feathered(bay1, rack_patch, (46, 145, 108, 256), feather=8)
    bay2 = warp_quad(im_ms1, [(708, 424), (1080, 414), (1080, 534), (708, 534)], (280, 256))
    nab_bot = bay2.crop((155, 140, 265, 248)).resize((155, 68), Image.BICUBIC)
    bay2 = paste_feathered(bay2, nab_bot, (0, 188, 155, 256), feather=8)
    bay3 = warp_quad(im_ms2, [(596, 404), (742, 428), (742, 526), (596, 540)], (248, 256))
    psp_glass = bay3.crop((20, 102, 220, 166)).resize((220, 90), Image.BICUBIC)
    bay3 = paste_feathered(bay3, psp_glass, (0, 166, 220, 256), feather=8)
    bay4 = warp_quad(im_ms2, [(762, 426), (836, 438), (836, 520), (762, 524)], (240, 256))
    ms_comb = Image.new("RGB", (1024, 256))
    ms_comb.paste(bay1, (0, 0))
    ms_comb.paste(bay2, (256, 0))
    ms_comb.paste(bay3, (536, 0))
    ms_comb.paste(bay4, (784, 0))
    facs["marketPlazaStrip"] = normalize_daylight(ms_comb, target_luma=144, contrast=1.12, color=1.12)

    # -------------------------------------------------------------------------
    # 4.19 South Bazaar Shops — T3 FIX & SV-47 FULL MAGENTA GIFTS UPGRADE!
    # 1. hero.bazaarBeerGallery (1202845128): [Left/East: warm peach Pastry House Aphrodite from sv_46]
    #    + [Right/West: June 2026 Beer Gallery + Beer Window from sv_47] -> matches BOTH SV-46 & SV-47!
    # -------------------------------------------------------------------------
    im_sv46 = load_src(f"{SVC}/sv_46_imereti_sq_aphrodite_pastry_frontal.png")
    im_sv47 = load_src(f"{SVC}/sv_47_imereti_sq_south_bazaar_row.png")
    im_mgf = load_src(f"{BAZ}/step_20_shot_1.png")

    # Left/East half: Warm peach Pastry House "ნამცხვრის სახლი აფროდიტე" (sv_46 x=512..894, y=336..542 — full blue sign unclipped!)
    bg_aph = warp_quad(im_sv46, [(512, 336), (894, 338), (894, 538), (512, 542)], (512, 384))
    # Right/West half: June 2026 "ლუდის გალერეა BEER GALLERY" + off-white beer window (sv_47 x=134..516, y=332..488)
    bg_beer = warp_quad(im_sv47, [(136, 332), (514, 334), (514, 488), (136, 486)], (512, 384))
    # Clean silver car rear covering lower Beer Gallery doorway (x=48..320, y=282..384) cleanly!
    bg_b_door = bg_beer.crop((78, 160, 232, 276)).resize((184, 108), Image.BICUBIC)
    bg_b_wall = bg_beer.crop((244, 176, 344, 272)).resize((112, 108), Image.BICUBIC)
    bg_beer = paste_feathered(bg_beer, bg_b_door, (44, 276, 228, 384), feather=10)
    bg_beer = paste_feathered(bg_beer, bg_b_wall, (226, 276, 338, 384), feather=10)
    bg_comb = Image.new("RGB", (1024, 384))
    bg_comb.paste(bg_aph, (0, 0))
    bg_comb.paste(match_luma(bg_beer, bg_aph, 0.45), (512, 0))
    facs["bazaarBeerGallery"] = normalize_daylight(bg_comb, target_luma=140, contrast=1.12, color=1.10)

    # 2. Beauty Salon Merlin (sv_47 x=562..750)
    merlin = warp_quad(im_mgf, [(846, 300), (1138, 290), (1138, 504), (846, 496)], (512, 256))
    facs["bazaarMerlin"] = normalize_daylight(merlin, target_luma=138, contrast=1.14, color=1.08)

    # 3. Full uncropped Magenta Gifts & Toys Shopfront from June 2026 sv_47 (x=752..1078, y=324..494)!
    mgifts_bot = warp_quad(im_sv47, [(752, 326), (1076, 324), (1076, 490), (752, 492)], (512, 250))
    # Clean black Subaru car hood covering bottom-right shopfront glass (x=118..512, y=158..250)
    mg_clean_gl = mgifts_bot.crop((26, 98, 210, 158)).resize((400, 96), Image.BICUBIC)
    mgifts_bot = paste_feathered(mgifts_bot, mg_clean_gl, (112, 154, 512, 250), feather=8)
    mgifts_top = warp_quad(im_sl, [(920, 268), (1190, 214), (1190, 310), (920, 336)], (512, 134))
    mgifts = Image.new("RGB", (512, 384))
    mgifts.paste(mgifts_top, (0, 0))
    mgifts.paste(mgifts_bot, (0, 134))
    facs["bazaarMagentaGifts"] = normalize_daylight(mgifts, target_luma=148, contrast=1.12, color=1.14)

    # -------------------------------------------------------------------------
    # 4.20 Bus Station LLC "BUTANO" (hero.butanoWall, hero.butanoFascia, hero.butanoSide)
    # Upgraded to DEAD-STRAIGHT June 2026 sv_58 boarding apron frontal!
    # -------------------------------------------------------------------------
    im_bu_26 = load_src(f"{SVC}/sv_58_busstation_butano_apron_frontal.png")
    im_bu = load_src(f"{REF}/Tskaltubo_14_17_13_809000.jpeg")
    bu_wall = warp_quad(im_bu_26, [(302, 344), (768, 344), (768, 444), (302, 444)], (1024, 384))
    facs["butanoWall"] = normalize_daylight(bu_wall, target_luma=148, contrast=1.12, color=1.10)

    # Authentic June 2026 dead-straight white cantilevered canopy fascia with centered red Georgian "ავტოსადგური"!
    bu_fascia = warp_quad(im_bu_26, [(204, 318), (820, 318), (820, 338), (204, 338)], (1024, 128))
    facs["butanoFascia"] = normalize_daylight(bu_fascia, target_luma=176, contrast=1.16, color=1.18)

    bu_side = warp_quad(im_bu, [(892, 342), (958, 352), (958, 502), (892, 498)], (512, 384))
    facs["butanoSide"] = normalize_daylight(bu_side, target_luma=148, contrast=1.08, color=1.10)

    # -------------------------------------------------------------------------
    # 4.21 Central Hotel & Cafe Migel (hero.centralHotelMigel & hero.centralHotelSide)
    # Upgraded to DEAD-STRAIGHT June 2026 sv_33 frontal (ZERO Google UI, real West glass stairwell + red awning!)
    # -------------------------------------------------------------------------
    im_cm = load_src(f"{EAS}/step_26.png")
    im_cm_26 = load_src(f"{SVC}/sv_33_avaliani_e07_central_hotel_frontal.png")
    cm_front = warp_quad(im_cm_26, [(410, 62), (806, 128), (802, 444), (402, 456)], (768, 512))
    facs["centralHotelMigel"] = normalize_daylight(cm_front, target_luma=150, contrast=1.10, color=1.06)

    cm_side = warp_quad(im_cm, [(380, 134), (566, 224), (558, 412), (350, 422)], (512, 512))
    cm_yellow_wall = cm_side.crop((14, 130, 128, 340)).resize((278, 426), Image.BICUBIC)
    cm_side = paste_feathered(cm_side, cm_yellow_wall, (108, 86, 386, 512), feather=14)
    cm_s_bot = cm_side.crop((10, 130, 140, 320)).resize((512, 160), Image.BICUBIC)
    cm_side = paste_feathered(cm_side, cm_s_bot, (0, 352, 512, 512), feather=14)
    facs["centralHotelSide"] = normalize_daylight(cm_side, target_luma=152, contrast=1.10, color=1.06)

    # -------------------------------------------------------------------------
    # 4.22 East Avaliani Street Residential Houses (CLEAN, BUSH-FREE REAL PHOTO ELEVATIONS!)
    # -------------------------------------------------------------------------
    im_h3 = load_src(f"{EAS}/step_12.png")
    im_hm = load_src(f"{EAS}/step_18.png")
    im_hb = load_src(f"{EAS}/step_22.png")
    im_oc = load_src(f"{EAS}/step_16.png")

    h3 = warp_quad(im_h3, [(758, 354), (960, 354), (960, 414), (758, 418)], (512, 210))
    h3_full = Image.new("RGB", (512, 256))
    h3_full.paste(h3, (0, 0))
    h3_plinth = facs["brutalistPlinth"].resize((512, 46), Image.BICUBIC)
    h3_full.paste(match_luma(h3_plinth, h3, 0.5), (0, 210))
    facs["houseTerracottaHip"] = normalize_daylight(h3_full, target_luma=148, contrast=1.12, color=1.05)

    hm_top = warp_quad(im_hm, [(506, 362), (728, 368), (728, 404), (506, 404)], (512, 224))
    hm_bot = tint_stucco_keep_windows(
        warp_quad(im_bn_sv, [(440, 216), (836, 216), (836, 376), (440, 378)], (512, 160)),
        (196, 218, 208),
        blend_strength=0.78,
    )
    hm_full = Image.new("RGB", (512, 384))
    hm_full.paste(hm_top, (0, 0))
    hm_full.paste(hm_bot, (0, 224))
    facs["houseMintBay"] = normalize_daylight(hm_full, target_luma=154, contrast=1.10, color=1.06)

    hb_top = warp_quad(im_hb, [(904, 346), (1026, 348), (1026, 398), (904, 400)], (256, 212))
    hb_full = Image.new("RGB", (512, 256))
    hb_full.paste(hb_top, (0, 0))
    hb_full.paste(ImageOps.mirror(hb_top), (256, 0))
    hb_full.paste(match_luma(facs["brutalistPlinth"].resize((512, 44), Image.BICUBIC), hb_top, 0.6), (0, 212))
    facs["houseBeigeLong"] = normalize_daylight(hb_full, target_luma=148, contrast=1.12, color=1.05)

    oc_top = warp_quad(im_oc, [(748, 294), (888, 276), (888, 356), (748, 362)], (512, 232))
    oc_bot = facs["brutalistPlinth"].resize((512, 152), Image.BICUBIC)
    oc_full = Image.new("RGB", (512, 384))
    oc_full.paste(oc_top, (0, 0))
    oc_full.paste(match_luma(oc_bot, oc_top, 0.5), (0, 232))
    facs["houseOchreStairs"] = normalize_daylight(oc_full, target_luma=148, contrast=1.12, color=1.06)

    cj_top = warp_quad(im_oc, [(372, 252), (484, 260), (484, 336), (372, 336)], (512, 196))
    cj_wall = cj_top.crop((330, 80, 445, 192)).resize((140, 96), Image.BICUBIC)
    cj_top = paste_feathered(cj_top, cj_wall, (50, 100, 190, 196), feather=10)
    cj_bot = tint_stucco_keep_windows(
        warp_quad(im_bn_sv, [(440, 216), (836, 216), (836, 376), (440, 378)], (512, 188)),
        (228, 224, 212),
        blend_strength=0.72,
    )
    cj_full = Image.new("RGB", (512, 384))
    cj_full.paste(cj_top, (0, 0))
    cj_full.paste(cj_bot, (0, 196))
    facs["houseCreamJerkinhead"] = normalize_daylight(cj_full, target_luma=156, contrast=1.10, color=1.02)

    clean_2f_geo = warp_quad(im_bn_sv, [(444, 16), (836, 10), (836, 378), (444, 378)], (512, 384))
    facs["houseTerracottaGable"] = normalize_daylight(
        tint_stucco_keep_windows(clean_2f_geo, (206, 108, 74), blend_strength=0.80),
        target_luma=134, contrast=1.12, color=1.12,
    )

    im_im = load_src(f"{BAZ}/step_20.png")
    acb = warp_quad(im_im, [(732, 286), (890, 276), (890, 372), (732, 372)], (512, 512))
    facs["avalianiConcreteBlock"] = make_horizontal_seamless(normalize_daylight(acb, target_luma=144, contrast=1.14, color=0.96), (512, 512))

    # -------------------------------------------------------------------------
    # 4.23 Imereti Square: REAL JUNE 2026 Nikala Hotel (sv_48) & Credo Bank (sv_49)!
    # -------------------------------------------------------------------------
    im_nik_26 = load_src(f"{SVC}/sv_48_imereti_sq_north_credo_nikala.png")
    nik_h = warp_quad(im_nik_26, [(310, 210), (776, 218), (776, 424), (310, 428)], (1024, 512))
    # Clean parked cars overlapping bottom ground strip (y=412..512) using clean teal Pharmadepot & lower sage piers!
    pharma_bot = nik_h.crop((240, 344, 540, 412)).resize((560, 100), Image.BICUBIC)
    nik_h = paste_feathered(nik_h, pharma_bot, (50, 412, 610, 512), feather=10)
    sage_bot = nik_h.crop((630, 310, 990, 408)).resize((390, 100), Image.BICUBIC)
    nik_h = paste_feathered(nik_h, sage_bot, (624, 412, 1014, 512), feather=10)
    facs["nikalaHotel"] = normalize_daylight(nik_h, target_luma=146, contrast=1.12, color=1.12)

    # Credo Bank (1F Modern White Glass Pavilion on East Tsereteli St, way/801354941, June 2026 step_182_shot_1!)
    im_cr_26 = load_src(f"{SVR}/scout1_upper/step_182_shot_1_recap_06_luka_magiguga.png")
    credo = warp_quad(im_cr_26, [(346, 314), (770, 308), (770, 514), (346, 512)], (1024, 384))
    # Clean parked cars overlapping bottom half (y=246..384) by extending crisp glass bays, blue ATM & piers downward!
    cr_left_glass = credo.crop((68, 130, 456, 244)).resize((392, 138), Image.BICUBIC)
    credo = paste_feathered(credo, cr_left_glass, (66, 246, 458, 384), feather=8)
    cr_mid_pier = credo.crop((458, 130, 560, 244)).resize((104, 138), Image.BICUBIC)
    credo = paste_feathered(credo, cr_mid_pier, (458, 246, 562, 384), feather=6)
    cr_right_glass = credo.crop((568, 130, 944, 244)).resize((378, 138), Image.BICUBIC)
    credo = paste_feathered(credo, cr_right_glass, (566, 246, 944, 384), feather=8)
    facs["credoBankImereti"] = normalize_daylight(credo, target_luma=158, contrast=1.12, color=1.08)

    # -------------------------------------------------------------------------
    # 4.24 West Avaliani & Bazaar West Buildings (UPGRADED TO JUNE 2026 sv_52!)
    # -------------------------------------------------------------------------
    im_bw = load_src(f"{WES}/step_6.png")
    im_bw_26 = load_src(f"{SVC}/sv_52_bazaar_west_gallery_court_june2026.png")
    bhw = warp_quad(im_bw_26, [(556, 288), (866, 286), (866, 420), (556, 420)], (1024, 512))
    # Clean blue Mercedes Sprinter van roof overlapping bottom-right of bhw (x=670..1024, y=354..512)!
    bhw_shop = bhw.crop((300, 344, 654, 506)).resize((364, 162), Image.BICUBIC)
    bhw = paste_feathered(bhw, bhw_shop, (660, 350, 1024, 512), feather=10)
    facs["bazaarHallWest"] = normalize_daylight(bhw, target_luma=148, contrast=1.14, color=1.12)

    bdp_left = warp_quad(im_bw, [(758, 228), (886, 212), (892, 480), (762, 466)], (280, 384))
    bdp_right = warp_quad(im_bw, [(914, 154), (1152, 134), (1152, 444), (914, 456)], (232, 384))
    bdp = Image.new("RGB", (512, 384))
    bdp.paste(bdp_left, (0, 0))
    bdp.paste(bdp_right, (280, 0))
    facs["bazaarDentalPepsi"] = normalize_daylight(bdp, target_luma=152, contrast=1.12, color=1.08)

    # Market West 2-Story Industrial Annex — ZERO compass icon at bottom right (crop x<=1196, y<=576)!
    im_wa = load_src(f"{WES}/step_8.png")
    wa_top = warp_quad(im_wa, [(896, 276), (1238, 272), (1238, 328), (896, 330)], (1024, 256))
    wa_bot = warp_quad(im_wa, [(654, 366), (1196, 366), (1196, 580), (654, 580)], (1024, 256))
    wa_full = Image.new("RGB", (1024, 512))
    wa_full.paste(wa_top, (0, 0))
    wa_full.paste(wa_bot, (0, 256))
    facs["marketWestAnnex2f"] = normalize_daylight(wa_full, target_luma=138, contrast=1.16, color=1.02)

    im_ba = load_src(f"{WES}/step_12.png")
    ba = warp_quad(im_ba, [(702, 364), (1276, 358), (1276, 588), (702, 560)], (512, 256))
    facs["busstationAnnex"] = make_horizontal_seamless(normalize_daylight(ba, target_luma=136, contrast=1.16, color=0.98), (512, 256))

    im_wsh = load_src(f"{WES}/step_16.png")
    wsh = warp_quad(im_wsh, [(4, 304), (1070, 306), (1076, 496), (4, 490)], (1024, 256))
    facs["avalianiWestStoneHall"] = normalize_daylight(wsh, target_luma=136, contrast=1.15, color=1.04)

    # West Peach Gabled House — ZERO sky triangles! Sample exact warm sandy-peach stucco (214, 180, 142) from 05abb980/step_18.png!
    facs["westPeachHouse"] = normalize_daylight(
        tint_stucco_keep_windows(clean_2f_geo, (216, 180, 140), blend_strength=0.78),
        target_luma=150, contrast=1.10, color=1.08,
    )

    # West South Red-Terracotta House — ZERO bushes! Sample exact terracotta stucco (184, 102, 82)!
    facs["houseRedTerracotta"] = normalize_daylight(
        tint_stucco_keep_windows(clean_2f_geo, (186, 102, 82), blend_strength=0.80),
        target_luma=134, contrast=1.12, color=1.12,
    )

    # -------------------------------------------------------------------------
    # 4.25 CLEANED & VARIED IMERETIAN CONTEXT FACADES (7 original + 8 new = 15!)
    # ZERO blue address plaques, ZERO steel-barred windows, ZERO AC units!
    # -------------------------------------------------------------------------
    gh_raw = warp_quad(im_bn_sv, [(446, 22), (830, 12), (830, 376), (446, 378)], (512, 512))
    # Strip the blue Georgian street-address plaque (x=154..220, y=422..468) and white sticker (x=360..408, y=472..512)!
    gh_plaque_fix = gh_raw.crop((152, 344, 224, 392))
    gh_raw = paste_feathered(gh_raw, gh_plaque_fix, (152, 420, 224, 468), feather=8)
    gh_sticker_fix = gh_raw.crop((356, 344, 412, 384))
    gh_raw = paste_feathered(gh_raw, gh_sticker_fix, (356, 472, 412, 512), feather=8)
    # Build clean symmetric 2-bay pier-to-pier tile (zero right-edge ghosting!)
    gh_clean_bays = gh_raw.crop((16, 0, 382, 512))
    gh_2bay = Image.new("RGB", (512, 512))
    gh_2bay.paste(gh_clean_bays.resize((256, 512), Image.BICUBIC), (0, 0))
    gh_2bay.paste(ImageOps.mirror(gh_clean_bays.resize((256, 512), Image.BICUBIC)), (256, 0))
    facs["gen_georgianHouse"] = make_midpier_seamless(
        normalize_daylight(gh_2bay, target_luma=152, contrast=1.10, color=1.02), (512, 512), overlap_frac=0.06
    )

    # Clean neutral warm-sandstone Tskaltubo civic/apartment facade (distinct from Sanatorium Miner!)
    sg_upper = facs["gen_georgianHouse"].crop((0, 0, 512, 256))
    sg_tile = Image.new("RGB", (512, 512))
    sg_tile.paste(sg_upper, (0, 0))
    sg_tile.paste(ImageOps.mirror(sg_upper), (0, 256))
    sg_tinted = tint_stucco_keep_windows(sg_tile, (206, 192, 170), blend_strength=0.42)
    facs["gen_stalinistGrand"] = make_midpier_seamless(
        normalize_daylight(sg_tinted, target_luma=148, contrast=1.08, color=1.02), (512, 512), overlap_frac=0.06
    )
    facs["gen_sanatoriumRuinedOchre"] = facs["hotelTbilisi"]
    srb = tint_stucco_keep_windows(facs["parkHotel"], (182, 200, 204), blend_strength=0.78)
    facs["gen_sanatoriumRuinedBlue"] = make_horizontal_seamless(
        normalize_daylight(srb, target_luma=144, contrast=1.12, color=1.0), (512, 512)
    )
    facs["gen_sovietModernist"] = facs["oldUnivermag"]
    facs["gen_hotelModern"] = facs["hotelPrometheus"]

    # CLEAN gen_georgianStone: strip barred windows, AC unit & rust streaks!
    # Built from real Tskaltubo weathered cut-stone ashlar (Public School upper stone + clean dark-wood Georgian windows!)
    im_ch45 = load_src(f"{SVR}/scout3_park_rustaveli/step_45_shot_2.png")
    im_h81_2 = load_src(f"{SVR}/scout3_park_rustaveli/step_81_shot_2.png")
    im_h81_1 = load_src(f"{SVR}/scout3_park_rustaveli/step_81_shot_1.png")
    stone_clean_base = tint_stucco_keep_windows(gh_2bay, (186, 180, 168), blend_strength=0.68)
    # Inject real cut-stone course grain from Public School clean upper limestone band (ZERO bars/AC!)
    ashlar_band = warp_quad(im_sch, [(340, 174), (840, 152), (840, 224), (340, 238)], (512, 128))
    ashlar_wall = Image.new("RGB", (512, 512))
    for ry in range(0, 512, 128):
        ashlar_wall.paste(ashlar_band if (ry // 128) % 2 == 0 else ImageOps.mirror(ashlar_band), (0, ry))
    gs_clean = inject_micro_grain(stone_clean_base, ashlar_wall, strength=0.62)
    facs["gen_georgianStone"] = make_midpier_seamless(
        normalize_daylight(gs_clean, target_luma=146, contrast=1.12, color=0.96), (512, 512), overlap_frac=0.06
    )

    # --- 8 NEW VARIED AUTHENTIC IMERETIAN CONTEXT FACADES (gen_*) ---
    # 1. gen_georgianHouseCream: real Tskaltubo warm pebbled-cream stucco 2F house (dead-level rectified!)
    hc_wall = warp_quad(im_h81_2, [(564, 52), (812, 12), (812, 274), (564, 292)], (256, 256))
    hc_tile = Image.new("RGB", (512, 512))
    hc_tile.paste(hc_wall, (0, 0))
    hc_tile.paste(ImageOps.mirror(hc_wall), (256, 0))
    hc_tile.paste(ImageOps.mirror(hc_wall), (0, 256))
    hc_tile.paste(hc_wall, (256, 256))
    hcd = ImageDraw.Draw(hc_tile)
    hcd.rectangle([0, 248, 512, 258], fill=(214, 206, 188))
    hcd.rectangle([0, 258, 512, 261], fill=(154, 146, 130))
    facs["gen_georgianHouseCream"] = make_midpier_seamless(
        normalize_daylight(hc_tile, target_luma=162, contrast=1.08, color=1.02), (512, 512), overlap_frac=0.06
    )

    # 2. gen_georgianHouseOchre: warm Colchis golden-ochre stucco 2F residence w/ crisp white-trimmed windows
    ho_base = tint_stucco_keep_windows(gh_2bay, (218, 178, 114), blend_strength=0.80)
    ho_plinth = facs["brutalistPlinth"].resize((512, 52), Image.BICUBIC)
    ho_base = paste_feathered(ho_base, match_luma(ho_plinth, ho_base, 0.45), (0, 460, 512, 512), feather=6)
    facs["gen_georgianHouseOchre"] = make_midpier_seamless(
        normalize_daylight(ho_base, target_luma=148, contrast=1.12, color=1.08), (512, 512), overlap_frac=0.06
    )

    # 3. gen_georgianHousePeach: warm Imeretian apricot-peach plaster 2F house
    hp_base = tint_stucco_keep_windows(gh_2bay, (220, 172, 138), blend_strength=0.82)
    hpd = ImageDraw.Draw(hp_base)
    hpd.rectangle([0, 248, 512, 258], fill=(236, 224, 208))
    hpd.rectangle([0, 258, 512, 261], fill=(168, 136, 112))
    facs["gen_georgianHousePeach"] = make_midpier_seamless(
        normalize_daylight(hp_base, target_luma=152, contrast=1.10, color=1.06), (512, 512), overlap_frac=0.06
    )

    # 4. gen_georgianHouseMint: authentic Tskaltubo pastel mint-sage plaster 2F residence
    hm_ctx = tint_stucco_keep_windows(gh_2bay, (180, 208, 192), blend_strength=0.82)
    hmd = ImageDraw.Draw(hm_ctx)
    hmd.rectangle([0, 248, 512, 258], fill=(228, 234, 226))
    hmd.rectangle([0, 258, 512, 261], fill=(138, 160, 146))
    facs["gen_georgianHouseMint"] = make_midpier_seamless(
        normalize_daylight(hm_ctx, target_luma=152, contrast=1.10, color=1.04), (512, 512), overlap_frac=0.06
    )

    # 5. gen_georgianHouseBalcony: Imeretian 2F house w/ real carved Tskaltubo stone-baluster upper veranda!
    hb_balust = warp_quad(im_h81_1, [(686, 252), (1054, 272), (1054, 344), (686, 336)], (512, 92))
    hb_body = tint_stucco_keep_windows(gh_2bay, (222, 212, 192), blend_strength=0.55)
    hb_body = paste_feathered(hb_body, match_luma(hb_balust, hb_body, 0.55), (0, 184, 512, 276), feather=6)
    facs["gen_georgianHouseBalcony"] = make_midpier_seamless(
        normalize_daylight(hb_body, target_luma=150, contrast=1.12, color=1.04), (512, 512), overlap_frac=0.06
    )

    # 6. gen_georgianBrickStucco: weathered Imeretian red-terracotta brick & pale cream trim 2F elevation
    gbs_raw = warp_quad(im_bn_s, [(416, 128), (668, 104), (668, 418), (416, 416)], (256, 512))
    gbs_2bay = Image.new("RGB", (512, 512))
    gbs_2bay.paste(gbs_raw, (0, 0))
    gbs_2bay.paste(ImageOps.mirror(gbs_raw), (256, 0))
    facs["gen_georgianBrickStucco"] = make_midpier_seamless(
        normalize_daylight(gbs_2bay, target_luma=142, contrast=1.12, color=1.08), (512, 512), overlap_frac=0.06
    )

    # 7. gen_georgianStoneClean: pale honey-grey Tskaltubo dressed limestone/tuff residence (ZERO bars, ZERO AC, pure ashlar!)
    gsc_base = tint_stucco_keep_windows(gh_2bay, (206, 198, 180), blend_strength=0.62)
    gsc_clean = inject_micro_grain(gsc_base, ashlar_wall, strength=0.42)
    facs["gen_georgianStoneClean"] = make_midpier_seamless(
        normalize_daylight(gsc_clean, target_luma=158, contrast=1.09, color=0.96), (512, 512), overlap_frac=0.06
    )

    # 8. gen_bazaarShopStall: real Tskaltubo Bazaar 1F shopfront stall (both bays crisp, ZERO cars/people!)
    im_bz72 = load_src(f"{SVR}/scout3_park_rustaveli/step_72.png")
    bz_left = warp_quad(im_bz72, [(764, 344), (918, 332), (918, 462), (764, 444)], (256, 384))
    bz_l_fix = bz_left.crop((96, 210, 174, 384)).resize((68, 174), Image.BICUBIC)
    bz_left = paste_feathered(bz_left, bz_l_fix, (188, 210, 256, 384), feather=8)
    bz_right = warp_quad(im_bz72, [(924, 332), (1088, 356), (1088, 456), (924, 462)], (256, 384))
    bz_comb = Image.new("RGB", (512, 384))
    bz_comb.paste(bz_left, (0, 0))
    bz_comb.paste(match_luma(bz_right, bz_left, 0.55), (256, 0))
    facs["gen_bazaarShopStall"] = make_midpier_seamless(
        normalize_daylight(bz_comb, target_luma=150, contrast=1.12, color=1.08), (512, 384), overlap_frac=0.06
    )

    # -------------------------------------------------------------------------
    # 4.26 ALL 28 NEW HERO, LANDMARK, STADIUM & COLD LAKE PHOTOGRAPHIC FACADES
    # Extracted from June 2026 Street View & photosphere archives under sv_refs/
    # -------------------------------------------------------------------------

    # --- A. Akaki Tsereteli & Mertskhali Corridor (10 new hero facades) ---
    im_mk_daily = load_src(f"{SVR}/scout1_upper/step_180_shot_1_recap_03_mertskhali_daily_signage.png")
    im_mk_north = load_src(f"{SVR}/scout1_upper/step_180_shot_2_recap_04_mertskhali_north_lafarge.png")
    im_ts1_125 = load_src(f"{SVR}/scout1_lower/step_125_shot_2_sv_42_3281_W.png")
    im_cq_165 = load_src(f"{SVR}/scout1_lower/step_165_shot_1_sv_42_3285_W_our_city.png")
    im_rk_184 = load_src(f"{SVR}/scout1_upper/step_184.png")
    im_cg_184 = load_src(f"{SVR}/scout1_upper/step_184_shot_1_recap_09_cream_shopping_gallery.png")
    im_ah_161 = load_src(f"{SVR}/scout1_lower/step_161_shot_1_sv_42_3271_E_apart_hotel.png")
    im_lk_49 = load_src(f"{SVC}/sv_49_imereti_sq_credo_bank_frontal.png")

    # 1. hero.mertskhaliGlassTower (emerald-green curtain-wall glass w/ clean charcoal spandrels, ZERO Google watermark!)
    mgt_band = warp_quad(im_mk_north, [(420, 146), (824, 114), (824, 344), (420, 354)], (512, 256))
    # Clean Google watermark on bottom charcoal spandrel (x=150..360, y=195..256) using clean left charcoal spandrel!
    mgt_sp_clean = mgt_band.crop((14, 198, 152, 256)).resize((226, 62), Image.BICUBIC)
    mgt_band = paste_feathered(mgt_band, mgt_sp_clean, (148, 194, 374, 256), feather=8)
    mgt_full = Image.new("RGB", (512, 512))
    mgt_full.paste(mgt_band, (0, 0))
    mgt_full.paste(ImageOps.mirror(mgt_band), (0, 256))
    facs["mertskhaliGlassTower"] = make_midpier_seamless(
        normalize_daylight(mgt_full, target_luma=112, contrast=1.16, color=1.18), (512, 512), overlap_frac=0.06
    )

    # 2. hero.mertskhaliDailyGround (cream stone piers + crisp green "დეილი / DAILY" supermarket storefront!)
    mdg = warp_quad(im_mk_daily, [(844, 412), (1326, 368), (1326, 560), (844, 578)], (1024, 384))
    # Clean blue payment terminal box (x=428..560, y=214..384) & car roofs (y=246..384) cleanly from glass above!
    mdg_glass_bay = mdg.crop((570, 148, 720, 242)).resize((146, 174), Image.BICUBIC)
    mdg = paste_feathered(mdg, mdg_glass_bay, (424, 210, 570, 384), feather=8)
    mdg_ext = mdg.crop((0, 152, 1024, 244)).resize((1024, 142), Image.BICUBIC)
    mdg = paste_feathered(mdg, mdg_ext, (0, 242, 1024, 384), feather=10)
    facs["mertskhaliDailyGround"] = normalize_daylight(mdg, target_luma=132, contrast=1.14, color=1.14)

    # 3. hero.mertskhaliNorthStone (cream rusticated stone + green glass slits over sculpted dark rock "ხვამლი"!)
    mns_top = warp_quad(im_mk_north, [(844, 42), (1332, 22), (1332, 322), (844, 344)], (1024, 300))
    mns_bot = warp_quad(im_mk_north, [(844, 344), (1332, 322), (1332, 488), (844, 496)], (1024, 212))
    rock_patch = mns_bot.crop((460, 88, 690, 198)).resize((196, 84), Image.BICUBIC)
    mns_bot = paste_feathered(mns_bot, rock_patch, (0, 128, 196, 212), feather=10)
    mns_full = Image.new("RGB", (1024, 512))
    mns_full.paste(mns_top, (0, 0))
    mns_full.paste(mns_bot, (0, 300))
    facs["mertskhaliNorthStone"] = make_midpier_seamless(
        normalize_daylight(mns_full, target_luma=142, contrast=1.12, color=1.04), (1024, 512), overlap_frac=0.05
    )

    # 4. hero.tsereteli1WhiteHall (left white arched pavilion "ფქვილი-საო" + right 4-bay white glass hall over basalt plinth)
    t1_left = warp_quad(im_ts1_125, [(264, 322), (570, 336), (570, 520), (264, 514)], (340, 384))
    t1_right = warp_quad(im_ts1_125, [(570, 314), (1288, 314), (1288, 536), (570, 536)], (684, 384))
    basalt_clean = t1_right.crop((16, 316, 304, 382)).resize((292, 66), Image.BICUBIC)
    t1_right = paste_feathered(t1_right, basalt_clean, (392, 318, 684, 384), feather=8)
    t1_full = Image.new("RGB", (1024, 384))
    t1_full.paste(t1_left, (0, 0))
    t1_full.paste(t1_right, (340, 0))
    facs["tsereteli1WhiteHall"] = normalize_daylight(t1_full, target_luma=152, contrast=1.10, color=1.02)

    # 5. hero.chveniQalaqi (2F cantilevered emerald glass w/ crisp gold "ჩვენი ქალაქი" + 1F warm red brick w/ timber tavern windows & honey-oak door!)
    # Upper 2F cantilevered green glass curtain wall (100% inside source frame, crisp gold lettering!)
    cq_top = warp_quad(im_cq_165, [(180, 290), (1350, 18), (1364, 348), (184, 420)], (1024, 268))
    # Clean top-right Share button corner (x=966..1024, y=0..48) using adjacent pure glass strip!
    cq_tr_clean = cq_top.crop((896, 0, 960, 52))
    cq_top = paste_feathered(cq_top, cq_tr_clean, (960, 0, 1024, 52), feather=6)
    # Clean ALL bottom palm tips strictly BELOW the gold "ჩვენი ქალაქი" lettering (y=182..268)!
    cq_glass_pure = cq_top.crop((72, 178, 272, 268))
    for gx0, gx1 in [(416, 560), (554, 720), (714, 876), (870, 1016)]:
        ref_band = cq_top.crop((gx0, 128, gx1, 184))
        src_p = cq_glass_pure if (((gx0 // 150) % 2) == 0) else ImageOps.mirror(cq_glass_pure)
        patch = match_luma(src_p.resize((gx1 - gx0, 88), Image.BICUBIC), ref_band, 0.58)
        cq_top = paste_feathered(cq_top, patch, (gx0, 180, gx1, 268), feather=10)

    # Lower 1F pure Georgian terracotta-red running-bond brick wall (strictly inside palm-free zone x=800..866!)
    cq_brick_raw = warp_quad(im_cq_165, [(800, 456), (866, 446), (866, 558), (800, 562)], (128, 208))
    cq_brick_tile = make_midpier_seamless(
        flatten_illumination(cq_brick_raw, (166, 94, 66), blur_radius=20, detail_gain=1.24, max_dev=30.0, chroma_keep=0.65),
        (128, 208),
        overlap_frac=0.16,
    )
    cq_gf = Image.new("RGB", (1024, 244), (156, 92, 66))
    for bx in range(0, 1024, 128):
        piece = cq_brick_tile if ((bx // 128) % 2 == 0) else ImageOps.mirror(cq_brick_tile)
        cq_gf.paste(piece, (bx, 4))
    # Authentic river-cobble stone base plinth along bottom 36px (pure stone, ZERO palm trunks!)
    cq_plinth_raw = warp_quad(im_cq_165, [(776, 568), (924, 574), (924, 610), (776, 602)], (256, 36))
    cq_plinth_tile = make_midpier_seamless(cq_plinth_raw, (256, 36), overlap_frac=0.12)
    for px0 in range(0, 1024, 256):
        cq_gf.paste(cq_plinth_tile if ((px0 // 256) % 2 == 0) else ImageOps.mirror(cq_plinth_tile), (px0, 208))
    # Dark underside soffit & cast shadow from cantilevered 2F green-glass overhang (y=0..22 of ground floor)
    gfp = cq_gf.load()
    for ly in range(24):
        sh = 0.42 + 0.58 * (ly / 24.0)
        for lx in range(1024):
            r, g, b = gfp[lx, ly]
            gfp[lx, ly] = (int(r * sh), int(g * sh), int(b * sh))
    gfd = ImageDraw.Draw(cq_gf)
    gfd.rectangle([0, 0, 1024, 6], fill=(78, 72, 66))
    gfd.rectangle([0, 205, 1024, 209], fill=(96, 86, 76))

    # Sample clean real honey-oak wood grain directly from lower unobstructed panel of the real doorway!
    oak_raw = warp_quad(im_cq_165, [(1132, 548), (1188, 544), (1188, 594), (1132, 596)], (128, 128))
    oak_grain = flatten_illumination(oak_raw, (158, 102, 54), blur_radius=14, detail_gain=1.25, max_dev=22.0, chroma_keep=0.45)

    # 3 crisp warm honey-oak framed Georgian tavern shop windows (matching step_165_shot_1!)
    for wx0 in (68, 294, 520):
        wx1, wy0, wy1 = wx0 + 160, 38, 174
        # Recessed brick reveal shadow + dark stone sill
        gfd.rectangle([wx0 - 4, wy0 - 4, wx1 + 4, wy1 + 4], fill=(64, 38, 26))
        gfd.rectangle([wx0 - 8, wy1 + 2, wx1 + 8, wy1 + 12], fill=(166, 152, 134), outline=(82, 72, 62), width=1)
        # Outer warm timber window frame
        gfd.rectangle([wx0, wy0, wx1, wy1], fill=(122, 72, 36), outline=(58, 34, 18), width=2)
        # Glazed dark tavern window pane with warm golden interior cafe glow & subtle glass sheen
        gx0, gy0, gx1, gy1 = wx0 + 10, wy0 + 10, wx1 - 10, wy1 - 10
        for py in range(gy0, gy1):
            ty = (py - gy0) / max(1, gy1 - gy0)
            for px in range(gx0, gx1):
                tx = (px - gx0) / max(1, gx1 - gx0)
                # Warm amber interior lamp glow toward center-lower + cool sky reflection upper-left
                glow = max(0.0, 1.0 - ((tx - 0.5) ** 2 * 2.2 + (ty - 0.62) ** 2 * 2.4))
                refl = max(0.0, 0.24 - 0.35 * abs((tx * 0.7 + ty * 0.5) - 0.42))
                cr = 26 + glow * 88 + refl * 48
                cg = 28 + glow * 58 + refl * 64
                cb = 26 + glow * 22 + refl * 58
                gfp[px, py] = _clamp_rgb(cr, cg, cb)
        # Crisp Georgian wooden window muntin bars (upper transom + vertical center mullion)
        gfd.rectangle([(gx0 + gx1) // 2 - 4, gy0, (gx0 + gx1) // 2 + 4, gy1], fill=(116, 68, 34), outline=(54, 30, 16), width=1)
        gfd.rectangle([gx0, gy0 + 30, gx1, gy0 + 38], fill=(116, 68, 34), outline=(54, 30, 16), width=1)
        # Subtle warm brick header accent above window
        gfd.rectangle([wx0 - 4, wy0 - 10, wx1 + 4, wy0 - 4], fill=(138, 72, 48))

    # Grand carved honey-oak Georgian paneled tavern entrance doorway + 4-pane glazed transom (x=766..950, y=14..240)!
    dx0, dy0, dx1, dy1 = 766, 14, 950, 238
    gfd.rectangle([dx0 - 6, dy0 - 4, dx1 + 6, dy1 + 4], fill=(56, 34, 20))
    # Paste real honey-oak grain across full doorway frame & panels
    cq_gf.paste(oak_grain.resize((dx1 - dx0, dy1 - dy0), Image.BICUBIC), (dx0, dy0))
    gfd.rectangle([dx0, dy0, dx1, dy1], outline=(72, 42, 22), width=5)
    # Upper 4-pane glazed wood-mullioned transom window above the door (y=22..64)
    for ti in range(4):
        tx0 = dx0 + 12 + ti * 41
        tx1 = tx0 + 35
        gfd.rectangle([tx0, dy0 + 8, tx1, dy0 + 48], fill=(42, 46, 40), outline=(74, 44, 22), width=2)
        gfd.rectangle([tx0 + 4, dy0 + 14, tx1 - 4, dy0 + 42], fill=(78, 64, 40))
    # Horizontal timber transom beam
    gfd.rectangle([dx0 + 4, dy0 + 52, dx1 - 4, dy0 + 62], fill=(104, 62, 30), outline=(58, 34, 18), width=2)
    # Recessed double-height beveled oak tavern door leaf w/ decorative top arched glaze & bottom raised panels
    gfd.rectangle([dx0 + 14, dy0 + 68, dx1 - 14, dy1 - 6], outline=(82, 48, 24), width=4)
    # Upper arched glass insert in tavern door
    gfd.rounded_rectangle([dx0 + 32, dy0 + 80, dx1 - 32, dy0 + 146], radius=18, fill=(58, 46, 30), outline=(88, 52, 26), width=4)
    gfd.line([((dx0 + dx1) // 2, dy0 + 82), ((dx0 + dx1) // 2, dy0 + 144)], fill=(96, 58, 28), width=4)
    gfd.line([(dx0 + 34, dy0 + 114), (dx1 - 34, dy0 + 114)], fill=(96, 58, 28), width=4)
    # Two lower carved raised honey-oak panels
    gfd.rectangle([dx0 + 30, dy0 + 160, (dx0 + dx1) // 2 - 6, dy1 - 18], outline=(86, 50, 24), width=3)
    gfd.rectangle([(dx0 + dx1) // 2 + 6, dy0 + 160, dx1 - 30, dy1 - 18], outline=(86, 50, 24), width=3)
    # Brass Georgian door handle & stone entry threshold
    gfd.rectangle([dx0 + 22, dy0 + 142, dx0 + 30, dy0 + 168], fill=(214, 174, 82), outline=(92, 68, 26), width=1)
    gfd.rectangle([dx0 - 12, dy1 - 2, dx1 + 12, 244], fill=(184, 178, 166), outline=(102, 96, 86), width=2)

    # Subtle wrought-iron exterior tavern sconces between bays
    for sx in (260, 486, 730):
        gfd.rectangle([sx - 5, 58, sx + 5, 78], fill=(36, 36, 38))
        gfd.ellipse([sx - 6, 62, sx + 6, 76], fill=(238, 198, 112), outline=(44, 42, 40), width=2)

    cq = Image.new("RGB", (1024, 512))
    cq.paste(cq_top, (0, 0))
    cq.paste(cq_gf, (0, 268))
    facs["chveniQalaqi"] = normalize_daylight(cq, target_luma=138, contrast=1.12, color=1.10)

    # 6. hero.roko2Hardware (3F "შპს როკო 2" hardware store — ZERO dark awning/UI corners!)
    rk_left = warp_quad(im_rk_184, [(96, 178), (542, 46), (538, 594), (168, 548)], (704, 512))
    # Sample strictly pure silver 2F curtain glass (y=102..224, below roof awning & Google card!)
    rk_glass_clean = rk_left.crop((518, 102, 696, 224))
    for gx0 in (0, 176, 352, 528):
        patch = rk_glass_clean if ((gx0 // 176) % 2 == 0) else ImageOps.mirror(rk_glass_clean)
        rk_left = paste_feathered(rk_left, patch.resize((178, 218), Image.BICUBIC), (gx0, 0, min(704, gx0 + 178), 218), feather=6)
    rk_right = warp_quad(im_rk_184, [(542, 46), (722, 220), (718, 526), (538, 594)], (320, 512))
    rk_full = Image.new("RGB", (1024, 512))
    rk_full.paste(rk_left, (0, 0))
    rk_full.paste(rk_right, (704, 0))
    rkd = ImageDraw.Draw(rk_full)
    rkd.rectangle([710, 250, 1014, 320], fill=(28, 32, 36), outline=(186, 192, 196), width=2)
    f_rk1 = load_georgian_font(20, bold=True)
    f_rk2 = load_georgian_font(28, bold=True)
    rkd.text((862, 268), "სამშენებლო მასალები", fill=(232, 226, 212), font=f_rk1, anchor="mm")
    rkd.text((862, 298), "შპს როკო 2", fill=(248, 202, 74), font=f_rk2, anchor="mm")
    facs["roko2Hardware"] = normalize_daylight(rk_full, target_luma=148, contrast=1.12, color=1.06)

    # 7. hero.creamShoppingGallery (Neoclassical Cream Stone Shopping Gallery "CHARM" / "TOY STORE", ZERO trees/reversed text!)
    cg_l = warp_quad(im_rk_184, [(788, 326), (998, 328), (998, 504), (788, 504)], (340, 384))
    cg_pil = cg_l.crop((20, 216, 76, 380))
    cg_l = paste_feathered(cg_l, cg_pil, (242, 220, 298, 384), feather=8)
    # Clean tiny green tree corner top-right of cg_l (x=250..340, y=0..80) using clean left dentil cornice!
    cg_corn = cg_l.crop((14, 0, 108, 86))
    cg_l = paste_feathered(cg_l, cg_corn, (246, 0, 340, 86), feather=8)
    cg_c = warp_quad(im_cg_184, [(590, 336), (878, 336), (878, 514), (590, 514)], (424, 384))
    # Clean tree tips at top-left (x=0..90) and top-right (x=330..424) of cg_c using clean center cornice (x=140..280)
    cg_ccorn = cg_c.crop((140, 0, 280, 92))
    cg_c = paste_feathered(cg_c, cg_ccorn.resize((96, 92), Image.BICUBIC), (0, 0, 96, 92), feather=8)
    cg_c = paste_feathered(cg_c, cg_ccorn.resize((96, 92), Image.BICUBIC), (328, 0, 424, 92), feather=8)
    cg_r = ImageOps.mirror(cg_l).resize((260, 384), Image.BICUBIC)
    # Cover reversed "CHARM" text on right bay cleanly with cream neoclassical frieze!
    cg_frieze = cg_l.crop((16, 100, 96, 146)).resize((112, 42), Image.BICUBIC)
    cg_r = paste_feathered(cg_r, cg_frieze, (74, 108, 186, 150), feather=6)
    cg_full = Image.new("RGB", (1024, 384))
    cg_full.paste(cg_l, (0, 0))
    cg_full.paste(match_luma(cg_c, cg_l, 0.55), (340, 0))
    cg_full.paste(cg_r, (764, 0))
    facs["creamShoppingGallery"] = normalize_daylight(cg_full, target_luma=154, contrast=1.10, color=1.02)

    # 8. hero.apartHotelTskaltubo (4F concrete structural shell + dark-green perimeter banner fence!)
    ah_mid = warp_quad(im_ah_161, [(24, 214), (558, 222), (554, 480), (16, 476)], (1024, 276))
    ah_top = ah_mid.crop((0, 0, 1024, 134))
    ah_fence = warp_quad(im_ah_161, [(14, 476), (554, 480), (554, 606), (14, 608)], (1024, 102))
    ah_full = Image.new("RGB", (1024, 512))
    ah_full.paste(ah_top, (0, 0))
    ah_full.paste(ah_mid, (0, 134))
    ah_full.paste(ah_fence, (0, 410))
    facs["apartHotelTskaltubo"] = make_midpier_seamless(
        normalize_daylight(ah_full, target_luma=132, contrast=1.14, color=1.04), (1024, 512), overlap_frac=0.05
    )

    # 9. hero.lukaMagiguga (2F full-width glass commercial center "სუპერ მარკეტი ლუკა" & "MAGIGUGA", sv_49!)
    lk = warp_quad(im_lk_49, [(494, 294), (944, 286), (944, 422), (494, 420)], (1024, 384))
    lk_bot = lk.crop((40, 256, 980, 322)).resize((940, 64), Image.BICUBIC)
    lk = paste_feathered(lk, lk_bot, (40, 320, 980, 384), feather=8)
    facs["lukaMagiguga"] = normalize_daylight(lk, target_luma=144, contrast=1.14, color=1.10)

    # 10. hero.brickNeoclassicalSide (clean red-brick & cream limestone neoclassical side/rear elevation!)
    bns_w = warp_quad(im_bn_s, [(416, 128), (668, 104), (668, 418), (416, 416)], (256, 512))
    bns_c = warp_quad(im_bn_s, [(714, 96), (1066, 58), (1066, 418), (714, 420)], (256, 512))
    bns_full = Image.new("RGB", (512, 512))
    bns_full.paste(bns_w, (0, 0))
    bns_full.paste(match_luma(bns_c, bns_w, 0.50), (256, 0))
    facs["brickNeoclassicalSide"] = make_midpier_seamless(
        normalize_daylight(bns_full, target_luma=146, contrast=1.12, color=1.06), (512, 512), overlap_frac=0.06
    )

    # --- B. Named P0 Perimeter Landmarks (13 new hero facades) ---
    im_sp_vault = load_src(f"{SVR}/scout3_park_rustaveli/step_31_shot_1.png")
    im_argo = load_src(f"{SVR}/scout3_park_rustaveli/step_36_shot_2.png")
    im_plaza = load_src(f"{SVR}/scout3_park_rustaveli/step_81.png")
    im_cult = load_src(f"{SVR}/scout3_park_rustaveli/step_24.png")
    im_barat = load_src(f"{SVR}/scout3_park_rustaveli/step_50.png")
    im_retro = load_src(f"{SVR}/scout3_park_rustaveli/step_31.png")
    im_iveria = load_src(f"{SVR}/scout2_stadium_lake/step_60_shot_2_sv_iveria_facade.png")
    im_geolog = load_src(f"{SVR}/scout3_park_rustaveli/step_60_shot_1.png")
    im_geolog_det = load_src(f"{SVR}/scout3_park_rustaveli/step_55_shot_2.png")
    im_gelati1 = load_src(f"{SVR}/scout3_park_rustaveli/step_67_shot_1.png")
    im_sinatle = load_src(f"{SVR}/scout3_park_rustaveli/step_31_shot_2.png")

    # 11. hero.sportsCentreVault (pure silver-ribbed scalloped barrel-vault metal roof tiles, ZERO seam!)
    scv_raw = warp_quad(im_sp_vault, [(236, 204), (762, 202), (788, 282), (192, 284)], (512, 256))
    scv_flat = flatten_illumination(scv_raw, (186, 190, 194), blur_radius=20, detail_gain=1.32, max_dev=32.0, chroma_keep=0.18)
    scv_full = blend_bands_vertical([scv_flat, scv_flat, scv_flat], overlap=48, mean_rgb=(186, 190, 194)).crop((0, 0, 512, 512))
    scv_full = variance_preserving_wrap_y(
        blend_bands_vertical([scv_flat, scv_flat, scv_flat], overlap=48, mean_rgb=(186, 190, 194)).crop((0, 0, 512, 608)),
        512, (186, 190, 194),
    )
    scv_full = variance_preserving_wrap_x(
        blend_bands_horizontal([scv_full, scv_full.crop((0, 0, 192, 512))], overlap=96, mean_rgb=(186, 190, 194)),
        512, (186, 190, 194),
    )
    facs["sportsCentreVault"] = normalize_daylight(scv_full, target_luma=178, contrast=1.18, color=0.86)

    # 12. hero.sportsCentreGlass (emerald-green curtain-wall glass entrance atrium w/ crisp white aluminum mullions!)
    scg_pane = warp_quad(im_mk_north, [(430, 182), (814, 152), (814, 294), (430, 304)], (512, 512))
    scg_pane = normalize_daylight(scg_pane, target_luma=118, contrast=1.16, color=1.22)
    scgd = ImageDraw.Draw(scg_pane)
    for mx in (0, 128, 256, 384):
        scgd.rectangle([mx, 0, mx + 8, 512], fill=(220, 224, 226))
        scgd.rectangle([mx + 8, 0, mx + 10, 512], fill=(64, 72, 74))
    for my in (0, 168, 336):
        scgd.rectangle([0, my, 512, my + 8], fill=(214, 220, 222))
        scgd.rectangle([0, my + 8, 512, my + 11], fill=(56, 66, 68))
    facs["sportsCentreGlass"] = scg_pane

    # 13. hero.hotelArgo (4+1F hotel w/ wrought-iron balconies, curved blue glass corner, "HOTEL ARGO" & "MARKET"!)
    argo = warp_quad(im_argo, [(195, 148), (754, 286), (754, 418), (170, 480)], (1024, 512))
    argo_4f_fix = argo.crop((264, 0, 520, 124))
    argo = paste_feathered(argo, argo_4f_fix, (0, 0, 256, 124), feather=8)
    argo_gf_fix = argo.crop((80, 418, 400, 506)).resize((322, 88), Image.BICUBIC)
    argo = paste_feathered(argo, argo_gf_fix, (608, 424, 930, 512), feather=10)
    argod = ImageDraw.Draw(argo)
    f_argo = load_georgian_font(26, bold=True)
    argod.text((518, 16), "HOTEL ARGO", fill=(214, 56, 36), font=f_argo, anchor="mm")
    facs["hotelArgo"] = normalize_daylight(argo, target_luma=148, contrast=1.12, color=1.10)

    # 14. hero.tskaltuboPlaza (ivory-cream neoclassical hotel facade, wrought-iron Juliet balconies & ground arches!)
    plz = warp_quad(im_plaza, [(430, 88), (692, 232), (682, 434), (420, 464)], (1024, 512))
    plz_plinth = plz.crop((24, 464, 240, 492)).resize((1024, 30), Image.BICUBIC)
    plz = paste_feathered(plz, plz_plinth, (0, 482, 1024, 512), feather=6)
    facs["tskaltuboPlaza"] = make_midpier_seamless(
        normalize_daylight(plz, target_luma=162, contrast=1.10, color=1.02), (1024, 512), overlap_frac=0.06
    )

    # 15. hero.cultureCentre (Stalinist/Soviet modernist civic palace — ZERO trucks or shrubs at bottom!)
    cc_wing = warp_quad(im_cult, [(780, 334), (892, 334), (892, 410), (780, 410)], (512, 512))
    # Clean bottom 86px plinth cleanly with pale limestone masonry (no small shrubs or blue truck!)
    cc_plinth = cc_wing.crop((24, 340, 200, 420)).resize((512, 88), Image.BICUBIC)
    cc_wing = paste_feathered(cc_wing, cc_plinth, (0, 424, 512, 512), feather=10)
    cc_full = Image.new("RGB", (1024, 512))
    cc_full.paste(cc_wing, (0, 0))
    cc_full.paste(ImageOps.mirror(cc_wing), (512, 0))
    facs["cultureCentre"] = make_midpier_seamless(
        normalize_daylight(cc_full, target_luma=160, contrast=1.10, color=0.95), (1024, 512), overlap_frac=0.06
    )

    # 16. hero.churchLimestone (Transfiguration Church PURE warm cream dressed Georgian limestone ashlar, ZERO arch ghosting!)
    CHURCH_RGB = (218, 212, 194)
    chl_base = flatten_illumination(
        ashlar_wall, CHURCH_RGB, blur_radius=20, detail_gain=1.18, max_dev=18.0, chroma_keep=0.22
    )
    chl_raw_grain = flatten_illumination(
        warp_quad(im_ch45, [(638, 238), (694, 238), (694, 276), (638, 276)], (512, 512)),
        CHURCH_RGB, blur_radius=14, detail_gain=1.05, max_dev=14.0, chroma_keep=0.22,
    )
    chl_tile = make_seamless_tile(Image.blend(chl_base, chl_raw_grain, 0.42), (512, 512), mode="offset_blend")
    # Crisp Georgian dressed ashlar limestone mortar courses (8 horizontal courses x 4 staggered blocks)
    chp = chl_tile.load()
    rng_ch = random.Random(7988)
    block_tones = [rng_ch.uniform(-6.0, 6.0) for _ in range(32)]
    for ri in range(8):
        jy = ri * 64
        xoff = 64 if (ri % 2 == 1) else 0
        for ci in range(4):
            dt = block_tones[ri * 4 + ci]
            bx0 = (ci * 128 + xoff) % 512
            for dy in range(64):
                yy = (jy + dy) % 512
                for dx in range(128):
                    xx = (bx0 + dx) % 512
                    r, g, b = chp[xx, yy]
                    chp[xx, yy] = _clamp_rgb(r + dt, g + dt * 0.96, b + dt * 0.88)
    for ri in range(8):
        jy = ri * 64
        for x in range(512):
            for dy, d in [(-1, -11), (0, -22), (1, +6)]:
                yy = (jy + dy) % 512
                r, g, b = chp[x, yy]
                chp[x, yy] = _clamp_rgb(r + d, g + d, b + d)
        xoff = 64 if (ri % 2 == 1) else 0
        for ci in range(4):
            jx = (ci * 128 + xoff) % 512
            for y in range(jy, jy + 64):
                for dx, d in [(-1, -10), (0, -20), (1, +5)]:
                    xx = (jx + dx) % 512
                    r, g, b = chp[xx, y]
                    chp[xx, y] = _clamp_rgb(r + d, g + d, b + d)
    facs["churchLimestone"] = adjust_exact_mean(chl_tile, CHURCH_RGB)

    # 17. hero.sanatoriumIveria (1962 Stalinist Empire ochre/cream 3F arched colonnade, step_60_shot_2!)
    iv_raw = warp_quad(im_iveria, [(622, 178), (924, 174), (924, 344), (622, 344)], (1024, 512))
    facs["sanatoriumIveria"] = make_midpier_seamless(
        normalize_daylight(iv_raw, target_luma=152, contrast=1.12, color=1.06), (1024, 512), overlap_frac=0.06
    )

    # 18. hero.sanatoriumGeolog (1950s weathered ochre/grey 4F balcony sanatorium — ZERO sky/bushes!)
    geo_raw = warp_quad(im_geolog, [(562, 310), (702, 286), (702, 370), (562, 374)], (512, 512))
    geo_stone = warp_quad(im_geolog_det, [(764, 72), (960, 50), (960, 170), (764, 180)], (512, 512))
    geo_crisp = inject_micro_grain(geo_raw, geo_stone, strength=0.42)
    geo_full = Image.new("RGB", (1024, 512))
    geo_full.paste(geo_crisp, (0, 0))
    geo_full.paste(ImageOps.mirror(geo_crisp), (512, 0))
    facs["sanatoriumGeolog"] = make_midpier_seamless(
        normalize_daylight(geo_full, target_luma=144, contrast=1.14, color=1.00), (1024, 512), overlap_frac=0.06
    )

    # 19. hero.sanatoriumGelati (unified golden-ochre Stalinist Empire arched loggia colonnade — ZERO seam/sky!)
    gel_wing = warp_quad(im_gelati1, [(482, 326), (620, 310), (620, 396), (482, 398)], (512, 512))
    gel_warm = tint_stucco_keep_windows(gel_wing, (216, 186, 138), blend_strength=0.48)
    gel_full = Image.new("RGB", (1024, 512))
    gel_full.paste(gel_warm, (0, 0))
    gel_full.paste(ImageOps.mirror(gel_warm), (512, 0))
    facs["sanatoriumGelati"] = make_midpier_seamless(
        normalize_daylight(gel_full, target_luma=148, contrast=1.14, color=1.08), (1024, 512), overlap_frac=0.06
    )

    # 20. hero.sanatoriumSinatle (clean pale-cream Soviet modernist sanatorium elevation — ZERO gatehouse/trees!)
    sin_wing = warp_quad(im_sinatle, [(842, 336), (1050, 326), (1050, 412), (842, 412)], (512, 512))
    sin_full = Image.new("RGB", (1024, 512))
    sin_full.paste(sin_wing, (0, 0))
    sin_full.paste(ImageOps.mirror(sin_wing), (512, 0))
    facs["sanatoriumSinatle"] = make_midpier_seamless(
        normalize_daylight(sin_full, target_luma=158, contrast=1.12, color=1.00), (1024, 512), overlap_frac=0.06
    )

    # 21. hero.parkHotelRear (clean sunlit taupe-cream 2F hotel side/rear elevation — ZERO hedge/conifers!)
    phr_upper = facs["parkHotel"].crop((0, 0, 512, 304)).resize((512, 256), Image.BICUBIC)
    phr_lower = ImageOps.mirror(phr_upper)
    phr_full = Image.new("RGB", (512, 512))
    phr_full.paste(phr_upper, (0, 0))
    phr_full.paste(phr_lower, (0, 256))
    # Subtle taupe-cream belt course between 1F & 2F
    phrd = ImageDraw.Draw(phr_full)
    phrd.rectangle([0, 248, 512, 260], fill=(198, 194, 186))
    phrd.rectangle([0, 260, 512, 264], fill=(132, 130, 124))
    facs["parkHotelRear"] = make_midpier_seamless(
        normalize_daylight(phr_full, target_luma=156, contrast=1.08, color=0.98), (512, 512), overlap_frac=0.06
    )

    # 22. hero.baratashviliCivic (Baratashvili South white concrete & terracotta-orange ribbon-window civic bldg!)
    bar_conc = warp_quad(im_barat, [(622, 114), (718, 120), (718, 456), (622, 456)], (512, 512))
    bar_flat = flatten_illumination(bar_conc, (212, 214, 210), blur_radius=24, detail_gain=1.15, max_dev=18.0, chroma_keep=0.20)
    bar_full = Image.new("RGB", (1024, 512))
    bar_full.paste(bar_flat, (0, 0))
    bar_full.paste(ImageOps.mirror(bar_flat), (512, 0))
    bd = ImageDraw.Draw(bar_full)
    for sy in (56, 206, 356):
        bd.rectangle([0, sy, 1024, sy + 72], fill=(42, 50, 56))
        for bx in range(0, 1024, 128):
            bd.rectangle([bx + 6, sy + 6, bx + 92, sy + 66], fill=(56, 70, 78), outline=(172, 178, 180), width=2)
            bd.line([(bx + 49, sy + 6), (bx + 49, sy + 66)], fill=(158, 164, 168), width=2)
            bd.rectangle([bx + 94, sy + 4, bx + 124, sy + 68], fill=(182, 84, 54))
        bd.rectangle([0, sy + 72, 1024, sy + 80], fill=(142, 146, 144))
    bar_full = inject_micro_grain(bar_full, bar_flat.resize((1024, 512), Image.BICUBIC), strength=0.35)
    facs["baratashviliCivic"] = make_midpier_seamless(
        normalize_daylight(bar_full, target_luma=152, contrast=1.10, color=1.04), (1024, 512), overlap_frac=0.04
    )

    # 23. hero.cafeRetroNk (coral-orange & cream Stalinist arched colonnade pavilion next to Hotel Argo, step_31!)
    cr_wing = warp_quad(im_retro, [(36, 344), (318, 308), (318, 434), (36, 444)], (512, 384))
    cr_w_fix = cr_wing.crop((292, 230, 504, 340)).resize((294, 106), Image.BICUBIC)
    cr_wing = paste_feathered(cr_wing, cr_w_fix, (0, 278, 294, 384), feather=10)
    cr_arch = warp_quad(im_retro, [(320, 212), (594, 294), (594, 440), (320, 462)], (512, 384))
    cr_a_fix = cr_arch.crop((68, 250, 238, 366)).resize((276, 112), Image.BICUBIC)
    cr_arch = paste_feathered(cr_arch, cr_a_fix, (236, 272, 512, 384), feather=10)
    cr_comb = Image.new("RGB", (1024, 384))
    cr_comb.paste(cr_wing, (0, 0))
    cr_comb.paste(match_luma(cr_arch, cr_wing, 0.65), (512, 0))
    facs["cafeRetroNk"] = normalize_daylight(cr_comb, target_luma=138, contrast=1.16, color=1.10)

    # --- C. 26 May Stadium & Cold Lake / Tsivi Tba (5 new hero facades) ---
    im_st_sw = load_src(f"{SVR}/scout2_stadium_lake/step_109.png")
    im_st_sw_wall = load_src(f"{SVR}/scout2_stadium_lake/step_100_shot_3_stadium_sw_curved_pavilion.png")
    im_st_wall = load_src(f"{SVR}/scout2_stadium_lake/step_60_shot_1_sv_stadium_nw_stand.png")
    im_lk_rest = load_src(f"{SVR}/scout2_stadium_lake/step_72_shot_2_lakeside_photo_5.png")
    im_wp_deck = load_src(f"{SVR}/scout2_stadium_lake/step_82.png")

    # 24. hero.stadiumSwPavilion (clean warm cream neoclassical 2F arched stucco pavilion — ZERO foreshortened streaks/rubble!)
    # Sample pure unstretched sunlit warm cream stucco directly from the SW Stadium Pavilion's own close-up side wall (step_100_shot_3)!
    st_cream_raw = warp_quad(im_st_sw_wall, [(748, 120), (1236, 62), (1236, 386), (748, 396)], (512, 512))
    st_cream = make_seamless_tile(
        flatten_illumination(st_cream_raw, (226, 218, 200), blur_radius=26, detail_gain=1.18, max_dev=18.0, chroma_keep=0.35),
        (512, 512),
        mode="offset_blend",
    )
    st_terra = flatten_illumination(st_cream_raw, (194, 152, 124), blur_radius=24, detail_gain=1.15, max_dev=18.0, chroma_keep=0.35)
    st_shade = flatten_illumination(st_cream_raw, (176, 168, 152), blur_radius=24, detail_gain=1.12, max_dev=16.0, chroma_keep=0.30)

    # Assemble 4 symmetrical 256px neoclassical curved-pavilion bays (1024x512, exact pier-to-pier horizontal wrap!)
    ssw = Image.new("RGB", (1024, 512))
    ssw.paste(st_cream, (0, 0))
    ssw.paste(ImageOps.mirror(st_cream), (512, 0))

    # Upper 2F recessed warm dusty-terracotta arched loggia band (y=40..230) & shadowed ground colonnade backing (y=260..476)
    ssw.paste(st_terra.crop((0, 0, 512, 190)), (0, 40))
    ssw.paste(ImageOps.mirror(st_terra.crop((0, 0, 512, 190))), (512, 40))
    ssw.paste(st_shade.crop((0, 120, 512, 336)), (0, 260))
    ssw.paste(ImageOps.mirror(st_shade.crop((0, 120, 512, 336))), (512, 260))

    sd = ImageDraw.Draw(ssw)
    sp = ssw.load()

    # Soft cast shadow under entablature cornice (y=40..58) & under 2F belt course into ground colonnade (y=260..308)
    for y in range(40, 58):
        f = 0.72 + 0.28 * ((y - 40) / 18.0)
        for x in range(1024):
            r, g, b = sp[x, y]
            sp[x, y] = (int(r * f), int(g * f), int(b * f))
    for y in range(260, 316):
        f = 0.62 + 0.38 * ((y - 260) / 56.0)
        for x in range(1024):
            r, g, b = sp[x, y]
            sp[x, y] = (int(r * f), int(g * f), int(b * f))

    # Draw 4 rhythmic neoclassical bays: tall round-arched 2F multi-pane windows + clean ground colonnade portals!
    for bay in range(4):
        bx0 = bay * 256
        cx = bx0 + 128

        # --- Upper 2F tall round-arched neoclassical window ---
        wx0, wx1 = cx - 70, cx + 70
        w_spring = 122  # springline of semicircular arch (r = 70 -> crown at y = 52)
        wy1 = 220
        # Cream classical molded archivolt frame & sill around arch
        sd.pieslice([wx0 - 9, w_spring - 79, wx1 + 9, w_spring + 79], 180, 360, fill=(236, 230, 214), outline=(148, 138, 122), width=2)
        sd.rectangle([wx0 - 9, w_spring, wx1 + 9, wy1 + 4], fill=(236, 230, 214), outline=(148, 138, 122), width=2)
        # Classical cream keystone at arch crown
        sd.polygon([(cx - 10, 44), (cx + 10, 44), (cx + 7, 62), (cx - 7, 62)], fill=(242, 236, 222), outline=(142, 132, 118))
        # Dark recessed arched window glazing w/ subtle sky reflection & crisp Georgian muntins
        sd.pieslice([wx0, w_spring - 70, wx1, w_spring + 70], 180, 360, fill=(44, 52, 58))
        sd.rectangle([wx0, w_spring, wx1, wy1], fill=(44, 52, 58))
        for py in range(w_spring - 68, wy1):
            ty = (py - (w_spring - 68)) / max(1, wy1 - (w_spring - 68))
            for px in range(wx0 + 2, wx1 - 2):
                if py < w_spring:
                    dx = px - cx
                    dy = py - w_spring
                    if dx * dx + dy * dy > 67 * 67:
                        continue
                tx = (px - wx0) / max(1, wx1 - wx0)
                refl = max(0.0, 0.32 - 0.45 * abs((tx * 0.65 + ty * 0.55) - 0.38))
                sky = (1.0 - ty) * 26.0
                sp[px, py] = _clamp_rgb(38 + sky * 0.8 + refl * 68, 48 + sky * 0.95 + refl * 76, 56 + sky * 1.1 + refl * 84)
        # Fine dark-bronze classical window mullions (vertical center + horizontal spring bar + radial fanlight bars)
        sd.rectangle([cx - 3, w_spring - 68, cx + 3, wy1], fill=(32, 34, 36))
        sd.rectangle([wx0, w_spring - 3, wx1, w_spring + 3], fill=(32, 34, 36))
        sd.rectangle([wx0, w_spring + 48, wx1, w_spring + 52], fill=(32, 34, 36))
        sd.line([(cx, w_spring), (cx - 50, w_spring - 48)], fill=(36, 38, 40), width=3)
        sd.line([(cx, w_spring), (cx + 50, w_spring - 48)], fill=(36, 38, 40), width=3)
        sd.arc([wx0, w_spring - 70, wx1, w_spring + 70], 180, 360, fill=(30, 32, 34), width=3)
        # Classical molded cream window sill
        sd.rectangle([wx0 - 14, wy1, wx1 + 14, wy1 + 8], fill=(238, 232, 218), outline=(136, 128, 114), width=1)

        # --- Ground-floor shaded neoclassical colonnade portal / tall doorway ---
        gx0, gx1 = cx - 52, cx + 52
        gy0, gy1 = 298, 474
        # Molded classical cream surround
        sd.rectangle([gx0 - 8, gy0 - 10, gx1 + 8, gy1], fill=(208, 200, 184), outline=(126, 118, 106), width=2)
        sd.rectangle([gx0 - 12, gy0 - 14, gx1 + 12, gy0 - 6], fill=(224, 216, 200), outline=(126, 118, 106), width=1)
        # Recessed shaded dark-glass & timber pavilion doorway/window
        sd.rectangle([gx0, gy0, gx1, gy1], fill=(56, 60, 62), outline=(40, 42, 44), width=2)
        for py in range(gy0 + 4, gy1 - 2):
            ty = (py - gy0) / max(1, gy1 - gy0)
            for px in range(gx0 + 4, gx1 - 4):
                shade = 1.0 - 0.25 * ty
                sp[px, py] = _clamp_rgb(64 * shade, 68 * shade, 66 * shade)
        sd.rectangle([cx - 3, gy0, cx + 3, gy1], fill=(168, 162, 150))
        sd.rectangle([gx0, gy0 + 46, gx1, gy0 + 52], fill=(168, 162, 150))
        sd.rectangle([gx0, gy1 - 54, gx1, gy1], fill=(116, 110, 100), outline=(74, 70, 64), width=2)

    # Full-height neoclassical cream stucco pilasters at x=0, 256, 512, 768, 1024 (22px half-width -> 44px seamless pier!)
    for px_c in (0, 256, 512, 768, 1024):
        p0 = max(0, px_c - 22)
        p1 = min(1024, px_c + 22)
        pw = p1 - p0
        if pw <= 0:
            continue
        # Paste real crisp cream stucco onto pilaster shaft (strictly inside [0, 512) bounds!)
        sx0 = p0 % 400
        ssw.paste(st_cream.crop((sx0, 0, sx0 + pw, 476)), (p0, 0))
        # Subtle neoclassical recessed panel fluting & shadow bevels on pilasters
        sd.rectangle([p0, 38, p1 - 1, 476], outline=(156, 148, 134), width=2)
        if p0 + 8 < p1 - 8:
            sd.rectangle([p0 + 8, 56, p1 - 9, 214], outline=(176, 168, 154), width=2)
            sd.rectangle([p0 + 8, 276, p1 - 9, 460], outline=(176, 168, 154), width=2)
        # Classical pilaster capitals & belt plinth blocks
        sd.rectangle([max(0, p0 - 4), 38, min(1023, p1 + 3), 50], fill=(238, 232, 218), outline=(146, 138, 124), width=1)
        sd.rectangle([max(0, p0 - 4), 258, min(1023, p1 + 3), 270], fill=(236, 230, 214), outline=(146, 138, 124), width=1)
        sd.rectangle([max(0, p0 - 3), 462, min(1023, p1 + 2), 478], fill=(214, 206, 192), outline=(136, 128, 116), width=1)

    # Molded classical cream entablature cornice (y=0..40) & mid-floor belt cornice (y=226..260)
    ssw.paste(st_cream.crop((0, 0, 512, 40)), (0, 0))
    ssw.paste(ImageOps.mirror(st_cream.crop((0, 0, 512, 40))), (512, 0))
    sd.rectangle([0, 0, 1023, 12], fill=(240, 234, 220))
    sd.rectangle([0, 12, 1023, 16], fill=(154, 146, 132))
    sd.rectangle([0, 32, 1023, 38], fill=(236, 230, 214))
    sd.rectangle([0, 38, 1023, 41], fill=(134, 126, 114))
    # Subtle classical dentil rhythm under cornice
    for dx in range(4, 1024, 16):
        sd.rectangle([dx, 18, dx + 8, 28], fill=(238, 232, 218), outline=(168, 160, 146), width=1)

    ssw.paste(st_cream.crop((0, 226, 512, 260)), (0, 226))
    ssw.paste(ImageOps.mirror(st_cream.crop((0, 226, 512, 260))), (512, 226))
    sd.rectangle([0, 226, 1023, 232], fill=(242, 236, 222))
    sd.rectangle([0, 232, 1023, 236], fill=(154, 146, 132))
    sd.rectangle([0, 254, 1023, 259], fill=(234, 228, 214))
    sd.rectangle([0, 259, 1023, 262], fill=(122, 114, 102))

    # Clean dressed warm pale-grey limestone base plinth (y=476..512, ZERO harsh black rock band!)
    plinth_stone = flatten_illumination(st_cream_raw.crop((0, 0, 512, 36)), (182, 176, 164), blur_radius=14, detail_gain=1.22, max_dev=18.0, chroma_keep=0.22)
    ssw.paste(plinth_stone, (0, 476))
    ssw.paste(ImageOps.mirror(plinth_stone), (512, 476))
    sd.rectangle([0, 474, 1023, 479], fill=(214, 208, 194), outline=(128, 122, 112), width=1)
    for jx in range(0, 1024, 128):
        sd.line([(jx, 479), (jx, 512)], fill=(134, 128, 118), width=2)

    # Inject subtle authentic plaster micro-grain across drawn moldings so everything reads as real Tskaltubo stucco!
    ssw = inject_micro_grain(ssw, st_cream.resize((1024, 512), Image.BICUBIC), strength=0.32)
    facs["stadiumSwPavilion"] = make_midpier_seamless(
        normalize_daylight(ssw, target_luma=160, contrast=1.08, color=1.02), (1024, 512), overlap_frac=0.04
    )

    # 25. hero.stadiumWallScallop (iconic scalloped U-cutout weathered grey concrete NW stadium wall, step_60_shot_1!)
    sw_conc = warp_quad(im_st_wall, [(756, 444), (830, 444), (830, 594), (756, 594)], (256, 384))
    sw_conc_f = flatten_illumination(sw_conc, (148, 146, 140), blur_radius=20, detail_gain=1.32, max_dev=26.0, chroma_keep=0.25)
    sw_wall = Image.new("RGB", (1024, 384))
    for xi in range(0, 1024, 256):
        sw_wall.paste(sw_conc_f if (xi // 256) % 2 == 0 else ImageOps.mirror(sw_conc_f), (xi, 0))
    swp = sw_wall.load()
    for bay in range(2):
        bx0 = bay * 512
        cx = bx0 + 256.0
        for x in range(bx0, bx0 + 512):
            u = (x - cx) / 196.0
            if abs(u) < 1.0:
                dip_y = int(round(36.0 + 178.0 * (1.0 - u * u) ** 0.72))
                for y in range(0, min(384, dip_y + 14)):
                    r, g, b = swp[x, y]
                    if y < dip_y - 10:
                        mesh = -12 if ((x % 14 == 0) or (y % 14 == 0)) else 0
                        swp[x, y] = _clamp_rgb(56 + mesh, 64 + mesh, 58 + mesh)
                    elif y < dip_y:
                        swp[x, y] = _clamp_rgb(r + 24, g + 23, b + 20)
                    else:
                        t_sh = 1.0 - (y - dip_y) / 14.0
                        swp[x, y] = _clamp_rgb(r - 36 * t_sh, g - 36 * t_sh, b - 34 * t_sh)
            else:
                for y in range(0, 26):
                    r, g, b = swp[x, y]
                    delta = +20 if y < 14 else -24
                    swp[x, y] = _clamp_rgb(r + delta, g + delta, b + delta)
    for y in range(330, 384):
        t = (y - 330) / 54.0
        for x in range(1024):
            r, g, b = swp[x, y]
            swp[x, y] = _clamp_rgb(r - 28 * t, g - 28 * t, b - 24 * t)
    facs["stadiumWallScallop"] = make_midpier_seamless(sw_wall, (1024, 384), overlap_frac=0.04)

    # 26. hero.stadiumScoreboard (26 May Stadium LED Scoreboard: "26 მაისის სახელობის სტადიონი"!)
    sb = Image.new("RGB", (1024, 512), (24, 28, 34))
    sbd = ImageDraw.Draw(sb)
    sbd.rectangle([0, 0, 1023, 511], fill=(34, 40, 48), outline=(92, 102, 112), width=6)
    sbd.rectangle([16, 16, 1007, 495], fill=(18, 22, 28), outline=(66, 76, 88), width=3)
    sbd.rectangle([22, 22, 1001, 134], fill=(18, 42, 86), outline=(212, 174, 78), width=3)
    f_sb_title = load_georgian_font(38, bold=True)
    f_sb_sub = load_georgian_font(22, bold=True)
    f_sb_team = load_georgian_font(42, bold=True)
    f_sb_score = load_georgian_font(94, bold=True)
    f_sb_clock = load_georgian_font(46, bold=True)
    sbd.text((512, 62), "26 მაისის სახელობის სტადიონი", fill=(252, 248, 232), font=f_sb_title, anchor="mm")
    sbd.text((512, 108), "წყალტუბო  •  FC SAMGURALI  •  26 MAY STADIUM", fill=(238, 198, 92), font=f_sb_sub, anchor="mm")
    sbd.rectangle([32, 150, 991, 478], fill=(10, 13, 16), outline=(58, 66, 76), width=3)
    sbd.text((235, 225), "სამგურალი", fill=(255, 214, 72), font=f_sb_team, anchor="mm")
    sbd.text((789, 225), "სტუმარი", fill=(224, 232, 240), font=f_sb_team, anchor="mm")
    sbd.text((512, 222), "67:26", fill=(94, 238, 136), font=f_sb_clock, anchor="mm")
    sbd.rectangle([156, 282, 314, 434], fill=(18, 20, 24), outline=(72, 82, 94), width=2)
    sbd.rectangle([710, 282, 868, 434], fill=(18, 20, 24), outline=(72, 82, 94), width=2)
    sbd.text((235, 358), "2", fill=(255, 92, 62), font=f_sb_score, anchor="mm")
    sbd.text((512, 354), ":", fill=(246, 206, 78), font=f_sb_score, anchor="mm")
    sbd.text((789, 358), "0", fill=(255, 92, 62), font=f_sb_score, anchor="mm")
    sbp = sb.load()
    for y in range(152, 476):
        dim_y = 0.78 if (y % 4 == 0) else 1.0
        for x in range(34, 990):
            dim = dim_y * (0.84 if (x % 4 == 0) else 1.0)
            if dim < 0.99:
                r, g, b = sbp[x, y]
                sbp[x, y] = (int(r * dim), int(g * dim), int(b * dim))
    facs["stadiumScoreboard"] = sb

    # 27. hero.lakesideRestaurant (iconic Restaurant Lakeside emerald-green curtain glass + dark steel X-bracing!)
    lr_raw = warp_quad(im_lk_rest, [(574, 152), (856, 326), (856, 466), (558, 504)], (1024, 512))
    lr_fix = lr_raw.crop((324, 224, 484, 512))
    lr_raw = paste_feathered(lr_raw, lr_fix, (134, 224, 294, 512), feather=10)
    lrd = ImageDraw.Draw(lr_raw)
    lrd.rectangle([0, 0, 1024, 18], fill=(238, 240, 238))
    lrd.rectangle([0, 18, 1024, 24], fill=(42, 52, 48))
    facs["lakesideRestaurant"] = make_midpier_seamless(
        normalize_daylight(lr_raw, target_luma=112, contrast=1.18, color=1.22), (1024, 512), overlap_frac=0.06
    )

    # 28. hero.chefCafeKiosk (Cold Lake SW crossroads dark-timber & clean dark-glass "ცივი ტბა • CHEF CAFE" kiosk!)
    cck_wood = flatten_illumination(
        warp_quad(im_wp_deck, [(720, 548), (1160, 552), (1160, 676), (704, 676)], (1024, 384)),
        (68, 54, 42), blur_radius=16, detail_gain=1.15, max_dev=18.0, chroma_keep=0.30,
    )
    # Pure clean reflective glass (ZERO folded umbrella!) darkened smoothly for cozy cafe interior depth!
    cck_glass = warp_quad(im_mk_north, [(430, 182), (814, 152), (814, 294), (430, 304)], (640, 210))
    cck_glass = ImageEnhance.Brightness(normalize_daylight(cck_glass, target_luma=90, contrast=1.14, color=0.72)).enhance(0.62)
    cck = cck_wood.copy()
    cckd = ImageDraw.Draw(cck)
    for vx in range(0, 1024, 32):
        cckd.line([(vx, 0), (vx, 384)], fill=(38, 28, 22), width=2)
        cckd.line([(vx + 2, 0), (vx + 2, 384)], fill=(96, 78, 62), width=1)
    cckd.rectangle([0, 0, 1024, 96], fill=(32, 26, 22), outline=(146, 118, 86), width=3)
    f_cc_ka = load_georgian_font(34, bold=True)
    f_cc_en = load_georgian_font(22, bold=True)
    cckd.text((512, 36), "ცივი ტბა  •  CHEF CAFE", fill=(246, 232, 196), font=f_cc_ka, anchor="mm")
    cckd.text((512, 74), "ყავა  •  ნაყინი  •  COLD LAKE KIOSK", fill=(214, 178, 106), font=f_cc_en, anchor="mm")
    cck.paste(cck_glass.resize((592, 184), Image.BICUBIC), (44, 116))
    cckd.rectangle([44, 116, 636, 300], outline=(28, 24, 22), width=6)
    for mx in (240, 438):
        cckd.rectangle([mx, 116, mx + 6, 300], fill=(28, 24, 22))
    cckd.rectangle([34, 296, 646, 314], fill=(142, 104, 68), outline=(52, 38, 26), width=2)
    cck.paste(cck_glass.crop((0, 0, 260, 210)).resize((220, 256), Image.BICUBIC), (724, 116))
    cckd.rectangle([724, 116, 944, 372], outline=(28, 24, 22), width=6)
    cckd.rectangle([724, 238, 944, 246], fill=(28, 24, 22))
    cckd.rectangle([742, 228, 750, 268], fill=(214, 216, 218))
    facs["chefCafeKiosk"] = normalize_daylight(cck, target_luma=110, contrast=1.12, color=1.04)

    total_bytes = 0
    for key, img in facs.items():
        q = 86 if img.size[0] >= 1024 else 84
        total_bytes += save_jpg(img, os.path.join(OUT_FACADES, f"{key}.jpg"), quality=q)

    print(f"Saved {len(facs)} photographic facade textures ({total_bytes / 1024:.1f} KB)")
    return facs


# =============================================================================
# 5. CONTACT SHEETS FOR VISUAL INSPECTION
# =============================================================================

def make_contact_sheet(items, out_path, cols=4, cell_w=380, cell_h=220):
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell_w, rows * (cell_h + 26)), (22, 23, 26))
    draw = ImageDraw.Draw(sheet)
    for idx, (label, img) in enumerate(items):
        r, c = divmod(idx, cols)
        x = c * cell_w + 6
        y = r * (cell_h + 26) + 22
        thumb = img.copy()
        thumb.thumbnail((cell_w - 12, cell_h - 8), Image.BICUBIC)
        sheet.paste(thumb, (x, y))
        draw.text((x, y - 16), f"{label} ({img.size[0]}x{img.size[1]})", fill=(255, 236, 130))
    sheet.save(out_path, quality=86)
    print(f"Contact sheet -> {out_path}")


# =============================================================================
# 6. PURE-PILLOW TANGENT-SPACE NORMAL MAPS & PACKED ORM MAPS (SURFACE + FACADES)
# =============================================================================

_SCHARR_KX = ImageFilter.Kernel(
    (3, 3),
    [-3, 0, 3, -10, 0, 10, -3, 0, 3],
    scale=16.0,
    offset=128.0,
)
_SCHARR_KY = ImageFilter.Kernel(
    (3, 3),
    [-3, -10, -3, 0, 0, 0, 3, 10, 3],
    scale=16.0,
    offset=128.0,
)

HORIZONTAL_TILED_FACADES = {
    "parkHotel",
    "brutalistBreeze",
    "postOfficeRight",
    "brutalistPlinth",
    "hotelPrometheus",
    "terracottaGlass",
    "terracottaSide",
    "oldUnivermag",
    "sanatoriumMiner",
    "hotelTbilisi",
    "avalianiConcreteBlock",
    "magnitiRearWing",
    "nikalaHotel",
    "marketHallGlass",
    "marketWestAnnex2f",
    "busstationAnnex",
    "butanoSide",
    # New Phase 2 tiled facades
    "mertskhaliGlassTower",
    "mertskhaliNorthStone",
    "apartHotelTskaltubo",
    "brickNeoclassicalSide",
    "sportsCentreVault",
    "sportsCentreGlass",
    "tskaltuboPlaza",
    "cultureCentre",
    "churchLimestone",
    "sanatoriumIveria",
    "sanatoriumGeolog",
    "sanatoriumGelati",
    "sanatoriumSinatle",
    "parkHotelRear",
    "baratashviliCivic",
    "stadiumSwPavilion",
    "stadiumWallScallop",
    "lakesideRestaurant",
}
VERTICAL_TILED_FACADES = {"terracottaGlass", "terracottaSide", "churchLimestone", "sportsCentreVault"}
NO_GLASS_FACADES = {
    "butanoFascia",
    "orionBasRelief",
    "univermagArgonauts",
    "brutalistPlinth",
    "terracottaSide",
    "avalianiWestStoneHall",
    "churchLimestone",
    "stadiumWallScallop",
    "stadiumScoreboard",
    "sportsCentreVault",
}
CURTAIN_GLASS_FACADES = {
    "terracottaGlass",
    "marketHallGlass",
    "mertskhaliGlassTower",
    "sportsCentreGlass",
    "lakesideRestaurant",
}


def _pad_image(img, pad, wrap_x=True, wrap_y=True):
    """Pad an image on all 4 sides using periodic wrap or edge mirror for seam-free convolutions."""
    w, h = img.size
    px = min(pad, w - 1) if not wrap_x else min(pad, w)
    py = min(pad, h - 1) if not wrap_y else min(pad, h)
    hpad = Image.new(img.mode, (w + 2 * px, h))
    hpad.paste(img, (px, 0))
    if wrap_x:
        hpad.paste(img.crop((w - px, 0, w, h)), (0, 0))
        hpad.paste(img.crop((0, 0, px, h)), (px + w, 0))
    else:
        hpad.paste(ImageOps.mirror(img.crop((0, 0, px, h))), (0, 0))
        hpad.paste(ImageOps.mirror(img.crop((w - px, 0, w, h))), (px + w, 0))
    full = Image.new(img.mode, (w + 2 * px, h + 2 * py))
    full.paste(hpad, (0, py))
    if wrap_y:
        full.paste(hpad.crop((0, h - py, w + 2 * px, h)), (0, 0))
        full.paste(hpad.crop((0, 0, w + 2 * px, py)), (0, py + h))
    else:
        full.paste(ImageOps.flip(hpad.crop((0, 0, w + 2 * px, py))), (0, 0))
        full.paste(ImageOps.flip(hpad.crop((0, h - py, w + 2 * px, h))), (0, py + h))
    return full, px, py


def _scharr_gradients(gray_l, wrap_x=True, wrap_y=True):
    """
    Compute C-accelerated 3x3 Scharr gradients on an 8-bit grayscale image.
    Verified Pillow Kernel convention:
      kx - 128 = +dH/du * 2
      ky - 128 = +dH/dv * 2  (Pillow reverses kernel rows vertically)
    Therefore OpenGL tangent-space (Y+ up) normal uses nx = -(kx-128), ny = -(ky-128).
    """
    w, h = gray_l.size
    padded, px, py = _pad_image(gray_l, 2, wrap_x=wrap_x, wrap_y=wrap_y)
    gx = padded.filter(_SCHARR_KX).crop((px, py, px + w, py + h))
    gy = padded.filter(_SCHARR_KY).crop((px, py, px + w, py + h))
    return gx, gy


def derive_normal_map(
    im,
    out_size=None,
    strength=2.6,
    fine_blur=0.6,
    coarse_blur=2.4,
    fine_weight=0.58,
    coarse_weight=0.42,
    wrap_x=True,
    wrap_y=True,
    flatten_mask=None,
):
    """
    Derive an OpenGL tangent-space RGB normal map (Y+ up) from a diffuse/height image
    using C-accelerated Pillow 3x3 Scharr gradients at fine + coarse scales.
    Optional flatten_mask ('L' 0..255) flattens smooth glazing panes to neutral (128, 128, 255).
    """
    src = im.resize(out_size, Image.BICUBIC) if (out_size and im.size != out_size) else im
    gray = src.convert("L")
    w, h = gray.size

    if fine_blur and fine_blur > 0.05:
        h_fine = periodic_gaussian_blur(gray, radius=fine_blur, wrap_x=wrap_x, wrap_y=wrap_y)
    else:
        h_fine = gray
    gx1, gy1 = _scharr_gradients(h_fine, wrap_x=wrap_x, wrap_y=wrap_y)
    gx1_b = gx1.tobytes()
    gy1_b = gy1.tobytes()

    use_coarse = coarse_weight > 0.0 and coarse_blur and coarse_blur > 0.05
    if use_coarse:
        h_coarse = periodic_gaussian_blur(gray, radius=coarse_blur, wrap_x=wrap_x, wrap_y=wrap_y)
        gx2, gy2 = _scharr_gradients(h_coarse, wrap_x=wrap_x, wrap_y=wrap_y)
        gx2_b = gx2.tobytes()
        gy2_b = gy2.tobytes()
    else:
        gx2_b = None
        gy2_b = None

    if flatten_mask is not None:
        fm = flatten_mask.resize((w, h), Image.BILINEAR) if flatten_mask.size != (w, h) else flatten_mask
        fm_b = fm.tobytes()
    else:
        fm_b = None

    n = w * h
    out = bytearray(n * 3)
    s_fine = (strength * fine_weight) / 128.0
    s_coarse = (strength * coarse_weight) / 128.0
    sqrt = math.sqrt

    if use_coarse and fm_b is not None:
        for i in range(n):
            att = 1.0 - 0.94 * (fm_b[i] / 255.0)
            nx = -((gx1_b[i] - 128) * s_fine + (gx2_b[i] - 128) * s_coarse) * att
            ny = -((gy1_b[i] - 128) * s_fine + (gy2_b[i] - 128) * s_coarse) * att
            inv = 127.5 / sqrt(nx * nx + ny * ny + 1.0)
            o = i * 3
            r = int(nx * inv + 128.0)
            g = int(ny * inv + 128.0)
            b = int(inv + 128.0)
            out[o] = 0 if r < 0 else (255 if r > 255 else r)
            out[o + 1] = 0 if g < 0 else (255 if g > 255 else g)
            out[o + 2] = 128 if b < 128 else (255 if b > 255 else b)
    elif use_coarse:
        for i in range(n):
            nx = -((gx1_b[i] - 128) * s_fine + (gx2_b[i] - 128) * s_coarse)
            ny = -((gy1_b[i] - 128) * s_fine + (gy2_b[i] - 128) * s_coarse)
            inv = 127.5 / sqrt(nx * nx + ny * ny + 1.0)
            o = i * 3
            r = int(nx * inv + 128.0)
            g = int(ny * inv + 128.0)
            b = int(inv + 128.0)
            out[o] = 0 if r < 0 else (255 if r > 255 else r)
            out[o + 1] = 0 if g < 0 else (255 if g > 255 else g)
            out[o + 2] = 128 if b < 128 else (255 if b > 255 else b)
    else:
        for i in range(n):
            nx = -(gx1_b[i] - 128) * s_fine
            ny = -(gy1_b[i] - 128) * s_fine
            inv = 127.5 / sqrt(nx * nx + ny * ny + 1.0)
            o = i * 3
            r = int(nx * inv + 128.0)
            g = int(ny * inv + 128.0)
            b = int(inv + 128.0)
            out[o] = 0 if r < 0 else (255 if r > 255 else r)
            out[o + 1] = 0 if g < 0 else (255 if g > 255 else g)
            out[o + 2] = 128 if b < 128 else (255 if b > 255 else b)

    return Image.frombytes("RGB", (w, h), bytes(out))


def build_water_normal_map(size=512):
    """
    Generate a 100% seamless tileable 512x512 multi-octave wave tangent-space normal map
    using 22 periodic integer-frequency directional wave trains + second-harmonic crest sharpening.
    """
    waves = [
        # (fx, fy, slope_amp, phase) — isotropically balanced swells, ripples & capillary wavelets
        (2, 3, 0.058, 0.4),
        (-3, 2, 0.058, 1.9),
        (3, -2, 0.056, 3.1),
        (-2, -3, 0.056, 4.7),
        (5, 2, 0.048, 0.8),
        (-2, 5, 0.048, 2.5),
        (5, -4, 0.045, 5.2),
        (-4, -5, 0.045, 1.3),
        (3, 7, 0.041, 3.8),
        (-7, 3, 0.041, 0.2),
        (7, -5, 0.038, 2.9),
        (-5, -7, 0.038, 4.4),
        (9, 4, 0.034, 1.1),
        (-4, 9, 0.034, 3.5),
        (8, -9, 0.030, 5.7),
        (-9, -8, 0.030, 2.1),
        (13, 6, 0.025, 0.6),
        (-6, 13, 0.025, 4.0),
        (14, -9, 0.022, 1.7),
        (-9, -14, 0.022, 3.3),
        (19, 11, 0.018, 5.0),
        (-11, 19, 0.018, 2.6),
        (21, -13, 0.016, 0.9),
        (-13, -21, 0.016, 4.1),
    ]
    two_pi = 2.0 * math.pi
    inv_n = two_pi / size
    # Precompute 1D cos/sin tables for every wave so inner loop needs zero trig calls
    pre = []
    for fx, fy, amp, phi in waves:
        mag = math.hypot(fx, fy)
        ux = (fx / mag) * amp
        uy = (fy / mag) * amp
        cx = [math.cos(fx * x * inv_n + phi) for x in range(size)]
        sx = [math.sin(fx * x * inv_n + phi) for x in range(size)]
        cy = [math.cos(fy * y * inv_n) for y in range(size)]
        sy = [math.sin(fy * y * inv_n) for y in range(size)]
        pre.append((ux, uy, cx, sx, cy, sy))

    out = bytearray(size * size * 3)
    sqrt = math.sqrt
    for y in range(size):
        row_dx = [0.0] * size
        row_dy = [0.0] * size
        for ux, uy, cx, sx, cy, sy in pre:
            cy_y = cy[y]
            sy_y = sy[y]
            for x in range(size):
                c = cx[x] * cy_y - sx[x] * sy_y
                # Add subtle second-harmonic crest sharpening (2*c^2 - 1)
                d = c + 0.16 * (2.0 * c * c - 1.0)
                row_dx[x] += ux * d
                row_dy[x] += uy * d
        row_off = y * size * 3
        for x in range(size):
            # OpenGL tangent space: nx = -dH/du, ny = +dH/dy_image (= -dH/dv)
            nx = -row_dx[x] * 1.45
            ny = row_dy[x] * 1.45
            inv = 127.5 / sqrt(nx * nx + ny * ny + 1.0)
            o = row_off + x * 3
            r = int(nx * inv + 128.0)
            g = int(ny * inv + 128.0)
            b = int(inv + 128.0)
            out[o] = 0 if r < 0 else (255 if r > 255 else r)
            out[o + 1] = 0 if g < 0 else (255 if g > 255 else g)
            out[o + 2] = 128 if b < 128 else (255 if b > 255 else b)

    return Image.frombytes("RGB", (size, size), bytes(out))


def derive_surface_orm(
    im,
    out_size=None,
    wrap_x=True,
    wrap_y=True,
    ao_min=0.70,
    rough_min=0.76,
    rough_max=0.95,
    metal_base=2,
    metal_ridge_max=None,
    bottom_soil_ao=False,
):
    """
    Derive a linear packed ORM texture (R=AO, G=Roughness, B=Metalness) from a surface albedo.
    """
    src = im.resize(out_size, Image.BICUBIC) if (out_size and im.size != out_size) else im
    gray = src.convert("L")
    w, h = gray.size

    low_fine = periodic_gaussian_blur(gray, radius=5.5, wrap_x=wrap_x, wrap_y=wrap_y)
    low_broad = periodic_gaussian_blur(gray, radius=18.0, wrap_x=wrap_x, wrap_y=wrap_y)
    g_b = gray.tobytes()
    lf_b = low_fine.tobytes()
    lb_b = low_broad.tobytes()
    mean_g = ImageStat.Stat(gray).mean[0]

    r_lo = rough_min * 255.0
    r_hi = rough_max * 255.0
    r_span = r_hi - r_lo
    ao_lo = ao_min * 255.0
    ao_span = 255.0 - ao_lo

    out = bytearray(w * h * 3)
    for y in range(h):
        # Optional curb bottom 14% soil contact AO ramp
        y_ao = 1.0
        if bottom_soil_ao:
            yf = y / max(1, h - 1)
            if yf > 0.84:
                t = (yf - 0.84) / 0.16
                y_ao = 1.0 - 0.28 * (t * t)
        row = y * w
        for x in range(w):
            i = row + x
            gv = g_b[i]
            hp_fine = (gv - lf_b[i]) / 45.0
            hp_broad = (gv - lb_b[i]) / 60.0
            rel_mean = (gv - mean_g) / 70.0
            # Cavity metric in [0..1]: 0 = deep dark pore/mortar joint, 1 = raised crest
            cavity = max(0.0, min(1.0, 0.72 + 0.55 * hp_fine + 0.28 * hp_broad + 0.15 * rel_mean))
            ao_val = int(round((ao_lo + ao_span * cavity) * y_ao))
            # Roughness: raised smooth aggregate/ridges slightly lower, dark crevices rougher
            ridge = max(0.0, min(1.0, 0.50 + 0.45 * hp_fine + 0.30 * rel_mean))
            rough_val = int(round(r_hi - r_span * ridge))
            if metal_ridge_max is not None:
                m_t = max(0.0, min(1.0, 0.45 + 0.65 * hp_fine + 0.25 * rel_mean))
                metal_val = int(round(metal_base + (metal_ridge_max - metal_base) * m_t))
            else:
                metal_val = metal_base
            o = i * 3
            out[o] = 0 if ao_val < 0 else (255 if ao_val > 255 else ao_val)
            out[o + 1] = 0 if rough_val < 0 else (255 if rough_val > 255 else rough_val)
            out[o + 2] = 0 if metal_val < 0 else (255 if metal_val > 255 else metal_val)

    return Image.frombytes("RGB", (w, h), bytes(out))


def detect_facade_window_mask(rgb_img, stem=""):
    """
    Pure-Pillow window glazing detector for rectified architectural facades.
    Isolates dark neutral/cool glazing and sky-reflecting cool glass panes while
    rejecting warm brickwork, foliage, stucco walls, and bright signage.
    Returns an 'L' image (0 = masonry, 255 = glass pane).
    """
    w, h = rgb_img.size
    if stem in NO_GLASS_FACADES:
        return Image.new("L", (w, h), 0)

    rgb_b = rgb_img.convert("RGB").tobytes()
    n = w * h

    # Estimate wall warmth (median r - b on mid-bright low-saturation wall pixels)
    rb_samples = []
    step = max(1, n // 4000)
    for i in range(0, n, step):
        o = i * 3
        r, g, b = rgb_b[o], rgb_b[o + 1], rgb_b[o + 2]
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        mx = r if r >= g and r >= b else (g if g >= b else b)
        mn = r if r <= g and r <= b else (g if g <= b else b)
        if luma > 96 and (mx - mn) < 62:
            rb_samples.append(r - b)
    rb_samples.sort()
    wall_warmth = rb_samples[len(rb_samples) // 2] if rb_samples else 8

    raw = bytearray(n)
    if stem == "terracottaGlass":
        # Curtain-wall glazing reflecting dark trees/sky; keep red spandrel bands matte
        for i in range(n):
            o = i * 3
            r, g, b = rgb_b[o], rgb_b[o + 1], rgb_b[o + 2]
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            is_red_band = (r - g > 26) and (r - b > 26)
            is_warm_wall = (r - b > 22) and (luma > 90)
            if not is_red_band and not is_warm_wall and luma >= 4:
                raw[i] = 245
    elif stem == "marketHallGlass":
        # Translucent/reflective frosted glass grid; keep dark structural steel mullions matte
        for i in range(n):
            o = i * 3
            r, g, b = rgb_b[o], rgb_b[o + 1], rgb_b[o + 2]
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            mx = r if r >= g and r >= b else (g if g >= b else b)
            mn = r if r <= g and r <= b else (g if g <= b else b)
            if 48 <= luma <= 205 and (mx - mn) < 42 and (r - b) < 12:
                raw[i] = 235
    elif stem in ("mertskhaliGlassTower", "sportsCentreGlass", "lakesideRestaurant"):
        # Emerald-green architectural curtain-wall glazing; keep white fascia & dark steel mullions matte
        for i in range(n):
            o = i * 3
            r, g, b = rgb_b[o], rgb_b[o + 1], rgb_b[o + 2]
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            is_white_trim = luma > 192 and abs(r - g) < 16 and abs(g - b) < 16
            is_dark_mullion = luma < 44 and (g - r) < 10
            if not is_white_trim and not is_dark_mullion and g >= r + 4:
                raw[i] = 240
    else:
        for i in range(n):
            o = i * 3
            r, g, b = rgb_b[o], rgb_b[o + 1], rgb_b[o + 2]
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            mx = r if r >= g and r >= b else (g if g >= b else b)
            mn = r if r <= g and r <= b else (g if g <= b else b)
            chroma = mx - mn

            # Reject vivid greenery/bushes (e.g. Magnolia bottom hedge)
            if (g - b) > 15 and (g - r) > 8:
                continue
            # Reject warm red-brown brickwork & red/orange signage
            if (r - b) > 22 and (r - g) > 9:
                continue

            score = 0.0
            # Case A: Dark to mid-low neutral/cool window glass
            if luma < 96.0 and (chroma < 48 or b > r + 8):
                # Smooth ramp peaking for dark glazing (< 72) and fading out by 96
                luma_wt = 1.0 if luma <= 72.0 else (96.0 - luma) / 24.0
                warm_pen = 1.0 if (r - b) <= 10 else max(0.0, 1.0 - ((r - b) - 10) / 14.0)
                score = max(score, luma_wt * warm_pen)

            # Case B: Cool sky-reflecting glass panes inside warm plaster/limestone walls
            if 74.0 <= luma <= 176.0 and b >= r + 6 and b >= g - 3 and chroma < 46:
                if wall_warmth >= 3 and (r - b) < (wall_warmth - 10):
                    cool_boost = min(1.0, (b - r - 4) / 14.0)
                    score = max(score, 0.88 * cool_boost)

            if score > 0.02:
                raw[i] = int(min(255, round(score * 255.0)))

    mask = Image.frombytes("L", (w, h), bytes(raw))
    # Morphological opening (kills 1px mortar specks & thin text) + closing (fills pane highlights)
    opened = mask.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    closed = opened.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    smooth = closed.filter(ImageFilter.GaussianBlur(radius=1.2))

    # Crisp smoothstep contrast curve so glass pane interiors reach 1.0 cleanly without muddy halo
    s_b = smooth.tobytes()
    refined = bytearray(n)
    for i in range(n):
        v = s_b[i]
        if v <= 52:
            refined[i] = 0
        elif v >= 190:
            refined[i] = 255
        else:
            t = (v - 52.0) / 138.0
            refined[i] = int(round(255.0 * t * t * (3.0 - 2.0 * t)))
    return Image.frombytes("L", (w, h), bytes(refined))


def derive_facade_pbr(rgb_img, stem):
    """
    Derive (normal_img, orm_img, glass_mask) for a rectified architectural facade photo.
    Max width is capped at 512px preserving aspect ratio.
    - Normal: multi-scale Scharr (0.8px fine grain + 2.6px cornice/window bevels), glass flattened to (128,128,255).
    - ORM: R=local crevice AO * bottom-10% contact AO (0.64..1.0) * top-6% eave AO (0.84..1.0);
           G=Roughness (28..48 glass, 210..242 masonry);
           B=Metalness/Reflectivity (85..105 glass, 5 masonry).
    """
    ow, oh = rgb_img.size
    if ow > 512:
        nw = 512
        nh = max(32, int(round(oh * (512.0 / ow))))
        nh = nh if (nh % 2 == 0) else nh + 1
        im = rgb_img.resize((nw, nh), Image.BICUBIC)
    else:
        im = rgb_img.copy()
    w, h = im.size

    wrap_x = stem.startswith("gen_") or (stem in HORIZONTAL_TILED_FACADES)
    wrap_y = stem in VERTICAL_TILED_FACADES

    glass_mask = detect_facade_window_mask(im, stem=stem)
    normal_img = derive_normal_map(
        im,
        out_size=None,
        strength=2.9,
        fine_blur=0.8,
        coarse_blur=2.6,
        fine_weight=0.44,
        coarse_weight=0.56,
        wrap_x=wrap_x,
        wrap_y=wrap_y,
        flatten_mask=glass_mask,
    )

    # Derive packed ORM
    gray = im.convert("L")
    low_crevice = periodic_gaussian_blur(gray, radius=4.8, wrap_x=wrap_x, wrap_y=wrap_y)
    g_b = gray.tobytes()
    lc_b = low_crevice.tobytes()
    gm_b = glass_mask.tobytes()

    apply_vertical_ao = not wrap_y
    out = bytearray(w * h * 3)
    for y in range(h):
        yf = y / max(1, h - 1)
        v_ao = 1.0
        if apply_vertical_ao:
            # Bottom 10%: ground-base contact AO smoothly 0.64 at y=h -> 1.0 at y=0.90*h
            if yf >= 0.90:
                tb = (yf - 0.90) / 0.10
                tb = tb * tb * (3.0 - 2.0 * tb)
                v_ao *= 1.0 - 0.36 * tb
            # Top 6%: subtle eave overhang shadow smoothly 0.84 at y=0 -> 1.0 at y=0.06*h
            if yf <= 0.06:
                tt = (0.06 - yf) / 0.06
                tt = tt * tt * (3.0 - 2.0 * tt)
                v_ao *= 1.0 - 0.16 * tt

        row = y * w
        for x in range(w):
            i = row + x
            gv = g_b[i]
            hp = (gv - lc_b[i]) / 46.0
            gm = gm_b[i] / 255.0

            # Local crevice darkening 0.72..1.0 (kept clean 0.94..1.0 inside flat glass)
            crevice = max(0.72, min(1.0, 0.91 + 0.24 * hp))
            local_ao = crevice * (1.0 - gm) + (0.95 + 0.05 * max(0.0, hp)) * gm
            ao_byte = int(round(max(0.0, min(1.0, local_ao * v_ao)) * 255.0))

            # Roughness: 28..48 on glass panes, 210..242 on masonry
            micro = max(0.0, min(1.0, 0.5 - 0.45 * hp))
            r_masonry = 210.0 + 32.0 * micro
            r_glass = 28.0 + 20.0 * micro
            rough_byte = int(round(r_masonry * (1.0 - gm) + r_glass * gm))

            # Metalness / glazing sky reflectivity: 85..105 on glass, 5 on masonry
            m_glass = 86.0 + 18.0 * (1.0 - micro)
            metal_byte = int(round(5.0 * (1.0 - gm) + m_glass * gm))

            o = i * 3
            out[o] = 0 if ao_byte < 0 else (255 if ao_byte > 255 else ao_byte)
            out[o + 1] = 0 if rough_byte < 0 else (255 if rough_byte > 255 else rough_byte)
            out[o + 2] = 0 if metal_byte < 0 else (255 if metal_byte > 255 else metal_byte)

    orm_img = Image.frombytes("RGB", (w, h), bytes(out))
    return normal_img, orm_img, glass_mask


def build_pbr_maps():
    """
    Generate:
      1. Surface material tangent-space normal maps (*_normal.jpg) & packed ORM maps (*_orm.jpg)
         for all 10 surface materials + seamless tileable water_normal.jpg.
      2. Per-facade normal (*_n.jpg) & ORM (*_orm.jpg) maps for every JPEG in public/textures/facades/.
    Preserves all existing diffuse JPEGs and *_bump.jpg untouched.
    """
    print("\n=== GENERATING SURFACE MATERIAL PBR MAPS (NORMAL + ORM + WATER) ===")
    surface_specs = [
        # (key, src_file, wrap_y, n_str, f_blur, c_blur, ao_min, r_min, r_max, m_base, m_ridge, bot_ao)
        ("asphalt", "asphalt_plain_real.jpg", True, 2.5, 0.5, 1.8, 0.76, 0.72, 0.94, 2, None, False),
        ("sidewalk", "sidewalk_concrete.jpg", True, 2.2, 0.6, 2.0, 0.72, 0.80, 0.96, 2, None, False),
        ("curb", "curb_concrete.jpg", False, 2.4, 0.6, 2.2, 0.68, 0.80, 0.96, 2, None, True),
        ("paver", "paver_forecourt.jpg", True, 3.4, 0.5, 2.2, 0.64, 0.74, 0.95, 3, None, False),
        ("stone", "stone_wall_avaliani.jpg", True, 3.8, 0.6, 2.6, 0.60, 0.78, 0.96, 2, None, False),
        ("limestone", "limestone_ashlar.jpg", True, 3.0, 0.6, 2.4, 0.68, 0.78, 0.95, 2, None, False),
        ("cinder", "cinder_block_real.jpg", True, 3.4, 0.5, 2.2, 0.64, 0.82, 0.96, 2, None, False),
        ("roof", "roof_terracotta_real.jpg", True, 3.6, 0.5, 2.4, 0.64, 0.42, 0.82, 45, 90, False),
        ("stucco", "stucco_real.jpg", True, 2.2, 0.5, 1.8, 0.84, 0.84, 0.96, 2, None, False),
        ("grass", "grass_real.jpg", True, 2.6, 0.5, 1.8, 0.70, 0.84, 0.96, 0, None, False),
        # New Phase 2 Stadium & Cold Lake materials
        ("stadium_pitch_turf", "stadium_pitch_turf.jpg", True, 2.4, 0.5, 1.6, 0.74, 0.82, 0.96, 0, None, False),
        ("stadium_track_red", "stadium_track_red.jpg", True, 2.5, 0.5, 1.6, 0.76, 0.78, 0.94, 0, None, False),
        ("lakeside_cobble", "lakeside_cobble.jpg", True, 3.3, 0.5, 2.2, 0.64, 0.74, 0.95, 2, None, False),
        ("wood_pier_planks", "wood_pier_planks.jpg", True, 3.4, 0.5, 2.2, 0.62, 0.76, 0.95, 2, None, False),
        ("bamboo_fence", "bamboo_fence.jpg", False, 3.6, 0.6, 2.4, 0.62, 0.78, 0.96, 0, None, True),
    ]

    mat_bytes = 0
    for (
        key,
        src_file,
        wrap_y,
        n_str,
        f_blur,
        c_blur,
        ao_min,
        r_min,
        r_max,
        m_base,
        m_ridge,
        bot_ao,
    ) in surface_specs:
        src_path = os.path.join(OUT_MATERIALS, src_file)
        src_im = Image.open(src_path).convert("RGB")
        n_img = derive_normal_map(
            src_im,
            strength=n_str,
            fine_blur=f_blur,
            coarse_blur=c_blur,
            fine_weight=0.58,
            coarse_weight=0.42,
            wrap_x=True,
            wrap_y=wrap_y,
        )
        orm_img = derive_surface_orm(
            src_im,
            wrap_x=True,
            wrap_y=wrap_y,
            ao_min=ao_min,
            rough_min=r_min,
            rough_max=r_max,
            metal_base=m_base,
            metal_ridge_max=m_ridge,
            bottom_soil_ao=bot_ao,
        )
        mat_bytes += save_jpg(
            n_img, os.path.join(OUT_MATERIALS, f"{key}_normal.jpg"), quality=84, subsampling=0
        )
        mat_bytes += save_jpg(
            orm_img, os.path.join(OUT_MATERIALS, f"{key}_orm.jpg"), quality=80, subsampling=0
        )

    water_n = build_water_normal_map(512)
    mat_bytes += save_jpg(
        water_n, os.path.join(OUT_MATERIALS, "water_normal.jpg"), quality=84, subsampling=0
    )
    print(f"Saved {len(surface_specs)} surface normal+ORM pairs + water_normal.jpg ({mat_bytes / 1024:.1f} KB)")

    facade_files = sorted(f for f in os.listdir(OUT_FACADES) if f.lower().endswith(".jpg"))
    print(f"\n=== GENERATING PER-FACADE PBR NORMAL & ORM MAPS (ALL {len(facade_files)} FACADES) ===")
    fac_bytes = 0
    for fname in facade_files:
        stem = os.path.splitext(fname)[0]
        src_im = Image.open(os.path.join(OUT_FACADES, fname)).convert("RGB")
        n_img, orm_img, _ = derive_facade_pbr(src_im, stem)
        fac_bytes += save_jpg(
            n_img, os.path.join(OUT_FACADES_PBR, f"{stem}_n.jpg"), quality=82, subsampling=0
        )
        fac_bytes += save_jpg(
            orm_img, os.path.join(OUT_FACADES_PBR, f"{stem}_orm.jpg"), quality=80, subsampling=0
        )
    print(
        f"Saved {len(facade_files)} facade normal+ORM pairs -> {OUT_FACADES_PBR} ({fac_bytes / 1024:.1f} KB)"
    )
    return len(facade_files)


# =============================================================================
# 7. HIGH-CRAFT BOTANICAL CUTOUT RGBA ATLASES, SEAMLESS BARKS & CONTACT SHADOW
# =============================================================================

def dilate_rgba_edges(rgba_img, fallback_rgb=(62, 108, 44)):
    """
    Normalized multi-scale Gaussian pull-push RGB color dilation into transparent pixels.
    Eliminates dark/white mipmap fringe halos on alphaTest foliage cutouts completely!
    """
    w, h = rgba_img.size
    r_ch, g_ch, b_ch, a_ch = rgba_img.split()
    a_b = a_ch.tobytes()
    r_b = r_ch.tobytes()
    g_b = g_ch.tobytes()
    b_b = b_ch.tobytes()
    n = w * h

    # Solid core mask (alpha >= 64) for clean uncontaminated edge colors
    cur_r = bytearray(n)
    cur_g = bytearray(n)
    cur_b = bytearray(n)
    filled = bytearray(n)
    for i in range(n):
        if a_b[i] >= 64:
            cur_r[i] = r_b[i]
            cur_g[i] = g_b[i]
            cur_b[i] = b_b[i]
            filled[i] = 255

    # Progressive pull-push Gaussian bleed outward from solid leaf edges
    for rad in (1.5, 3.0, 6.0, 12.0, 24.0):
        img_r = Image.frombytes("L", (w, h), bytes(cur_r)).filter(ImageFilter.GaussianBlur(rad))
        img_g = Image.frombytes("L", (w, h), bytes(cur_g)).filter(ImageFilter.GaussianBlur(rad))
        img_b = Image.frombytes("L", (w, h), bytes(cur_b)).filter(ImageFilter.GaussianBlur(rad))
        img_w = Image.frombytes("L", (w, h), bytes(filled)).filter(ImageFilter.GaussianBlur(rad))
        br, bg, bb, bw = img_r.tobytes(), img_g.tobytes(), img_b.tobytes(), img_w.tobytes()
        for i in range(n):
            if filled[i] == 0:
                wt = bw[i]
                if wt >= 4:
                    inv = 255.0 / wt
                    rv = int(br[i] * inv)
                    gv = int(bg[i] * inv)
                    bv = int(bb[i] * inv)
                    cur_r[i] = 255 if rv > 255 else rv
                    cur_g[i] = 255 if gv > 255 else gv
                    cur_b[i] = 255 if bv > 255 else bv
                    filled[i] = 255

    fr, fg, fb = fallback_rgb
    for i in range(n):
        if filled[i] == 0:
            cur_r[i] = fr
            cur_g[i] = fg
            cur_b[i] = fb

    # Preserve original solid RGB where alpha >= 180 and smoothly blend edge pixels into dilated RGB
    out_r = bytearray(n)
    out_g = bytearray(n)
    out_b = bytearray(n)
    for i in range(n):
        av = a_b[i]
        if av >= 180:
            out_r[i] = r_b[i]
            out_g[i] = g_b[i]
            out_b[i] = b_b[i]
        elif av <= 64:
            out_r[i] = cur_r[i]
            out_g[i] = cur_g[i]
            out_b[i] = cur_b[i]
        else:
            t = (av - 64.0) / 116.0
            out_r[i] = int(r_b[i] * t + cur_r[i] * (1.0 - t))
            out_g[i] = int(g_b[i] * t + cur_g[i] * (1.0 - t))
            out_b[i] = int(b_b[i] * t + cur_b[i] * (1.0 - t))

    return Image.merge(
        "RGBA",
        (
            Image.frombytes("L", (w, h), bytes(out_r)),
            Image.frombytes("L", (w, h), bytes(out_g)),
            Image.frombytes("L", (w, h), bytes(out_b)),
            a_ch,
        ),
    )


def _clamp_rgb(r, g, b):
    return (
        0 if r < 0 else (255 if r > 255 else int(round(r))),
        0 if g < 0 else (255 if g > 255 else int(round(g))),
        0 if b < 0 else (255 if b > 255 else int(round(b))),
    )


def _shift_rgb(rgb, dr, dg, db):
    return _clamp_rgb(rgb[0] + dr, rgb[1] + dg, rgb[2] + db)


def _apply_leaf_micro_grain(rgba_img, seed=42, strength=9.0):
    """Subtle organic mottled tonal variation inside opaque foliage pixels so leaves feel tactile."""
    rng = random.Random(seed)
    w, h = rgba_img.size
    gw, gh = max(16, w // 4), max(16, h // 4)
    coarse = Image.frombytes("L", (gw, gh), bytes(rng.randint(96, 160) for _ in range(gw * gh)))
    grain = coarse.resize((w, h), Image.BICUBIC).tobytes()
    r_ch, g_ch, b_ch, a_ch = rgba_img.split()
    rb, gb, bb, ab = r_ch.tobytes(), g_ch.tobytes(), b_ch.tobytes(), a_ch.tobytes()
    n = w * h
    nr, ng, nb = bytearray(n), bytearray(n), bytearray(n)
    scale = strength / 32.0
    for i in range(n):
        if ab[i] > 16:
            d = (grain[i] - 128) * scale
            rv = int(rb[i] + d * 0.9)
            gv = int(gb[i] + d * 1.1)
            bv = int(bb[i] + d * 0.65)
            nr[i] = 0 if rv < 0 else (255 if rv > 255 else rv)
            ng[i] = 0 if gv < 0 else (255 if gv > 255 else gv)
            nb[i] = 0 if bv < 0 else (255 if bv > 255 else bv)
        else:
            nr[i], ng[i], nb[i] = rb[i], gb[i], bb[i]
    return Image.merge(
        "RGBA",
        (
            Image.frombytes("L", (w, h), bytes(nr)),
            Image.frombytes("L", (w, h), bytes(ng)),
            Image.frombytes("L", (w, h), bytes(nb)),
            a_ch,
        ),
    )


def _draw_tapered_twig(draw, pts, w0, w1, color, highlight=None):
    """Draw a smoothly tapered organic woody twig polyline."""
    segs = len(pts) - 1
    if segs <= 0:
        return
    for i in range(segs):
        t0 = i / segs
        t1 = (i + 1) / segs
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        dx, dy = x1 - x0, y1 - y0
        ln = math.hypot(dx, dy) + 1e-6
        nx, ny = -dy / ln, dx / ln
        r0 = 0.5 * (w0 * (1.0 - t0) + w1 * t0)
        r1 = 0.5 * (w0 * (1.0 - t1) + w1 * t1)
        poly = [
            (x0 + nx * r0, y0 + ny * r0),
            (x1 + nx * r1, y1 + ny * r1),
            (x1 - nx * r1, y1 - ny * r1),
            (x0 - nx * r0, y0 - ny * r0),
        ]
        draw.polygon(poly, fill=color)
        if highlight and r0 > 2.2:
            hpoly = [
                (x0 + nx * r0 * 0.6, y0 + ny * r0 * 0.6),
                (x1 + nx * r1 * 0.6, y1 + ny * r1 * 0.6),
                (x1 + nx * r1 * 0.05, y1 + ny * r1 * 0.05),
                (x0 + nx * r0 * 0.05, y0 + ny * r0 * 0.05),
            ]
            draw.polygon(hpoly, fill=highlight)


def _draw_serrated_broadleaf(draw, cx, cy, length, width, angle, base_rgb, curl=0.08, lobes=3):
    """
    Draw a layered, serrated/lobed plane-oak leaf using strictly alpha=255 fills
    (avoids Pillow ImageDraw RGBA alpha-overwrite holes!) with sunlit fold, tip warmth, midrib & veins.
    """
    ca, sa = math.cos(angle), math.sin(angle)

    def to_xy(u, v):
        lx = u * length
        ly = v * width * 0.5 + curl * length * (u * u - u * 0.3)
        return (cx + lx * ca - ly * sa, cy + lx * sa + ly * ca)

    steps = 22
    left_pts = []
    right_pts = []
    for k in range(steps + 1):
        u = k / steps
        env = math.sin(math.pi * (u ** 0.78)) * (1.0 - 0.14 * u)
        if lobes >= 3:
            lobe_mod = 1.0 + 0.16 * math.sin(u * math.pi * lobes) * math.sin(math.pi * u)
        else:
            lobe_mod = 1.0
        tooth = 1.0 + (0.08 if (k % 2 == 1 and 2 <= k <= steps - 2) else 0.0)
        hw = env * lobe_mod * tooth
        left_pts.append(to_xy(u, -hw))
        right_pts.append(to_xy(u, hw))

    full_poly = left_pts + list(reversed(right_pts))
    mid_spine = [to_xy(k / steps, 0.0) for k in range(steps + 1)]

    # 1. Shaded right half-blade (strictly alpha=255!)
    dark_rgb = _shift_rgb(base_rgb, -14, -16, -8)
    draw.polygon(full_poly, fill=dark_rgb + (255,))

    # 2. Sunlit left half-blade (folded across midrib)
    lit_rgb = _shift_rgb(base_rgb, 14, 18, 6)
    draw.polygon(left_pts + list(reversed(mid_spine)), fill=lit_rgb + (255,))

    # 3. Warm sunlit distal tip (blended solidly at alpha=255 for both sides!)
    t_idx = int(steps * 0.54)
    tip_lit = _shift_rgb(base_rgb, 24, 28, 9)
    tip_sh = _shift_rgb(base_rgb, 4, 8, 1)
    draw.polygon(left_pts[t_idx:] + list(reversed(mid_spine[t_idx:])), fill=tip_lit + (255,))
    draw.polygon(mid_spine[t_idx:] + list(reversed(right_pts[t_idx:])), fill=tip_sh + (255,))

    # 4. Slightly darker shaded leaf base near petiole (alpha=255)
    b_idx = int(steps * 0.28)
    draw.polygon(left_pts[: b_idx + 1] + list(reversed(mid_spine[: b_idx + 1])), fill=_shift_rgb(base_rgb, -4, -4, -3) + (255,))
    draw.polygon(mid_spine[: b_idx + 1] + list(reversed(right_pts[: b_idx + 1])), fill=_shift_rgb(base_rgb, -22, -24, -12) + (255,))

    # 5. Crisp central midrib + gracefully curved lateral veins (alpha=255)
    vein_hi = _shift_rgb(base_rgb, 34, 42, 16) + (255,)
    vein_mid = _shift_rgb(base_rgb, 22, 28, 10) + (255,)
    for k in range(steps - 1):
        w_rib = max(1, int(round(3.6 * (1.0 - 0.72 * k / steps))))
        draw.line([mid_spine[k], mid_spine[k + 1]], fill=vein_hi, width=w_rib)
    for v_idx in (4, 8, 12, 16):
        u0 = v_idx / steps
        p0 = to_xy(u0, 0.0)
        p_l = left_pts[min(steps - 1, v_idx + 2)]
        p_r = right_pts[min(steps - 1, v_idx + 2)]
        pl_mid = (p0[0] * 0.28 + p_l[0] * 0.72, p0[1] * 0.28 + p_l[1] * 0.72)
        pr_mid = (p0[0] * 0.28 + p_r[0] * 0.72, p0[1] * 0.28 + p_r[1] * 0.72)
        draw.line([p0, pl_mid], fill=vein_hi, width=2)
        draw.line([p0, pr_mid], fill=vein_mid, width=2)


def generate_broadleaf_cluster():
    """512x512 RGBA lush broadleaf (plane/oak/fig) botanical cluster with twigs, veins & dilated edges."""
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(101)

    # Branching woody twigs radiating from lower-center
    twig_col = (74, 58, 42, 255)
    twig_hi = (104, 86, 62, 255)
    twigs = [
        [(512, 860), (508, 650), (502, 430), (518, 225)],
        [(508, 690), (385, 590), (265, 520), (165, 470)],
        [(506, 665), (635, 575), (755, 505), (855, 445)],
        [(502, 505), (360, 385), (235, 285)],
        [(504, 485), (655, 365), (785, 265)],
        [(510, 745), (365, 725), (235, 690)],
        [(512, 745), (670, 720), (795, 685)],
    ]
    for pts in twigs:
        _draw_tapered_twig(draw, pts, 15.0, 4.0, twig_col, twig_hi)

    # 4 depth layers: deep shaded interior -> rich mid crown -> vibrant outer -> sunlit crown tips (zero center donut hole!)
    layers = [
        (14, 15, 210, (165, 225), [(38, 76, 30), (44, 86, 34), (50, 92, 38)]),
        (16, 95, 310, (155, 215), [(56, 108, 42), (66, 118, 46), (74, 128, 50)]),
        (14, 45, 330, (140, 195), [(76, 132, 50), (88, 144, 56), (96, 152, 60)]),
        (10, 20, 315, (125, 175), [(102, 158, 62), (114, 166, 66), (124, 168, 64)]),
    ]
    for l_idx, (count, rmin, rmax, (l0, l1), pal) in enumerate(layers):
        for k in range(count):
            ang = (k / count) * 2.0 * math.pi + l_idx * 0.55 + rng.uniform(-0.28, 0.28)
            dist = rng.uniform(rmin, rmax)
            cx = 512 + math.cos(ang) * dist * 0.92
            cy = 516 + math.sin(ang) * dist * 0.88
            leaf_len = rng.uniform(l0, l1)
            leaf_w = leaf_len * rng.uniform(0.58, 0.74)
            leaf_ang = ang + rng.uniform(-0.62, 0.62)
            tip_x = cx + math.cos(leaf_ang) * leaf_len
            tip_y = cy + math.sin(leaf_ang) * leaf_len
            if tip_x < 46 or tip_x > S - 46 or tip_y < 46 or tip_y > S - 46:
                leaf_len *= 0.76
                leaf_w *= 0.76
            col = _shift_rgb(rng.choice(pal), rng.randint(-6, 6), rng.randint(-8, 8), rng.randint(-4, 4))
            _draw_serrated_broadleaf(
                draw, cx, cy, leaf_len, leaf_w, leaf_ang, col, curl=rng.uniform(-0.10, 0.10), lobes=3
            )

    im = _apply_leaf_micro_grain(im, seed=101, strength=10.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(66, 114, 46))


def _draw_needle_rosette(draw, cx, cy, base_angle, count, len_min, len_max, palette, rng, spread=2.5, width=3.2):
    """Draw a feathery radiating whorl/fan of crisp tapered conifer needles (strictly alpha=255)."""
    for _ in range(count):
        a = base_angle + rng.uniform(-spread * 0.5, spread * 0.5)
        ln = rng.uniform(len_min, len_max)
        col = _shift_rgb(rng.choice(palette), rng.randint(-6, 6), rng.randint(-7, 7), rng.randint(-5, 5))
        ca, sa = math.cos(a), math.sin(a)
        nx, ny = -sa, ca
        w0 = width * 0.55
        p0 = (cx + nx * w0, cy + ny * w0)
        p1 = (cx - nx * w0, cy - ny * w0)
        tip = (cx + ca * ln, cy + sa * ln + ln * 0.08)
        draw.polygon([p0, tip, p1], fill=col + (255,))


def generate_cedar_bough():
    """512x512 RGBA Himalayan deodar cedar sweeping feathery blue-green needle spray."""
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(202)

    # Gracefully arched central cedar bough + forward-swept (35-55 deg) feathery side shoots
    branch_col = (70, 52, 38, 255)
    main_pts = [(110, 535), (300, 485), (510, 470), (725, 495), (905, 555)]
    _draw_tapered_twig(draw, main_pts, 16.0, 4.0, branch_col, (94, 72, 52, 255))

    shoots = [
        # Upper forward-sweeping shoots fanning gracefully right & up
        [(185, 514), (295, 385), (415, 290)],
        [(285, 490), (420, 355), (560, 255)],
        [(415, 475), (565, 345), (710, 265)],
        [(555, 474), (695, 370), (835, 315)],
        [(690, 490), (805, 420), (895, 385)],
        # Lower forward-sweeping drooping shoots fanning gracefully right & down
        [(195, 516), (290, 625), (395, 725)],
        [(310, 488), (435, 615), (565, 745)],
        [(445, 476), (575, 615), (705, 740)],
        [(590, 480), (715, 600), (835, 705)],
        [(715, 496), (815, 585), (895, 650)],
        # Short inner feather-filler sprays near stem base
        [(165, 520), (245, 435), (325, 375)],
        [(165, 522), (245, 585), (320, 645)],
    ]
    for spts in shoots:
        _draw_tapered_twig(draw, spts, 8.5, 2.5, branch_col)

    dark_pal = [(24, 58, 36), (32, 70, 42), (38, 78, 46)]
    mid_pal = [(46, 96, 54), (56, 110, 62), (64, 120, 68)]
    lit_pal = [(78, 136, 74), (92, 150, 82), (104, 160, 88)]

    all_paths = [main_pts] + shoots
    # 3 lush feathery needle layers swept organically along branch direction (zero comb teeth!)
    for pal, n_cnt, l0, l1, w in [
        (dark_pal, 26, 46, 88, 4.6),
        (mid_pal, 24, 36, 74, 3.9),
        (lit_pal, 18, 26, 58, 3.2),
    ]:
        for path in all_paths:
            for seg in range(len(path) - 1):
                x0, y0 = path[seg]
                x1, y1 = path[seg + 1]
                ang = math.atan2(y1 - y0, x1 - x0)
                steps = 5 if path is main_pts else 4
                for st in range(steps):
                    t = (st + rng.uniform(0.1, 0.9)) / steps
                    px = x0 + (x1 - x0) * t + rng.uniform(-18, 18)
                    py = y0 + (y1 - y0) * t + rng.uniform(-18, 18)
                    _draw_needle_rosette(draw, px, py, ang, n_cnt, l0, l1, pal, rng, spread=3.2, width=w)
            tx, ty = path[-1]
            ang = math.atan2(path[-1][1] - path[-2][1], path[-1][0] - path[-2][0])
            _draw_needle_rosette(draw, tx, ty, ang, n_cnt, l0 * 0.82, l1 * 0.88, pal, rng, spread=2.6, width=w)

    im = _apply_leaf_micro_grain(im, seed=202, strength=7.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(54, 106, 62))


def generate_pine_needle():
    """512x512 RGBA lush Scots/Colchis pine radiating needle cluster on reddish-brown woody stems."""
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(303)

    # Reddish-brown Scots pine woody branchlets
    stem_dark = (108, 66, 42, 255)
    stem_lit = (142, 92, 60, 255)
    branches = [
        [(512, 875), (512, 650), (510, 440), (515, 245)],
        [(512, 660), (390, 540), (265, 445)],
        [(512, 650), (635, 535), (760, 440)],
        [(510, 520), (370, 385), (275, 275)],
        [(510, 510), (655, 380), (750, 270)],
        [(512, 745), (360, 695), (235, 635)],
        [(512, 745), (665, 695), (790, 630)],
    ]
    for bpts in branches:
        _draw_tapered_twig(draw, bpts, 18.0, 5.5, stem_dark, stem_lit)

    # 17 overlapping shoot hubs filling core, mid-crown, and tips so pine canopy reads as lush & spiky!
    hubs = [
        (512, 485),
        (430, 420),
        (595, 420),
        (450, 565),
        (575, 565),
        (512, 330),
        (355, 360),
        (670, 355),
        (285, 465),
        (740, 465),
        (335, 595),
        (690, 595),
        (415, 255),
        (615, 250),
        (512, 225),
        (275, 625),
        (750, 625),
    ]

    dark_pal = [(26, 60, 26), (34, 72, 32), (42, 82, 36)]
    mid_pal = [(52, 98, 42), (62, 112, 46), (72, 122, 50)]
    lit_pal = [(86, 138, 58), (102, 152, 66), (114, 160, 70)]

    for pal, n_cnt, l0, l1, w in [
        (dark_pal, 34, 95, 168, 4.8),
        (mid_pal, 30, 82, 152, 4.0),
        (lit_pal, 20, 66, 128, 3.3),
    ]:
        for hx, hy in hubs:
            for _ in range(n_cnt):
                ang = rng.uniform(0.0, 2.0 * math.pi)
                ln = rng.uniform(l0, l1)
                ox = hx + rng.uniform(-22, 22)
                oy = hy + rng.uniform(-22, 22)
                tx = ox + math.cos(ang) * ln
                ty = oy + math.sin(ang) * ln
                if tx < 42 or tx > S - 42 or ty < 42 or ty > S - 42:
                    ln *= 0.70
                    tx = ox + math.cos(ang) * ln
                    ty = oy + math.sin(ang) * ln
                bend = rng.uniform(-12, 12)
                mx = (ox + tx) * 0.5 - math.sin(ang) * bend
                my = (oy + ty) * 0.5 + math.cos(ang) * bend
                col = _shift_rgb(rng.choice(pal), rng.randint(-6, 6), rng.randint(-7, 7), rng.randint(-4, 4))
                nx, ny = -math.sin(ang), math.cos(ang)
                r0 = w * 0.52
                r1 = w * 0.28
                draw.polygon(
                    [
                        (ox + nx * r0, oy + ny * r0),
                        (mx + nx * r1, my + ny * r1),
                        (tx, ty),
                        (mx - nx * r1, my - ny * r1),
                        (ox - nx * r0, oy - ny * r0),
                    ],
                    fill=col + (255,),
                )

    for hx, hy in hubs[:9]:
        draw.ellipse([hx - 8, hy - 8, hx + 8, hy + 8], fill=(128, 80, 50, 255))

    im = _apply_leaf_micro_grain(im, seed=303, strength=8.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(60, 106, 46))


def _draw_cypress_sprig(draw, bx, by, length, angle, base_rgb, rng):
    """Draw a dense feathered Italian cypress ascending scale-leaf sprig (strictly alpha=255)."""
    ca, sa = math.cos(angle), math.sin(angle)
    tx, ty = bx + ca * length, by + sa * length
    draw.line([(bx, by), (tx, ty)], fill=base_rgb + (255,), width=7)
    pairs = 7
    for i in range(1, pairs + 1):
        t = i / (pairs + 0.5)
        px = bx + ca * length * t
        py = by + sa * length * t
        s_len = length * (0.46 * (1.0 - 0.58 * t))
        w = max(4.0, s_len * 0.34)
        for side in (-1.0, 1.0):
            sa_ang = angle + side * rng.uniform(0.28, 0.52)
            sca, ssa = math.cos(sa_ang), math.sin(sa_ang)
            snx, sny = -ssa, sca
            tip = (px + sca * s_len, py + ssa * s_len)
            col = _shift_rgb(base_rgb, int(t * 14), int(t * 18), int(t * 6))
            draw.polygon(
                [
                    (px + snx * w * 0.48, py + sny * w * 0.48),
                    tip,
                    (px - snx * w * 0.48, py - sny * w * 0.48),
                ],
                fill=col + (255,),
            )


def generate_cypress_frond():
    """512x512 RGBA dense upward-tufted Italian cypress scale-leaf plume."""
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(404)

    stem_col = (64, 52, 38, 255)
    for sx, sy, ex, ey in [
        (512, 930, 512, 130),
        (465, 860, 355, 340),
        (560, 860, 670, 340),
        (490, 720, 415, 220),
        (535, 720, 610, 220),
    ]:
        _draw_tapered_twig(draw, [(sx, sy), ((sx + ex) * 0.5, (sy + ey) * 0.5), (ex, ey)], 11.0, 2.5, stem_col)

    # Dense layered scale-leaf sprays forming a rich solid-core feathered cypress flame silhouette
    layers = [
        (115, [(22, 54, 32), (28, 64, 38), (34, 72, 42)], (96, 165)),
        (105, [(38, 84, 46), (46, 96, 52), (54, 106, 56)], (82, 145)),
        (78, [(62, 116, 60), (74, 128, 66), (86, 140, 72)], (66, 120)),
    ]
    for count, pal, (l0, l1) in layers:
        for _ in range(count):
            y = rng.uniform(165, 875)
            yn = (y - 105.0) / 815.0
            max_half_w = 285.0 * math.sin(math.pi * (yn ** 0.72)) + 34.0
            # Bias slightly denser toward core so zero vertical gaps open inside the plume
            rx_bias = rng.uniform(-1.0, 1.0)
            x = 512.0 + math.copysign(abs(rx_bias) ** 0.85, rx_bias) * max_half_w
            outward = (x - 512.0) / 360.0
            ang = -math.pi * 0.5 + outward * 0.44 + rng.uniform(-0.20, 0.20)
            ln = rng.uniform(l0, l1) * (0.65 + 0.45 * math.sin(math.pi * yn))
            col = _shift_rgb(rng.choice(pal), rng.randint(-5, 5), rng.randint(-6, 6), rng.randint(-4, 4))
            _draw_cypress_sprig(draw, x, y, ln, ang, col, rng)

    im = _apply_leaf_micro_grain(im, seed=404, strength=8.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(46, 92, 52))


def generate_palm_frond():
    """
    512x512 RGBA Chinese windmill fan palm (Trachycarpus fortunei) frond.
    Petiole anchored cleanly at bottom-center (x=0.5, y=1.0) with 30 radiating pleated V-ribbed leaflets.
    Strictly alpha=255 across all blades & tips for razor-sharp alphaTest silhouettes.
    """
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(505)

    cx, cy = 512.0, 685.0
    _draw_tapered_twig(
        draw,
        [(512, 1024), (512, 855), (512, 685)],
        38.0,
        28.0,
        (96, 108, 56, 255),
        (134, 146, 78, 255),
    )
    for py in range(720, 1010, 28):
        for side in (-1, 1):
            draw.polygon(
                [(512 + side * 16, py), (512 + side * 24, py - 8), (512 + side * 16, py - 12)],
                fill=(116, 98, 54, 255),
            )

    num_leaflets = 30
    angles = []
    for i in range(num_leaflets):
        t = i / (num_leaflets - 1)
        deg = -108.0 + t * 216.0
        ang = math.radians(-90.0 + deg)
        edge_f = abs(t - 0.5) * 2.0
        base_len = 595.0 * (1.0 - 0.24 * (edge_f ** 1.45)) + rng.uniform(-16, 16)
        ca, sa = math.cos(ang), math.sin(ang)
        max_x = (474.0 / abs(ca)) if abs(ca) > 0.05 else 9999.0
        max_y = ((cy - 42.0) / abs(sa)) if sa < -0.05 else ((S - 54.0 - cy) / abs(sa) if sa > 0.05 else 9999.0)
        ln = min(base_len, max_x, max_y)
        angles.append((i, ang, ln, edge_f))

    web_pts = [(cx, cy)]
    for _, ang, ln, _ in angles:
        r_web = ln * 0.30
        web_pts.append((cx + math.cos(ang) * r_web, cy + math.sin(ang) * r_web))
    draw.polygon(web_pts, fill=(58, 114, 46, 255))

    for idx, ang, ln, edge_f in angles:
        ca, sa = math.cos(ang), math.sin(ang)
        nx, ny = -sa, ca
        droop = 0.07 * edge_f * (1.0 if ang > -math.pi * 0.5 else -1.0)
        max_hw = 17.5 * (1.0 - 0.22 * edge_f)

        left_edge = []
        right_edge = []
        mid_keel = []
        steps = 16
        for k in range(steps + 1):
            u = k / steps
            if u < 0.25:
                hw = max_hw * (0.48 + 2.08 * u)
            else:
                hw = max_hw * ((1.0 - (u - 0.25) / 0.75) ** 0.78)
            lx = u * ln
            ly = droop * ln * (u * u)
            mx = cx + lx * ca - ly * sa
            my = cy + lx * sa + ly * ca
            mid_keel.append((mx, my))
            left_edge.append((mx + nx * hw, my + ny * hw))
            right_edge.append((mx - nx * hw, my - ny * hw))

        hue_j = rng.randint(-6, 7)
        sh_col = _clamp_rgb(44 + hue_j, 92 + hue_j, 38 + hue_j // 2) + (255,)
        lit_col = _clamp_rgb(76 + hue_j, 134 + hue_j, 56 + hue_j // 2) + (255,)
        tip_sh = _clamp_rgb(66 + hue_j, 118 + hue_j, 48 + hue_j // 2) + (255,)
        tip_lit = _clamp_rgb(98 + hue_j, 154 + hue_j, 66) + (255,)
        rib_col = _clamp_rgb(132 + hue_j, 178 + hue_j, 84) + (255,)

        # Shaded left pleat + sunlit right pleat + solid sunlit tips (all alpha=255!)
        draw.polygon(left_edge + list(reversed(mid_keel)), fill=sh_col)
        draw.polygon(mid_keel + list(reversed(right_edge)), fill=lit_col)
        draw.polygon(left_edge[10:] + list(reversed(mid_keel[10:])), fill=tip_sh)
        draw.polygon(mid_keel[10:] + list(reversed(right_edge[10:])), fill=tip_lit)
        for k in range(steps - 1):
            rw = max(1, int(round(3.4 * (1.0 - 0.7 * k / steps))))
            draw.line([mid_keel[k], mid_keel[k + 1]], fill=rib_col, width=rw)

    draw.ellipse([cx - 32, cy - 26, cx + 32, cy + 28], fill=(116, 94, 52, 255))
    for _ in range(28):
        fa = rng.uniform(-math.pi, 0.2)
        fl = rng.uniform(22, 52)
        draw.line(
            [(cx + rng.uniform(-12, 12), cy + rng.uniform(-8, 12)), (cx + math.cos(fa) * fl, cy + math.sin(fa) * fl)],
            fill=(146, 120, 72, 255),
            width=2,
        )

    im = _apply_leaf_micro_grain(im, seed=505, strength=8.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(64, 114, 48))


def _draw_ivy_leaf(draw, cx, cy, size, angle, base_rgb):
    """Draw a glossy 3-lobed Colchis ivy leaf with creamy-lime palmate veins (strictly alpha=255!)."""
    ca, sa = math.cos(angle), math.sin(angle)

    def pt(x, y):
        return (cx + (x * ca - y * sa) * size, cy + (x * sa + y * ca) * size)

    raw_outline = [
        (0.0, 0.0),
        (-0.22, -0.26),
        (-0.18, -0.58),
        (0.14, -0.78),
        (0.30, -0.46),
        (0.56, -0.34),
        (1.00, 0.0),
        (0.56, 0.34),
        (0.30, 0.46),
        (0.14, 0.78),
        (-0.18, 0.58),
        (-0.22, 0.26),
    ]
    poly = [pt(x, y) for x, y in raw_outline]
    # Dark glossy base blade (strictly alpha=255)
    draw.polygon(poly, fill=_shift_rgb(base_rgb, -12, -14, -6) + (255,))
    # Sunlit upper half
    lit_poly = [pt(x, y) for x, y in raw_outline[:7]] + [pt(0.0, 0.0)]
    draw.polygon(lit_poly, fill=_shift_rgb(base_rgb, 14, 18, 8) + (255,))
    # Subtle waxy specular highlight patch (solid pre-blended color, alpha=255!)
    hi_poly = [pt(0.14, -0.10), pt(0.54, -0.18), pt(0.42, -0.38), pt(0.08, -0.32)]
    draw.polygon(hi_poly, fill=_shift_rgb(base_rgb, 26, 32, 16) + (255,))
    # Iconic pale creamy-lime palmate 3-way ivy veins (alpha=255)
    vcol = _shift_rgb(base_rgb, 56, 68, 32) + (255,)
    p0 = pt(0.02, 0.0)
    draw.line([p0, pt(0.86, 0.0)], fill=vcol, width=max(2, int(size * 0.032)))
    draw.line([p0, pt(0.14, -0.64)], fill=vcol, width=max(1, int(size * 0.024)))
    draw.line([p0, pt(0.14, 0.64)], fill=vcol, width=max(1, int(size * 0.024)))
    draw.line([pt(0.36, 0.0), pt(0.55, -0.25)], fill=vcol, width=2)
    draw.line([pt(0.36, 0.0), pt(0.55, 0.25)], fill=vcol, width=2)


def generate_ivy_cluster():
    """512x512 RGBA dense trailing Colchis ivy leaf cluster on woody tendrils."""
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(606)

    vine_col = (66, 62, 38, 255)
    vines = [
        [(200, 175), (350, 305), (500, 480), (660, 645), (815, 800)],
        [(805, 185), (665, 325), (505, 510), (345, 685), (210, 825)],
        [(510, 145), (485, 355), (535, 585), (500, 860)],
        [(185, 515), (390, 485), (620, 535), (835, 495)],
    ]
    for vpts in vines:
        _draw_tapered_twig(draw, vpts, 12.0, 5.0, vine_col, (92, 88, 54, 255))

    pal_back = [(24, 60, 26), (32, 72, 32), (38, 82, 36)]
    pal_mid = [(48, 98, 44), (58, 112, 50), (66, 122, 54)]
    pal_front = [(78, 136, 60), (92, 150, 66), (104, 162, 72)]

    # 48 richly overlapping glossy ivy leaves clustered organically along vines (zero floating islands!)
    for pal, cnt, s0, s1 in [
        (pal_back, 18, 115, 165),
        (pal_mid, 17, 98, 145),
        (pal_front, 13, 76, 118),
    ]:
        for _ in range(cnt):
            v = rng.choice(vines)
            seg = rng.randint(0, len(v) - 2)
            t = rng.uniform(0.05, 0.95)
            x = v[seg][0] + (v[seg + 1][0] - v[seg][0]) * t + rng.uniform(-42, 42)
            y = v[seg][1] + (v[seg + 1][1] - v[seg][1]) * t + rng.uniform(-42, 42)
            x = max(145, min(S - 145, x))
            y = max(145, min(S - 145, y))
            sz = rng.uniform(s0, s1)
            ang = rng.uniform(0.0, 2.0 * math.pi)
            col = _shift_rgb(rng.choice(pal), rng.randint(-5, 5), rng.randint(-6, 6), rng.randint(-4, 4))
            _draw_ivy_leaf(draw, x, y, sz, ang, col)

    im = _apply_leaf_micro_grain(im, seed=606, strength=8.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(46, 94, 44))


def generate_wisteria_cluster():
    """512x512 RGBA cascading Georgian lavender wisteria racemes with lush upper green leaflets."""
    S = 1024
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(707)

    _draw_tapered_twig(
        draw,
        [(115, 175), (335, 145), (565, 168), (785, 140), (915, 172)],
        18.0,
        9.0,
        (86, 68, 52, 255),
        (118, 96, 74, 255),
    )

    # Richer top foliage crown of slender pinnate green wisteria leaflets (strictly alpha=255)
    leaf_pal = [(48, 96, 40), (62, 114, 48), (78, 132, 56), (94, 148, 66)]
    for _ in range(38):
        lx = rng.uniform(130, 890)
        ly = rng.uniform(100, 270)
        ang = rng.uniform(-2.6, -0.4) if ly < 175 else rng.uniform(0.3, 2.8)
        _draw_serrated_broadleaf(
            draw,
            lx,
            ly,
            rng.uniform(78, 142),
            rng.uniform(36, 58),
            ang,
            rng.choice(leaf_pal),
            curl=rng.uniform(-0.08, 0.08),
            lobes=0,
        )

    racemes = [
        (210, 205, 510, -28, 72),
        (330, 190, 665, -14, 88),
        (455, 195, 735, 10, 96),
        (560, 200, 710, -8, 92),
        (685, 188, 640, 18, 86),
        (805, 205, 495, 26, 70),
        (510, 240, 600, 16, 82),
    ]
    for rx, ry, rlen, sway, _ in racemes:
        _draw_tapered_twig(
            draw,
            [(rx, ry), (rx + sway * 0.5, ry + rlen * 0.5), (rx + sway, ry + rlen)],
            6.0,
            2.0,
            (92, 118, 68, 255),
        )

    for rx, ry, rlen, sway, mw in racemes:
        num_fl = int(rlen / 12)
        for j in range(num_fl):
            t = j / max(1, num_fl - 1)
            rad = mw * ((1.0 - t) ** 0.72) + 8.0
            cx = rx + sway * (t * t) + rng.uniform(-rad * 0.65, rad * 0.65)
            cy = ry + rlen * t + rng.uniform(-10, 10)
            sz = (18.0 + 18.0 * (1.0 - t)) * rng.uniform(0.82, 1.18)

            c_deep = _clamp_rgb(100 + rng.randint(-12, 12), 74 + rng.randint(-10, 10), 174 + rng.randint(-12, 12))
            draw.ellipse([cx - sz * 0.9, cy - sz * 0.7, cx + sz * 0.9, cy + sz * 0.8], fill=c_deep + (255,))
            c_mid = _clamp_rgb(154 + rng.randint(-12, 14), 124 + rng.randint(-12, 14), 226 + rng.randint(-10, 12))
            draw.ellipse([cx - sz * 0.75, cy - sz * 0.45, cx + sz * 0.85, cy + sz * 0.95], fill=c_mid + (255,))
            if t < 0.85:
                c_hi = _clamp_rgb(202 + rng.randint(-10, 14), 182 + rng.randint(-10, 14), 248)
                draw.ellipse([cx - sz * 0.52, cy - sz * 0.55, cx + sz * 0.52, cy + sz * 0.35], fill=c_hi + (255,))
            else:
                draw.ellipse([cx - sz * 0.45, cy - sz * 0.45, cx + sz * 0.45, cy + sz * 0.65], fill=(122, 92, 186, 255))

    im = _apply_leaf_micro_grain(im, seed=707, strength=7.0)
    out = im.resize((512, 512), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(150, 124, 214))


def generate_grass_tuft():
    """256x256 RGBA organic cluster of curb-edge Colchis grass & dry-ochre weed blades."""
    S = 512
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    rng = random.Random(808)

    green_bases = [(44, 72, 28), (54, 86, 32), (64, 96, 36)]
    green_tips = [(96, 142, 52), (114, 156, 58), (82, 128, 46)]
    dry_tips = [(164, 146, 80), (184, 164, 96), (148, 134, 72)]

    # 56 layered tapered arching blades (including fuller low arching basal blades!)
    for layer in range(3):
        cnt = 19
        for _ in range(cnt):
            bx = rng.uniform(76, S - 76)
            by = S + 4.0
            height = rng.uniform(165, 425) * (0.76 + 0.14 * layer)
            spread = (bx - S * 0.5) / (S * 0.34)
            lean = spread * rng.uniform(65, 155) + rng.uniform(-55, 55)
            w_base = rng.uniform(8.5, 15.5)
            is_dry = rng.random() < 0.25
            c0 = _shift_rgb(rng.choice(green_bases), layer * 8 - 8, layer * 10 - 10, layer * 4 - 4)
            c1 = _shift_rgb(rng.choice(dry_tips if is_dry else green_tips), rng.randint(-8, 8), rng.randint(-8, 8), rng.randint(-5, 5))

            segs = 10
            prev_l, prev_r = None, None
            for k in range(segs + 1):
                u = k / segs
                px = bx + lean * (u ** 1.55)
                py = by - height * u + abs(lean) * 0.15 * (u ** 2.6)
                px = max(16.0, min(S - 16.0, px))
                py = max(22.0, min(S + 4.0, py))
                hw = w_base * 0.5 * ((1.0 - u) ** 0.85)
                cur_l = (px - hw, py)
                cur_r = (px + hw, py)
                if prev_l is not None:
                    t_c = u
                    col = _clamp_rgb(
                        c0[0] * (1.0 - t_c) + c1[0] * t_c,
                        c0[1] * (1.0 - t_c) + c1[1] * t_c,
                        c0[2] * (1.0 - t_c) + c1[2] * t_c,
                    )
                    draw.polygon([prev_l, cur_l, cur_r, prev_r], fill=col + (255,))
                prev_l, prev_r = cur_l, cur_r

    # 3 delicate feathery meadow-grass spikelets
    for sx, lean, h in [(185, -52, 390), (275, 18, 430), (335, 58, 365)]:
        pts = [(sx + lean * (u ** 1.6), S - h * u) for u in (0.0, 0.35, 0.7, 1.0)]
        _draw_tapered_twig(draw, pts, 4.0, 1.4, (116, 126, 64, 255))
        tx, ty = pts[-1]
        for k in range(10):
            oy = ty + k * 7.5
            ox = tx - lean * 0.03 * k
            for side in (-1, 1):
                draw.polygon(
                    [(ox, oy), (ox + side * (7 + (k % 3) * 2), oy - 6), (ox + side * 2, oy + 3)],
                    fill=(172, 160, 98, 255),
                )

    im = _apply_leaf_micro_grain(im, seed=808, strength=7.0)
    out = im.resize((256, 256), Image.LANCZOS)
    return dilate_rgba_edges(out, fallback_rgb=(82, 118, 46))


def _periodic_octave_noise(w, h, gx, gy, seed):
    """Fast 100% seamless periodic value noise octave upscaled cleanly via wrapped bicubic."""
    rng = random.Random(seed)
    grid = Image.frombytes("L", (gx, gy), bytes(rng.randint(0, 255) for _ in range(gx * gy)))
    # Pad by 2 cells periodically before bicubic resize so edges wrap with zero discontinuity
    pad = 2
    padded = Image.new("L", (gx + 2 * pad, gy + 2 * pad))
    for dy in range(-pad, gy + pad):
        for dx in range(-pad, gx + pad):
            padded.putpixel((dx + pad, dy + pad), grid.getpixel((dx % gx, dy % gy)))
    scale_x = w / gx
    scale_y = h / gy
    big = padded.resize((int(round((gx + 2 * pad) * scale_x)), int(round((gy + 2 * pad) * scale_y))), Image.BICUBIC)
    ox = int(round(pad * scale_x))
    oy = int(round(pad * scale_y))
    return big.crop((ox, oy, ox + w, oy + h))


def _combine_bark_layers(size, octaves, seed_base):
    """Blend multiple periodic anisotropic noise octaves into a [0..1] float list."""
    acc = [0.0] * (size * size)
    wt_sum = 0.0
    for idx, (gx, gy, wt) in enumerate(octaves):
        b = _periodic_octave_noise(size, size, gx, gy, seed_base + idx * 31).tobytes()
        for i, v in enumerate(b):
            acc[i] += v * wt
        wt_sum += wt * 255.0
    inv = 1.0 / wt_sum
    return [v * inv for v in acc]


def generate_bark_deciduous(size=512):
    """Seamless 512x512 Caucasian plane/oak vertical-fissured weathered bark + Scharr normal map."""
    # Domain warp horizontally so vertical fissures braid organically
    warp = _combine_bark_layers(size, [(6, 4, 1.0), (12, 8, 0.5)], seed_base=1100)
    raw_ridge = _combine_bark_layers(
        size,
        [(18, 4, 1.0), (36, 8, 0.72), (72, 16, 0.42), (144, 48, 0.22), (256, 128, 0.12)],
        seed_base=1200,
    )
    flake = _combine_bark_layers(size, [(8, 6, 1.0), (16, 12, 0.6)], seed_base=1300)
    moss = _combine_bark_layers(size, [(10, 10, 1.0), (24, 24, 0.5)], seed_base=1400)

    rgb = bytearray(size * size * 3)
    hmap = bytearray(size * size)
    for y in range(size):
        row = y * size
        for x in range(size):
            i = row + x
            wx = int(round(x + (warp[i] - 0.5) * 34.0)) % size
            v = raw_ridge[row + wx]
            # Sharp anastomosing vertical bark fissures via ridge shaping
            fissure = 1.0 - abs(v * 2.0 - 1.0)
            ridge_h = max(0.0, min(1.0, (fissure ** 1.65) * 1.24 - 0.14))
            fl = flake[i]
            # Base weathered grey-brown Caucasian plane/oak palette
            if ridge_h < 0.30:
                t = ridge_h / 0.30
                r = 32 + 44 * t
                g = 28 + 38 * t
                b = 24 + 32 * t
                # Subtle Colchis olive-moss hint inside damp deep furrows
                if moss[i] > 0.56:
                    mt = (moss[i] - 0.56) / 0.44 * (1.0 - t) * 0.58
                    r = r * (1.0 - mt) + 60 * mt
                    g = g * (1.0 - mt) + 78 * mt
                    b = b * (1.0 - mt) + 42 * mt
            else:
                t = (ridge_h - 0.30) / 0.70
                r = 76 + 56 * t
                g = 66 + 50 * t
                b = 56 + 42 * t
                # Characteristic pale sycamore/plane flaking patches on high plates
                if fl > 0.62:
                    ft = (fl - 0.62) / 0.38 * t
                    r += 28 * ft
                    g += 25 * ft
                    b += 19 * ft
            o = i * 3
            rgb[o], rgb[o + 1], rgb[o + 2] = _clamp_rgb(r, g, b)
            hmap[i] = int(max(0, min(255, round(ridge_h * 255.0))))

    albedo = Image.frombytes("RGB", (size, size), bytes(rgb))
    height_img = Image.frombytes("L", (size, size), bytes(hmap))
    normal = derive_normal_map(
        height_img, strength=4.2, fine_blur=0.5, coarse_blur=2.0, wrap_x=True, wrap_y=True
    )
    return albedo, normal


def generate_bark_pine(size=512):
    """Seamless 512x512 Scots/Colchis pine scaly reddish-cinnamon bark + Scharr normal map."""
    warp = _combine_bark_layers(size, [(5, 3, 1.0), (10, 6, 0.45)], seed_base=2100)
    plates = _combine_bark_layers(
        size,
        [(16, 5, 1.0), (32, 10, 0.75), (64, 24, 0.40), (160, 80, 0.20)],
        seed_base=2200,
    )
    hcracks = _combine_bark_layers(size, [(6, 20, 1.0), (14, 42, 0.55)], seed_base=2300)
    warmth = _combine_bark_layers(size, [(10, 8, 1.0), (20, 16, 0.5)], seed_base=2400)

    rgb = bytearray(size * size * 3)
    hmap = bytearray(size * size)
    for y in range(size):
        row = y * size
        for x in range(size):
            i = row + x
            wx = int(round(x + (warp[i] - 0.5) * 26.0)) % size
            v = plates[row + wx]
            hc = hcracks[i]
            # Vertical deep crevices + occasional horizontal scaly plate breaks
            vert = 1.0 - abs(v * 2.0 - 1.0)
            horiz_cut = 1.0 if hc > 0.26 else (hc / 0.26)
            plate_h = max(0.0, min(1.0, (vert ** 1.55) * 1.18 * (0.72 + 0.28 * horiz_cut) - 0.10))
            w_shift = (warmth[i] - 0.5) * 28.0

            if plate_h < 0.30:
                t = plate_h / 0.30
                r = 30 + 60 * t
                g = 20 + 38 * t
                b = 15 + 26 * t
            else:
                t = (plate_h - 0.30) / 0.70
                # Authentic warm reddish-cinnamon Scots pine bark plates
                r = 90 + 68 * t + w_shift
                g = 58 + 46 * t + w_shift * 0.55
                b = 41 + 31 * t + w_shift * 0.35
            o = i * 3
            rgb[o], rgb[o + 1], rgb[o + 2] = _clamp_rgb(r, g, b)
            hmap[i] = int(max(0, min(255, round(plate_h * 255.0))))

    albedo = Image.frombytes("RGB", (size, size), bytes(rgb))
    height_img = Image.frombytes("L", (size, size), bytes(hmap))
    normal = derive_normal_map(
        height_img, strength=4.3, fine_blur=0.5, coarse_blur=2.1, wrap_x=True, wrap_y=True
    )
    return albedo, normal


def generate_bark_palm(size=512):
    """Seamless 512x512 Chinese windmill fan palm shaggy horizontal-ringed fibrous bark + normal map."""
    ring_warp = _combine_bark_layers(size, [(5, 5, 1.0), (12, 10, 0.5)], seed_base=3100)
    # Organic coarse horizontal leaf-scar rings + irregular tangled fibrous strands (zero geometric grid!)
    h_bands = _combine_bark_layers(
        size,
        [(4, 14, 1.0), (8, 28, 0.65), (18, 48, 0.35)],
        seed_base=3150,
    )
    shag_fibers = _combine_bark_layers(
        size,
        [(36, 12, 0.8), (72, 24, 0.65), (144, 48, 0.45), (256, 128, 0.25)],
        seed_base=3200,
    )
    cross_fibers = _combine_bark_layers(
        size,
        [(16, 42, 0.7), (40, 88, 0.5), (96, 160, 0.3)],
        seed_base=3300,
    )

    rgb = bytearray(size * size * 3)
    hmap = bytearray(size * size)
    two_pi = 2.0 * math.pi
    inv_s = two_pi / size

    for y in range(size):
        row = y * size
        for x in range(size):
            i = row + x
            wy = int(round(y + (ring_warp[i] - 0.5) * 24.0)) % size
            wx = int(round(x + (ring_warp[i] - 0.5) * 18.0)) % size
            # Undulating stepped horizontal leaf-base rings (9 organic overlapping collars)
            ring_phase = 9.0 * y * inv_s + (ring_warp[i] - 0.5) * 2.2
            ring = (0.5 + 0.5 * math.sin(ring_phase)) ** 0.85
            scar = h_bands[wy * size + x]
            # Tangled organic diagonal/vertical hemp-like palm fibers
            fib = shag_fibers[wy * size + wx]
            cfib = cross_fibers[y * size + wx]
            strand = max(fib, cfib * 0.92)

            h_val = max(0.0, min(1.0, 0.42 * ring + 0.24 * scar + 0.34 * strand - 0.04))
            # Deep dark-walnut ring shadow grooves -> weathered fibrous grey-brown & warm tan hemp strands
            if h_val < 0.32:
                t = h_val / 0.32
                r = 30 + 44 * t
                g = 23 + 34 * t
                b = 18 + 26 * t
            else:
                t = (h_val - 0.32) / 0.68
                r = 74 + 62 * t
                g = 57 + 50 * t
                b = 44 + 38 * t
                if strand > 0.68:
                    st = (strand - 0.68) / 0.32
                    r += 24 * st
                    g += 20 * st
                    b += 14 * st
            o = i * 3
            rgb[o], rgb[o + 1], rgb[o + 2] = _clamp_rgb(r, g, b)
            hmap[i] = int(max(0, min(255, round(h_val * 255.0))))

    albedo = Image.frombytes("RGB", (size, size), bytes(rgb))
    height_img = Image.frombytes("L", (size, size), bytes(hmap))
    normal = derive_normal_map(
        height_img, strength=4.1, fine_blur=0.5, coarse_blur=1.9, wrap_x=True, wrap_y=True
    )
    return albedo, normal


def generate_contact_shadow(size=256):
    """
    256x256 RGBA ultra-smooth radial elliptical contact-shadow decal.
    Quartic falloff (1 - r^2)^2 from core alpha 0.72 to exact 0.0 well inside edges (zero hard box!).
    """
    cx = (size - 1) * 0.5
    cy = (size - 1) * 0.5
    rx = size * 0.465
    ry = size * 0.465
    out = bytearray(size * size * 4)
    for y in range(size):
        dy = (y - cy) / ry
        dy2 = dy * dy
        row = y * size
        for x in range(size):
            dx = (x - cx) / rx
            r2 = dx * dx + dy2
            if r2 < 1.0:
                t = 1.0 - r2
                # Smooth quartic core-to-edge falloff: C1 continuous at center & edge
                a = int(round(255.0 * 0.72 * t * t))
            else:
                a = 0
            o = (row + x) * 4
            out[o] = 10
            out[o + 1] = 14
            out[o + 2] = 18
            out[o + 3] = a
    return Image.frombytes("RGBA", (size, size), bytes(out))


def build_foliage_and_bark_assets():
    """Generate all 15 botanical cutout RGBA atlases, seamless bark+normal pairs, and contact shadow."""
    print("\n=== GENERATING BOTANICAL FOLIAGE ATLASES, SEAMLESS BARKS & CONTACT SHADOW ===")
    total_bytes = 0

    cutouts = [
        ("broadleaf_cluster.png", generate_broadleaf_cluster),
        ("cedar_bough.png", generate_cedar_bough),
        ("pine_needle.png", generate_pine_needle),
        ("cypress_frond.png", generate_cypress_frond),
        ("palm_frond.png", generate_palm_frond),
        ("ivy_cluster.png", generate_ivy_cluster),
        ("wisteria_cluster.png", generate_wisteria_cluster),
        ("grass_tuft.png", generate_grass_tuft),
        ("contact_shadow.png", generate_contact_shadow),
    ]
    for fname, fn in cutouts:
        im = fn()
        out_path = os.path.join(OUT_FOLIAGE, fname)
        if fname != "contact_shadow.png":
            im_opt = im.convert("RGBA").quantize(
                colors=256,
                method=Image.Quantize.FASTOCTREE,
                dither=Image.Dither.NONE,
            )
            im_opt.save(out_path, format="PNG", optimize=True)
            sz = os.path.getsize(out_path)
        else:
            sz = save_png(im, out_path)
        total_bytes += sz
        print(f"  {fname:24s} {im.size[0]}x{im.size[1]} {im.mode} ({sz / 1024:.1f} KB)")

    barks = [
        ("bark_deciduous", generate_bark_deciduous),
        ("bark_pine", generate_bark_pine),
        ("bark_palm", generate_bark_palm),
    ]
    for stem, fn in barks:
        albedo, normal = fn(512)
        s1 = save_jpg(albedo, os.path.join(OUT_FOLIAGE, f"{stem}.jpg"), quality=86)
        s2 = save_jpg(normal, os.path.join(OUT_FOLIAGE, f"{stem}_n.jpg"), quality=84, subsampling=0)
        total_bytes += s1 + s2
        print(f"  {stem}.jpg + _n.jpg  512x512 ({(s1 + s2) / 1024:.1f} KB)")

    print(f"Saved 15 foliage/bark/shadow assets -> {OUT_FOLIAGE} ({total_bytes / 1024:.1f} KB)")
    return total_bytes


def generate_clean_stucco_tile(size=512):
    """
    Generate a 100% seamless 512x512 weathered Georgian mineral plaster/stucco tile
    combining broad hand-troweled plaster undulations, medium stucco stipple, fine lime-sand
    aggregate grain, and subtle warm/cool limestone weathering — strictly ZERO wires or seams!
    """
    broad = _combine_bark_layers(size, [(4, 4, 1.0), (8, 8, 0.72), (16, 16, 0.48)], seed_base=4100)
    stipple = _combine_bark_layers(size, [(32, 32, 0.85), (64, 64, 0.68), (128, 128, 0.45)], seed_base=4200)
    fine = _combine_bark_layers(size, [(256, 256, 1.0)], seed_base=4250)
    warmth = _combine_bark_layers(size, [(6, 6, 1.0), (14, 14, 0.55)], seed_base=4300)

    rng = random.Random(4400)
    n = size * size
    rgb = bytearray(n * 3)
    base_r, base_g, base_b = 188.0, 185.0, 179.0

    for i in range(n):
        b_d = (broad[i] - 0.5) * 18.0
        s_d = (stipple[i] - 0.5) * 15.0
        f_d = (fine[i] - 0.5) * 11.0
        micro = (rng.random() - 0.5) * 7.0
        # Slight recessed lime-pore dimples where stipple dips low
        pore = -5.5 * max(0.0, (0.34 - stipple[i]) / 0.34)
        luma_d = b_d + s_d + f_d + micro + pore
        w_d = (warmth[i] - 0.5) * 5.0
        o = i * 3
        rgb[o], rgb[o + 1], rgb[o + 2] = _clamp_rgb(
            base_r + luma_d + w_d * 0.7,
            base_g + luma_d + w_d * 0.2,
            base_b + luma_d - w_d * 0.8,
        )

    return Image.frombytes("RGB", (size, size), bytes(rgb))


def refresh_clean_stucco():
    """Regenerate clean wire-free seamless stucco_real, stucco_bump, stucco_normal, and stucco_orm."""
    print("\n=== REGENERATING CLEAN SEAMLESS STUCCO PBR SET ===")
    stucco = generate_clean_stucco_tile(512)
    bump = derive_bump_map(stucco, (512, 512), strength=1.5, blur_radius=4, wrap_x=True, wrap_y=True)
    normal = derive_normal_map(
        stucco,
        strength=2.2,
        fine_blur=0.5,
        coarse_blur=1.8,
        fine_weight=0.58,
        coarse_weight=0.42,
        wrap_x=True,
        wrap_y=True,
    )
    orm = derive_surface_orm(
        stucco,
        wrap_x=True,
        wrap_y=True,
        ao_min=0.84,
        rough_min=0.84,
        rough_max=0.96,
        metal_base=2,
    )
    b1 = save_jpg(stucco, os.path.join(OUT_MATERIALS, "stucco_real.jpg"), quality=88)
    b2 = save_jpg(bump, os.path.join(OUT_MATERIALS, "stucco_bump.jpg"), quality=80)
    b3 = save_jpg(normal, os.path.join(OUT_MATERIALS, "stucco_normal.jpg"), quality=84, subsampling=0)
    b4 = save_jpg(orm, os.path.join(OUT_MATERIALS, "stucco_orm.jpg"), quality=80, subsampling=0)
    print(
        f"Saved clean stucco_real ({b1/1024:.1f} KB), stucco_bump ({b2/1024:.1f} KB), "
        f"stucco_normal ({b3/1024:.1f} KB, 4:4:4), stucco_orm ({b4/1024:.1f} KB, 4:4:4)"
    )
    return stucco, bump, normal, orm


def print_texture_disk_summary():
    total = 0
    count = 0
    for root, _, files in os.walk(os.path.join(REPO_ROOT, "public", "textures")):
        for f in files:
            total += os.path.getsize(os.path.join(root, f))
            count += 1
    print(f"\nTOTAL public/textures/: {count} files, {total / (1024 * 1024):.2f} MB")


def main():
    args = set(sys.argv[1:])
    if "--roads-only" in args:
        print("\n=== EXTRACTING SEAMLESS ROAD, SIDEWALK & CURB PBR MATERIALS ===")
        build_road_and_pavement_materials(save_immediately=True)
        return
    if "--stucco-only" in args:
        refresh_clean_stucco()
        print_texture_disk_summary()
        return
    if "--materials-only" in args:
        mats = build_materials()
        make_contact_sheet(list(mats.items()), os.path.join(CONTACT_DIR, "01_materials.jpg"), cols=4, cell_w=340, cell_h=240)
        return
    if "--pbr-only" in args or "--foliage-only" in args:
        if "--pbr-only" in args:
            build_pbr_maps()
        if "--foliage-only" in args:
            build_foliage_and_bark_assets()
        print_texture_disk_summary()
        return

    mats = build_materials()
    facs = build_facades()
    build_pbr_maps()
    build_foliage_and_bark_assets()

    make_contact_sheet(list(mats.items()), os.path.join(CONTACT_DIR, "01_materials.jpg"), cols=4, cell_w=340, cell_h=240)
    hero_items = [(k, v) for k, v in facs.items() if not k.startswith("gen_")]
    gen_items = [(k, v) for k, v in facs.items() if k.startswith("gen_")]
    half = (len(hero_items) + 1) // 2
    make_contact_sheet(hero_items[:half], os.path.join(CONTACT_DIR, "02_facades_part1.jpg"), cols=4, cell_w=380, cell_h=220)
    make_contact_sheet(hero_items[half:], os.path.join(CONTACT_DIR, "03_facades_part2.jpg"), cols=4, cell_w=380, cell_h=220)
    make_contact_sheet(gen_items, os.path.join(CONTACT_DIR, "04_generic_facades.jpg"), cols=4, cell_w=340, cell_h=240)

    # Focused Phase 2 verification contact sheets
    p2_heroes_a = [
        "oldUnivermag", "credoBankImereti",
        "mertskhaliGlassTower", "mertskhaliDailyGround", "mertskhaliNorthStone", "tsereteli1WhiteHall",
        "chveniQalaqi", "roko2Hardware", "creamShoppingGallery", "apartHotelTskaltubo",
        "lukaMagiguga", "brickNeoclassicalSide", "sportsCentreVault", "sportsCentreGlass",
        "hotelArgo", "tskaltuboPlaza",
    ]
    p2_heroes_b = [
        "cultureCentre", "churchLimestone", "sanatoriumIveria", "sanatoriumGeolog",
        "sanatoriumGelati", "sanatoriumSinatle", "parkHotelRear", "baratashviliCivic",
        "cafeRetroNk", "stadiumSwPavilion", "stadiumWallScallop", "stadiumScoreboard",
        "lakesideRestaurant", "chefCafeKiosk",
    ]
    p2_ctx_mats = [
        (k, facs[k]) for k in [
            "gen_georgianHouse", "gen_georgianStone",
            "gen_georgianHouseCream", "gen_georgianHouseOchre",
            "gen_georgianHousePeach", "gen_georgianHouseMint",
            "gen_georgianHouseBalcony", "gen_georgianBrickStucco",
            "gen_georgianStoneClean", "gen_bazaarShopStall",
        ] if k in facs
    ] + [
        (k, mats[k]) for k in [
            "stadium_pitch_turf", "stadium_track_red",
            "lakeside_cobble", "wood_pier_planks", "bamboo_fence",
        ] if k in mats
    ] + [
        ("water_normal", Image.open(os.path.join(OUT_MATERIALS, "water_normal.jpg")).convert("RGB"))
    ]
    make_contact_sheet([(k, facs[k]) for k in p2_heroes_a if k in facs], os.path.join(CONTACT_DIR, "05_phase2_heroes_a.jpg"), cols=4, cell_w=420, cell_h=240)
    make_contact_sheet([(k, facs[k]) for k in p2_heroes_b if k in facs], os.path.join(CONTACT_DIR, "06_phase2_heroes_b.jpg"), cols=4, cell_w=420, cell_h=240)
    make_contact_sheet(p2_ctx_mats, os.path.join(CONTACT_DIR, "07_phase2_context_and_mats.jpg"), cols=4, cell_w=380, cell_h=260)
    print_texture_disk_summary()


if __name__ == "__main__":
    main()
