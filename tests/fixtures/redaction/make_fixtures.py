"""Builds the redaction test files: made-up people and numbers only.

Run:  python3 tests/fixtures/redaction/make_fixtures.py     (needs PyMuPDF, reportlab and Pillow)
Files named leak-* hide something that can still be read; files named clean-* do not.
"""
import io, pathlib
import fitz
from PIL import Image, ImageDraw, ImageFilter
from reportlab.pdfgen import canvas

HERE = pathlib.Path(__file__).parent
ARABIC = HERE.parent / "arabic" / "chrome-exam-notice.pdf"
NAME, IBAN, PHONE = "Salim Example", "OM81 0330 0000 0012 3456 789", "+968 9123 4567"
BLACK, WHITE = (0, 0, 0), (1, 1, 1)


def base(pages=1):
    doc = fitz.open()
    for n in range(pages):
        page = doc.new_page(width=420, height=300)
        page.insert_text((40, 60), f"Contract page {n + 1}", fontsize=16)
        page.insert_text((40, 110), f"Client: {NAME}", fontsize=12)
        page.insert_text((40, 140), f"Account: {IBAN}", fontsize=12)
        page.insert_text((40, 170), f"Phone: {PHONE}", fontsize=12)
        page.insert_text((40, 230), "This sentence is meant to be read by everyone.", fontsize=12)
    doc.set_metadata({})
    return doc


def save(doc, name, **kw):
    doc.save(HERE / f"{name}.pdf", garbage=3, deflate=True, no_new_id=True, **kw)
    doc.close()


def where(page, text):
    r = page.search_for(text)[0]
    return fitz.Rect(r.x0 - 2, r.y0 - 1, r.x1 + 2, r.y1 + 1)


def scan(doc, dpi=110, paint=None):
    """The first page as a scanned picture."""
    page = doc[0]
    pix = page.get_pixmap(dpi=dpi)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples).filter(ImageFilter.GaussianBlur(0.4))
    if paint:
        paint(ImageDraw.Draw(img), dpi / 72)
    buf = io.BytesIO(); img.save(buf, "JPEG", quality=80)
    out = fitz.open(); p = out.new_page(width=page.rect.width, height=page.rect.height)
    p.insert_image(p.rect, stream=buf.getvalue())
    return out, p


# 1. The classic: black boxes drawn over text.
d = base(2); p = d[1]
p.draw_rect(where(p, NAME), color=BLACK, fill=BLACK); p.draw_rect(where(p, IBAN), color=BLACK, fill=BLACK)
save(d, "leak-black-box")

# 2. A black box with a white label on it.
d = base(); p = d[0]; r = where(p, NAME)
p.draw_rect(r, color=BLACK, fill=BLACK); p.insert_text((r.x0 + 4, r.y1 - 5), "REMOVED", fontsize=9, color=WHITE)
save(d, "leak-box-with-label")

# 3. Word's black highlight: the box is drawn first, then black text on it.
buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=(420, 300), invariant=1)
c.setFont("Helvetica", 12); c.drawString(40, 190, "Client:"); c.rect(83, 186, 84, 15, fill=1, stroke=0); c.drawString(85, 190, NAME)
c.drawString(40, 100, "Open text that everyone can read."); c.save()
(HERE / "leak-black-highlight.pdf").write_bytes(buf.getvalue())

# 4. Correction-fluid style: a white box.
d = base(); p = d[0]; p.draw_rect(where(p, PHONE), color=WHITE, fill=WHITE); save(d, "leak-white-box")

# 5. Marked with a redaction tool, never applied.
d = base(); p = d[0]; p.add_redact_annot(where(p, NAME), fill=BLACK); save(d, "leak-mark-not-applied")

# 6. A scan whose names were painted over in the picture, with its text layer still holding them.
src = base(); p0 = src[0]; box = where(p0, NAME)
d, p = scan(src, paint=lambda g, s: g.rectangle([v * s for v in box], fill="black"))
for y, t in ((60, "Contract page 1"), (110, f"Client: {NAME}"), (140, f"Account: {IBAN}"), (230, "This sentence is meant to be read by everyone.")):
    p.insert_text((40, y), t, fontsize=16 if y == 60 else 12, render_mode=3)
save(d, "leak-scan-text-layer")

# 7. A box drawn over a scan: the picture under it is untouched.
d, p = scan(base()); p.draw_rect(box, color=BLACK, fill=BLACK); save(d, "leak-box-on-scan")

# 8. Pen strokes over text, as phones do it.
d = base(); p = d[0]; r = where(p, NAME)
a = p.add_ink_annot([[(r.x0, r.y0 + 4), (r.x1, r.y0 + 6), (r.x0, r.y1 - 6), (r.x1, r.y1 - 4)]]); a.set_border(width=9); a.set_colors(stroke=BLACK); a.update()
save(d, "leak-pen-strokes")

# 9. A black that lets the text shimmer through.
d = base(); p = d[0]; p.draw_rect(where(p, NAME), color=None, fill=BLACK, fill_opacity=0.85); save(d, "leak-see-through-box")

# 10. Properly removed, but the version before is still inside the file.
d = base(); d.save(HERE / "leak-older-version.pdf", garbage=3, deflate=True, no_new_id=True); d.close()
d = fitz.open(HERE / "leak-older-version.pdf"); p = d[0]; p.add_redact_annot(where(p, NAME), fill=BLACK); p.apply_redactions(); d.saveIncr(); d.close()

