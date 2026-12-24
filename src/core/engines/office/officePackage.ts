import { strToU8, zipSync, type Zippable } from 'fflate';
import type { EncodedPicture } from './pageArt';

/** What Word, Excel and PowerPoint files have in common: a ZIP of XML parts that point to each other. */

export const xmlEscape = (s: string): string =>
  s
    // eslint-disable-next-line no-control-regex -- control characters are not allowed in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    // Half of a pair of code units is not a character, and Office refuses the whole file for it.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPES = 'application/vnd.openxmlformats-officedocument.';

/** The links of one part: a slide to its pictures, a document to its styles. */
export class Links {
  private readonly all: string[] = [];
  add(kind: string, target: string): string {
    const id = `rId${String(this.all.length + 1)}`;
    this.all.push(`<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"/>`);
    return id;
  }
  xml(): string {
    return `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.all.join('')}</Relationships>`;
  }
}

export class OfficePackage {
  private readonly files: Zippable = {};
  private readonly parts: string[] = [];
  private readonly media = new Map<string, string>();
  private readonly folder: string;

  constructor(folder: 'word' | 'xl' | 'ppt') {
    this.folder = folder;
  }

  part(path: string, type: string, xml: string): void {
    this.files[path] = strToU8(xml);
    this.parts.push(`<Override PartName="/${path}" ContentType="${type.startsWith('application/') ? type : `${TYPES}${type}+xml`}"/>`);
  }

  links(path: string, links: Links): void {
    const cut = path.lastIndexOf('/');
    this.files[`${path.slice(0, cut)}/_rels/${path.slice(cut + 1)}.rels`] = strToU8(links.xml());
  }

  /** Keeps a picture once, however often it is used (a logo on every page). Gives its file name. */
  picture(p: EncodedPicture): string {
    let hash = 0x811c9dc5;
    for (const b of p.bytes) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
    const key = `${p.kind}-${String(p.bytes.length)}-${String(hash)}`;
    const known = this.media.get(key);
    if (known !== undefined) return known;
    const name = `image${String(this.media.size + 1)}.${p.kind}`;
    this.media.set(key, name);
    // Pictures are packed already.
    this.files[`${this.folder}/media/${name}`] = [p.bytes, { level: 0 }];
    return name;
  }

  finish(main: string, title: string, lang: string): Uint8Array {
    this.part('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml',
      `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEscape(title)}</dc:title><dc:language>${lang}</dc:language></cp:coreProperties>`);
    const files: Zippable = {
      '[Content_Types].xml': strToU8(`${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${this.parts.join('')}</Types>`),
      '_rels/.rels': strToU8(`${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="${main}"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
      ...this.files,
    };
    return zipSync(files, { level: 6 });
  }
}
