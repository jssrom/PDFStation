"""Makes the PDFs of this folder. Needs: reportlab, pillow. report-ar.pdf is a Word file saved by LibreOffice. Everything in them is invented.

    python3 make_fixtures.py
"""
import io
import math

from PIL import Image, ImageDraw
from reportlab.graphics import renderPDF
from reportlab.graphics.shapes import Drawing, Line, PolyLine, Rect
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


W, H = A4


def photo():
    im = Image.new("RGB", (320, 210))
    im.putdata([(60 + 150 * y // 210 + (x * 7 + y * 13) % 11, int(120 + 60 * math.sin(x / 35)) + (x * y) % 9, 200 - 120 * y // 210) for y in range(210) for x in range(320)])
    out = io.BytesIO()
    im.save(out, "JPEG", quality=70)
    return ImageReader(io.BytesIO(out.getvalue()))


def logo():
    im = Image.new("RGBA", (120, 120), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((4, 4, 116, 116), fill=(20, 110, 90, 255))
    d.rectangle((50, 24, 70, 96), fill=(255, 255, 255, 255))
    return ImageReader(im)


def grid(c, x, top, widths, heights, skip=()):
    """Lines around cells. `skip` holds (row, column) of lines to leave out at the right of a cell."""
    total = sum(widths)
    y = top
    for h in [0, *heights]:
        y -= h
        c.line(x, y, x + total, y)
    y = top
    for r, h in enumerate(heights):
        cx = x
        c.line(cx, y, cx, y - h)
        for k, w in enumerate(widths):
            cx += w
            if (r, k) not in skip:
                c.line(cx, y, cx, y - h)
        y -= h


def report():
    """Page 1: a table with lines and a joined cell, a photo, a see-through logo, a drawn chart. Page 2: lying down."""
    c = canvas.Canvas("report.pdf", pagesize=A4, invariant=1)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(60, H - 70, "Quarterly report")
    c.setFont("Helvetica", 11)
    c.drawString(60, H - 95, "Sales grew in every region this quarter. The table shows the units sold, the price of one unit and")
    c.drawString(60, H - 110, "the total for each product.")
    widths, heights = [170, 80, 90, 100], [20, 20, 34, 20, 20]
    grid(c, 60, H - 130, widths, heights, skip={(4, 0), (4, 1)})
    rows = [["Product", "Units", "Unit price", "Total"], ["Office chair", "1,250", "45.50", "56,875.00"], ["Standing desk with a|long name", "310", "220.00", "68,200.00"], ["Lamp", "(40)", "12.75", "(510.00)"], ["All products", "", "", "124,565.00"]]
    y = H - 130
    for r, row in enumerate(rows):
        c.setFont("Helvetica-Bold" if r == 0 else "Helvetica", 10)
        x = 60
        for k, text in enumerate(row):
            for i, part in enumerate(text.split("|")):
                c.drawString(x + 5, y - 14 - i * 13, part)
            x += widths[k]
        y -= heights[r]
    c.setFont("Helvetica", 11)
    c.drawString(60, y - 30, "This is the paragraph after the table. It has two sentences.")
    c.drawImage(photo(), (W - 200) / 2, y - 180, 200, 131)
    c.drawCentredString(W / 2, y - 198, "Figure 1: The view from the office")
    c.drawImage(logo(), 60, y - 270, 50, 50, mask="auto")
    d = Drawing(220, 110)
    for i, v in enumerate([48, 76, 28, 88]):
        d.add(Rect(20 + i * 48, 10, 30, v, fillColor=blue(), strokeColor=None))
    d.add(Line(10, 10, 210, 10))
    d.add(Line(10, 10, 10, 105))
    d.add(PolyLine([35, 40, 83, 60, 131, 36, 179, 80], strokeWidth=2))
    renderPDF.draw(d, c, 60, y - 410)
    c.setFont("Helvetica", 7)
    for i, m in enumerate(["Jan", "Feb", "Mar", "Apr"]):
        c.drawString(85 + i * 48, y - 410, m)
    c.setFont("Helvetica", 11)
    c.drawString(60, y - 440, "Last paragraph of the page, after the chart.")
    c.showPage()
    c.setPageSize(landscape(A4))
    lw, lh = landscape(A4)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(40, lh - 40, "Timetable")
    c.setFont("Helvetica", 10)
    days = ["Time", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]
    grid(c, 40, lh - 60, [120] * 6, [30] * 4)
    for r in range(4):
        for k in range(6):
            text = days[k] if r == 0 else f"{7 + r}:00" if k == 0 else "Maths" if (r + k) % 2 else ""
            c.drawString(46 + k * 120, lh - 79 - r * 30, text)
    c.save()


def blue():
    from reportlab.lib.colors import HexColor

    return HexColor("#2a7f9e")


def statement():
    """A bank statement over two pages with lines only between the rows, and the heading on each page."""
    c = canvas.Canvas("statement.pdf", pagesize=A4, invariant=1)
    balance = 1500.0
    names = ["Card purchase - Supermarket", "Transfer from Salim", "ATM withdrawal", "Monthly fee", "Fuel station"]
    n = 0
    for page in range(2):
        c.setFont("Helvetica-Bold", 15)
        c.drawString(50, H - 60, "Gulf Example Bank")
        c.setFont("Helvetica", 9)
        c.drawString(50, H - 76, "Account 0012345678   Statement for November 2026")
        c.drawRightString(W - 50, 30, f"Page {page + 1} of 2")
        y = H - 110
        c.setFillColorRGB(0.9, 0.93, 0.97)
        c.rect(50, y - 5, W - 100, 18, fill=1, stroke=0)
        c.setFillColorRGB(0, 0, 0)
        c.setFont("Helvetica-Bold", 9)
        c.drawString(54, y, "Date")
        c.drawString(124, y, "Description")
        c.drawRightString(400, y, "Money out")
        c.drawRightString(480, y, "Money in")
        c.drawRightString(W - 54, y, "Balance")
        c.setFont("Helvetica", 9)
        for _ in range(20 if page == 0 else 8):
            y -= 22
            n += 1
            c.setStrokeColorRGB(0.75, 0.75, 0.75)
            c.setLineWidth(0.4)
            c.line(50, y + 14, W - 50, y + 14)
            amount = 7.125 + n * 3.75
            out = n % 4 != 0
            balance += -amount if out else amount
            c.drawString(54, y, f"{n:02d}/11/2026")
            c.drawString(124, y, names[n % 5])
            c.drawRightString(400 if out else 480, y, f"{amount:,.3f}")
            c.drawRightString(W - 54, y, f"{balance:,.3f}")
        c.line(50, y - 6, W - 50, y - 6)
        c.showPage()
    c.save()


def pricelist():
    """Columns without any lines, codes that begin with zeros, and a cell that looks like a formula."""
    c = canvas.Canvas("pricelist.pdf", pagesize=A4, invariant=1)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(60, H - 70, "Price list")
    c.setFont("Helvetica", 11)
    c.drawString(60, H - 95, "All prices are in Omani rials and include tax. They are valid until the end of the year.")
    y = H - 130
    rows = [("Code", "Item", "Price", "In stock"), ("0012", "Notebook, A5", "1.250", "320"), ("0013", "Notebook, A4", "2.100", "140"), ("0044", "Fountain pen", "8.900", "12"), ("0051", "Ink, blue", "3.300", "75"), ("0101", "=SUM(A1:A9)", "1,000.000", "1")]
    for i, (code, item, price, stock) in enumerate(rows):
        c.setFont("Helvetica-Bold" if i == 0 else "Helvetica", 11)
        c.drawString(60, y, code)
        c.drawString(140, y, item)
        c.drawRightString(400, y, price)
        c.drawRightString(480, y, stock)
        y -= 18
    c.setFont("Helvetica", 11)
    c.drawString(60, y - 25, "Orders over 50 rials are delivered free of charge everywhere in Muscat. For other places, delivery")
    c.drawString(60, y - 40, "costs two rials for each parcel.")
    c.save()


def slides():
    """Two slides: a coloured one with a title in the middle, and one with points, a photo and a turned word."""
    c = canvas.Canvas("slides.pdf", pagesize=(960, 540), invariant=1)
    c.setFillColorRGB(0.07, 0.235, 0.353)
    c.rect(0, 0, 960, 540, fill=1, stroke=0)
    c.setFillColorRGB(1, 1, 1)
    c.setFont("Helvetica-Bold", 44)
    c.drawCentredString(480, 290, "Our plan for the new year")
    c.setFont("Helvetica", 22)
    c.drawCentredString(480, 210, "Marketing team, December 2026")
    c.showPage()
    c.setFillColorRGB(0.07, 0.235, 0.353)
    c.rect(0, 460, 960, 80, fill=1, stroke=0)
    c.setFillColorRGB(1, 1, 1)
    c.setFont("Helvetica-Bold", 32)
    c.drawString(40, 488, "What we will do")
    c.setFillColorRGB(0.16, 0.16, 0.16)
    y = 400
    for line in ["\u2022 Open two new shops in Muscat and Salalah", "\u2022 Launch the online store before the summer,", "with delivery to every part of the country", "\u2022 Train forty new colleagues"]:
        c.setFont("Helvetica", 20)
        c.drawString(50, y, line)
        y -= 26
    c.drawImage(photo(), 540, 180, 380, 249)
    c.saveState()
    c.translate(930, 60)
    c.rotate(90)
    c.setFont("Helvetica", 12)
    c.drawString(0, 0, "Draft")
    c.restoreState()
    c.save()


for make in (report, statement, pricelist, slides):
    make()