# 11. A layer that is switched off.
d = base(); p = d[0]; oc = d.add_ocg("Notes", on=False); p.insert_text((40, 260), "Agreed price 48500 rials", fontsize=12, oc=oc); save(d, "leak-hidden-layer")

# 12. Cropped away instead of removed.
d = base(); p = d[0]; p.set_cropbox(fitz.Rect(0, 0, 420, 120)); save(d, "leak-cropped")

# 13. An Arabic letter, with a name and an e-mail address under boxes (Chrome's text layer).
d = fitz.open(ARABIC); p = d[0]; words = p.get_text("words")
mail = next(w for w in words if "@" in w[4]); line = [w for w in words if abs(w[1] - words[30][1]) < 3][:4]
p.draw_rect(fitz.Rect(mail[:4]), color=BLACK, fill=BLACK)
r = fitz.Rect(line[0][:4])
for w in line: r |= fitz.Rect(w[:4])
p.draw_rect(r, color=BLACK, fill=BLACK); d.set_metadata({}); d.del_xml_metadata(); save(d, "leak-arabic-boxes")

# 14. Nothing under the boxes, but comments, an attachment and an author name.
d = base(); p = d[0]; p.add_redact_annot(where(p, NAME), fill=BLACK); p.apply_redactions()
a = p.add_text_annot((300, 60), "Ask Salim before sending"); a.set_info(title="Huda Reviewer"); a.update()
d.embfile_add("salaries.txt", b"Salim 1200", filename="salaries.txt"); d.set_metadata({"author": "Huda Reviewer", "title": "Draft contract"}); save(d, "leak-file-extras")

# 15. A copy of an ID card on a page, with a box over its number.
d, p = scan(base()); card = p.get_pixmap(dpi=110); d.close()
d = fitz.open(); p = d.new_page(width=595, height=842); p.insert_text((60, 80), "Copy of the card, front side", fontsize=14)
at = fitz.Rect(60, 120, 340, 320); p.insert_image(at, pixmap=card)
p.draw_rect(fitz.Rect(at.x0 + 85 * 280 / 420, at.y0 + 126 * 200 / 300, at.x0 + 300 * 280 / 420, at.y0 + 147 * 200 / 300), color=BLACK, fill=BLACK); save(d, "leak-box-on-photo")

# Clean files -----------------------------------------------------------------------------------
d = base(); p = d[0]
for t in (NAME, IBAN, PHONE): p.add_redact_annot(where(p, t), fill=BLACK)
p.apply_redactions(); save(d, "clean-real-redaction")

d = base(); p = d[0]
p.add_highlight_annot(where(p, NAME)); p.add_underline_annot(where(p, IBAN)); p.add_rect_annot(where(p, PHONE))
for a in p.annots(): a.set_info(content="", title="", subject=""); a.update()
save(d, "clean-highlighter")

d = fitz.open(); p = d.new_page(width=595, height=842)
p.draw_rect(fitz.Rect(0, 0, 595, 90), fill=(0.05, 0.1, 0.25), color=None); p.insert_text((40, 55), "White title on a dark banner", fontsize=22, color=WHITE)
for i in range(6):
    p.draw_rect(fitz.Rect(40, 130 + i * 24, 555, 154 + i * 24), fill=(0.93, 0.95, 1) if i % 2 else WHITE, color=(0.7, 0.7, 0.7), width=0.5)
    p.insert_text((50, 146 + i * 24), f"Row {i + 1}", fontsize=11); p.insert_text((300, 146 + i * 24), f"{(i + 3) * 125}.50", fontsize=11)
sh = p.new_shape(); sh.draw_rect(fitz.Rect(36, 320, 560, 420)); sh.draw_rect(fitz.Rect(40, 324, 556, 416)); sh.finish(fill=BLACK, color=None, even_odd=True); sh.commit()
p.insert_text((60, 375), "Text inside a thick frame", fontsize=14); p.draw_rect(fitz.Rect(40, 460, 200, 500), fill=BLACK, color=None)
save(d, "clean-designed-page")

photo = Image.new("RGB", (1000, 600))
for x in range(1000):
    for y in range(600): photo.putpixel((x, y), ((x * 255) // 1000, 120 + (y * 90) // 600, 200 - (x * 100) // 1000))
buf = io.BytesIO(); photo.save(buf, "JPEG", quality=70)
d = fitz.open(); p = d.new_page(width=800, height=480); p.insert_image(p.rect, stream=buf.getvalue())
p.draw_rect(fitz.Rect(40, 60, 420, 200), fill=WHITE, color=None); p.insert_text((60, 110), "A card on a photo", fontsize=24)
p.draw_rect(fitz.Rect(40, 230, 420, 300), fill=(0.05, 0.05, 0.05), color=None); p.insert_text((60, 275), "A dark card", fontsize=24, color=WHITE)
save(d, "clean-slide-with-photo")

d, p = scan(base())
for y, t in ((60, "Contract page 1"), (110, f"Client: {NAME}"), (230, "This sentence is meant to be read by everyone.")):
    p.insert_text((40, y), t, fontsize=16 if y == 60 else 12, render_mode=3)
save(d, "clean-searchable-scan")
print(sorted(f.name for f in HERE.glob("*.pdf")))
