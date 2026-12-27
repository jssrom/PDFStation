"""One page with two pictures: JPEG 2000 on the left (blue with a yellow square), JBIG2 on the right (a white square in a black field)."""
import io, struct, sys
from PIL import Image, ImageDraw
import pikepdf
from pikepdf import Name, Stream
a = Image.new('RGB', (160, 160), (30, 90, 200)); ImageDraw.Draw(a).rectangle([40, 40, 119, 119], fill=(250, 200, 40))
j = io.BytesIO(); a.save(j, 'JPEG2000', irreversible=False)
b = Image.new('1', (160, 160), 1); ImageDraw.Draw(b).rectangle([40, 40, 119, 119], fill=0)
# The fax coding (MMR) that JBIG2 allows for a region is the one TIFF calls group 4.
t = io.BytesIO(); b.save(t, 'TIFF', compression='group4', strip_size=100000); t = t.getvalue()
im = Image.open(io.BytesIO(t)); off, cnt = im.tag_v2[273][0], im.tag_v2[279][0]; g4 = t[off:off + cnt]; white_is_zero = im.tag_v2[262] == 0
seg = lambda n, kind, page, data: struct.pack('>IBBBI', n, kind, 0, page, len(data)) + data
page = seg(0, 48, 1, struct.pack('>IIIIBH', 160, 160, 0, 0, 0, 0))
region = seg(1, 38, 1, struct.pack('>IIIIB', 160, 160, 0, 0, 0) + b'\x01' + g4)
pdf = pikepdf.new(); p = pdf.add_blank_page(page_size=(400, 200))
p.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary(
    A=pdf.make_indirect(Stream(pdf, j.getvalue(), Type=Name.XObject, Subtype=Name.Image, Width=160, Height=160, ColorSpace=Name.DeviceRGB, BitsPerComponent=8, Filter=Name.JPXDecode)),
    B=pdf.make_indirect(Stream(pdf, page + region, Type=Name.XObject, Subtype=Name.Image, Width=160, Height=160, ColorSpace=Name.DeviceGray, BitsPerComponent=1, Filter=Name.JBIG2Decode))))
p.Contents = Stream(pdf, b'q 160 0 0 160 20 20 cm /A Do Q q 160 0 0 160 220 20 cm /B Do Q')
pdf.save(sys.argv[1], compress_streams=False); print(white_is_zero, len(g4))
