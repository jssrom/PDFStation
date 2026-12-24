import { areaOf, heightOf, widthOf, type Box } from './boxes';
import { Links, OfficePackage, XML_HEAD, xmlEscape } from './officePackage';
import type { EncodedPicture } from './pageArt';
import type { SlideTextBox } from './slideText';
import { familyOf, type TextLook } from './textStyles';

/** Writes a PowerPoint file: one slide for each page, with text boxes and pictures where they stood. */

export interface Slide {
  readonly width: number;
  readonly height: number;
  readonly background: { readonly color: string } | EncodedPicture | null;
  readonly pictures: readonly { readonly box: Box; readonly picture: EncodedPicture }[];
  readonly texts: readonly SlideTextBox[];
}

const EMU = 12_700;
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const TREE_HEAD = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const emu = (pt: number): string => String(Math.round(pt * EMU));
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const THEME = `${XML_HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${String(w)}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/** The page size most pages have. PowerPoint has one size for all slides. */
function usualSize(slides: readonly Slide[]): { readonly w: number; readonly h: number } {
  const counts = new Map<string, { w: number; h: number; n: number }>();
  for (const s of slides) {
    const key = `${String(Math.round(s.width / 4))}|${String(Math.round(s.height / 4))}`;
    const size = counts.get(key);
    if (size === undefined) counts.set(key, { w: s.width, h: s.height, n: 1 });
    else size.n += 1;
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0] ?? { w: 960, h: 540 };
  // Between one inch and 56 inches on every side.
  const scale = Math.max(72 / Math.min(best.w, best.h), 1) * Math.min(4032 / Math.max(best.w, best.h), 1);
  return { w: best.w * scale, h: best.h * scale };
}

/** The box with the largest letters near the top: PowerPoint lists slides by it. */
function titleOf(slide: Slide): SlideTextBox | null {
  const level = slide.texts.filter((t) => t.turn === 0);
  const largest = Math.max(0, ...level.map((t) => t.size));
  const best = level.filter((t) => t.size > largest * 0.95 && t.box.y0 < slide.height * 0.65).sort((a, b) => a.box.y0 - b.box.y0)[0];
  const others = level.filter((t) => t !== best);
  return best !== undefined && best.paragraphs.length <= 2 && best.paragraphs.flatMap((p) => p.runs).reduce((n, r) => n + r.text.length, 0) <= 140 && (others.length === 0 || others.some((t) => t.size < best.size * 0.85)) ? best : null;
}

export function writePptx(slides: readonly Slide[], title: string): Uint8Array {
  const pack = new OfficePackage('ppt');
  const size = usualSize(slides);
  const main = new Links();
  const anyRtl = slides.some((s) => s.texts.some((t) => t.paragraphs.some((p) => p.rtl)));

  const lookXml = (look: TextLook, scale: number, rtl: boolean): string => {
    const family = xmlEscape(familyOf(look.font));
    const points = Math.min(400_000, Math.max(100, Math.round(look.size * scale * 2) * 50));
    return `<a:rPr lang="${rtl ? 'ar-OM' : 'en-US'}" sz="${String(points)}" b="${look.bold ? '1' : '0'}" i="${look.italic ? '1' : '0'}" dirty="0"><a:solidFill><a:srgbClr val="${look.color}"/></a:solidFill><a:latin typeface="${family}"/><a:cs typeface="${family}"/></a:rPr>`;
  };

  const slideIds = slides.map((slide, i) => {
    const links = new Links();
    links.add('slideLayout', '../slideLayouts/slideLayout1.xml');
    const scale = Math.min(size.w / slide.width, size.h / slide.height);
    const [dx, dy] = [(size.w - slide.width * scale) / 2, (size.h - slide.height * scale) / 2];
    const sameShape = Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5;
    let id = 1;
    const place = (b: Box, turn = 0): string => `<a:xfrm${turn === 0 ? '' : ` rot="${String(Math.round(turn * 60_000))}"`}><a:off x="${emu(dx + b.x0 * scale)}" y="${emu(dy + b.y0 * scale)}"/><a:ext cx="${emu(Math.max(1, widthOf(b) * scale))}" cy="${emu(Math.max(1, heightOf(b) * scale))}"/></a:xfrm>`;
    const pictureXml = (box: Box, picture: EncodedPicture, name: string): string => {
      const rel = links.add('image', `../media/${pack.picture(picture)}`);
      id += 1;
      return `<p:pic><p:nvPicPr><p:cNvPr id="${String(id)}" name="${name} ${String(id)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${place(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    };
    const heading = titleOf(slide);
    const textXml = (t: SlideTextBox): string => {
      id += 1;
      const isTitle = t === heading;
      // Letters stand a little lower in a text box than their own height says.
      const lead = t.size * (0.95 * t.spacing - 0.8);
      // A title always wraps at the end of its box, so it gets room for a wider font.
      const spare = isTitle ? Math.min(widthOf(t.box) * 0.3 + t.size, Math.max(0, t.side === 'left' ? slide.width - t.box.x1 : t.side === 'right' ? t.box.x0 : Math.min(t.box.x0, slide.width - t.box.x1) * 2) * 0.95)
        : t.wraps ? Math.min(t.size, widthOf(t.box) * 0.03) : 0;
      const box: Box = t.turn === 0
        ? { x0: t.box.x0 - (t.side === 'left' ? 0 : t.side === 'center' ? spare / 2 : spare), x1: t.box.x1 + (t.side === 'right' ? 0 : t.side === 'center' ? spare / 2 : spare), y0: t.box.y0 - lead, y1: t.box.y1 + t.size * 0.1 }
        : t.box;
      const align = t.side === 'center' ? 'ctr' : t.side === 'right' ? 'r' : 'l';
      const paragraphs = t.paragraphs.map((p) => {
        const spacing = `<a:lnSpc><a:spcPct val="${String(Math.round(t.spacing * 100_000))}"/></a:lnSpc><a:spcBef><a:spcPts val="${String(Math.round(p.before * scale * 100))}"/></a:spcBef>`;
        return `<a:p><a:pPr algn="${align}"${p.rtl ? ' rtl="1"' : ' rtl="0"'}>${spacing}</a:pPr>${p.runs.map((r) => `<a:r>${lookXml(r.look, scale, p.rtl)}<a:t>${xmlEscape(r.text)}</a:t></a:r>`).join('')}</a:p>`;
      }).join('');
      return `<p:sp><p:nvSpPr><p:cNvPr id="${String(id)}" name="${isTitle ? 'Title' : 'Text'} ${String(id)}"/><p:cNvSpPr${isTitle ? '' : ' txBox="1"'}/><p:nvPr>${isTitle ? '<p:ph type="title"/>' : ''}</p:nvPr></p:nvSpPr><p:spPr>${place(box, t.turn)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${t.wraps || isTitle ? 'square' : 'none'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:spAutoFit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
    };

    let bg = '';
    const things: string[] = [];
    if (slide.background !== null && 'color' in slide.background) {
      bg = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${slide.background.color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
    } else if (slide.background !== null && sameShape) {
      const rel = links.add('image', `../media/${pack.picture(slide.background)}`);
      bg = `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
    } else if (slide.background !== null) {
      things.push(pictureXml({ x0: 0, y0: 0, x1: slide.width, y1: slide.height }, slide.background, 'Background'));
    }
    for (const p of slide.pictures) things.push(pictureXml(p.box, p.picture, 'Picture'));
    // Large boxes first, so that a small one on top of them can be clicked.
    for (const t of [...slide.texts].sort((a, b) => a.box.y0 - b.box.y0 || areaOf(b.box) - areaOf(a.box))) things.push(textXml(t));
    const path = `slides/slide${String(i + 1)}.xml`;
    pack.part(`ppt/${path}`, 'presentationml.slide', `${XML_HEAD}<p:sld ${NS}><p:cSld>${bg}<p:spTree>${TREE_HEAD}${things.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    pack.links(`ppt/${path}`, links);
    return `<p:sldId id="${String(256 + i)}" r:id="${main.add('slide', path)}"/>`;
  });

  const titleBox = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(size.w * 0.05)}" y="${emu(size.h * 0.05)}"/><a:ext cx="${emu(size.w * 0.9)}" cy="${emu(size.h * 0.15)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>`;
  const levels = (tag: string): string => LEVELS.map((n) => `<a:lvl${String(n)}pPr${tag}><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${String(n)}pPr>`).join('');
  const masterLinks = new Links();
  const layoutId = masterLinks.add('slideLayout', '../slideLayouts/slideLayout1.xml');
  masterLinks.add('theme', '../theme/theme1.xml');
  pack.part('ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster',
    `${XML_HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE_HEAD}${titleBox}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="${layoutId}"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${levels('')}</p:titleStyle><p:bodyStyle>${levels('')}</p:bodyStyle><p:otherStyle>${levels('')}</p:otherStyle></p:txStyles></p:sldMaster>`);
  pack.links('ppt/slideMasters/slideMaster1.xml', masterLinks);
  const layoutLinks = new Links();
  layoutLinks.add('slideMaster', '../slideMasters/slideMaster1.xml');
  pack.part('ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout',
    `${XML_HEAD}<p:sldLayout ${NS} type="titleOnly"><p:cSld name="Title Only"><p:spTree>${TREE_HEAD}${titleBox}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  pack.links('ppt/slideLayouts/slideLayout1.xml', layoutLinks);
  pack.part('ppt/theme/theme1.xml', 'theme', THEME);
  const masterId = main.add('slideMaster', 'slideMasters/slideMaster1.xml');
  main.add('theme', 'theme/theme1.xml');
  pack.part('ppt/presentation.xml', 'presentationml.presentation.main',
    `${XML_HEAD}<p:presentation ${NS} saveSubsetFonts="1"${anyRtl ? ' rtl="1"' : ''}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${masterId}"/></p:sldMasterIdLst><p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="${emu(size.w)}" cy="${emu(size.h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  pack.links('ppt/presentation.xml', main);
  return pack.finish('ppt/presentation.xml', title, anyRtl ? 'ar-OM' : 'en-US');
}
