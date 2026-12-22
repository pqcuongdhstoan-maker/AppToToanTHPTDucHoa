/**
 * Pure TypeScript Word Equation (OMML m:oMath / m:oMathPara) to LaTeX converter.
 * Works with fast-xml-parser nodes parsed with `preserveOrder: true`.
 */

type OrderedNode = Record<string, any>;

function getTagName(node: OrderedNode): string {
  for (const k of Object.keys(node)) {
    if (k !== ':@' && k !== '#text') return k;
  }
  return '';
}

function getChildren(node: OrderedNode): OrderedNode[] {
  const tag = getTagName(node);
  const val = tag ? node[tag] : undefined;
  return Array.isArray(val) ? val : [];
}

function getAttr(node: OrderedNode, name: string): string {
  const attrs = node[':@'];
  if (!attrs || typeof attrs !== 'object') return '';
  if (attrs[`@_${name}`] !== undefined) return String(attrs[`@_${name}`]);
  const suffix = `:${name}`;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === name || k.endsWith(suffix) || k === `@_${name}` || k.endsWith(`:${name}`)) {
      return String(v);
    }
  }
  return '';
}

function findChild(children: OrderedNode[], localName: string): OrderedNode | undefined {
  return children.find((c) => {
    const t = getTagName(c);
    return t === localName || t.endsWith(`:${localName}`);
  });
}

function findChildren(children: OrderedNode[], localName: string): OrderedNode[] {
  return children.filter((c) => {
    const t = getTagName(c);
    return t === localName || t.endsWith(`:${localName}`);
  });
}

const UNICODE_TO_LATEX: Record<string, string> = {
  '\u2212': '-',
  '\u00D7': '\\times ',
  '\u00F7': '\\div ',
  '\u00B1': '\\pm ',
  '\u2213': '\\mp ',
  '\u2264': '\\le ',
  '\u2265': '\\ge ',
  '\u2260': '\\ne ',
  '\u2248': '\\approx ',
  '\u2261': '\\equiv ',
  '\u221E': '\\infty ',
  '\u03B1': '\\alpha ',
  '\u03B2': '\\beta ',
  '\u03B3': '\\gamma ',
  '\u03B4': '\\delta ',
  '\u03B5': '\\varepsilon ',
  '\u03B8': '\\theta ',
  '\u03BB': '\\lambda ',
  '\u03BC': '\\mu ',
  '\u03C0': '\\pi ',
  '\u03C1': '\\rho ',
  '\u03C3': '\\sigma ',
  '\u03C6': '\\varphi ',
  '\u03C9': '\\omega ',
  '\u0394': '\\Delta ',
  '\u03A3': '\\Sigma ',
  '\u03A9': '\\Omega ',
  '\u2208': '\\in ',
  '\u2209': '\\notin ',
  '\u2282': '\\subset ',
  '\u2286': '\\subseteq ',
  '\u222A': '\\cup ',
  '\u2229': '\\cap ',
  '\u2205': '\\emptyset ',
  '\u2200': '\\forall ',
  '\u2203': '\\exists ',
  '\u22A5': '\\perp ',
  '\u2225': '\\parallel ',
  '\u2220': '\\angle ',
  '\u2192': '\\to ',
  '\u21D2': '\\Rightarrow ',
  '\u21D4': '\\Leftrightarrow ',
  '\u22C5': '\\cdot ',
  '\u2026': '\\ldots ',
  '\u211D': '\\mathbb{R}',
  '\u2115': '\\mathbb{N}',
  '\u2124': '\\mathbb{Z}',
  '\u211A': '\\mathbb{Q}',
  '\u2102': '\\mathbb{C}',
  '\u00B0': '^\\circ ',
  '\u2032': "'",
  '\u2009': '\\,',
  '\u200A': '\\,',
  '\u00A0': '\\ ',
};

const DOUBLE_STRUCK_LETTERS = new Set(['R', 'N', 'Z', 'Q', 'C', 'H', 'P', 'E', 'F']);

function mapMathText(raw: string): string {
  let out = '';
  for (const ch of raw) {
    out += UNICODE_TO_LATEX[ch] ?? ch;
  }
  return out;
}

function getValAttr(parent: OrderedNode | undefined, childLocalName: string): string {
  if (!parent) return '';
  const ch = findChild(getChildren(parent), childLocalName);
  if (!ch) return '';
  return getAttr(ch, 'val');
}

function renderNodes(nodes: OrderedNode[]): string {
  return nodes.map(renderNode).join('');
}

function renderNode(node: OrderedNode): string {
  if ('#text' in node) {
    return mapMathText(String(node['#text'] ?? ''));
  }
  const tag = getTagName(node);
  const local = tag.includes(':') ? tag.split(':').pop()! : tag;
  const children = getChildren(node);

  switch (local) {
    case 'oMathPara':
    case 'oMath':
    case 'e':
    case 'num':
    case 'den':
    case 'deg':
    case 'sub':
    case 'sup':
    case 'lim':
    case 'fName':
      return renderNodes(children);

    case 'r': {
      const rPr = findChild(children, 'rPr');
      const scr = getValAttr(rPr, 'scr');
      const sty = getValAttr(rPr, 'sty');
      const tNodes = findChildren(children, 't');
      const rawText =
        tNodes.length > 0
          ? tNodes.map((t) => renderNodes(getChildren(t))).join('')
          : renderNodes(children);
      if (scr === 'double-struck' && rawText.trim().length > 0) {
        const trimmed = rawText.trim();
        if (DOUBLE_STRUCK_LETTERS.has(trimmed)) {
          return `\\mathbb{${trimmed}}`;
        }
        return `\\mathbb{${trimmed}}`;
      }
      if (scr === 'script' && rawText.trim().length > 0) {
        return `\\mathcal{${rawText.trim()}}`;
      }
      if (sty === 'b' && /^[A-Za-z0-9]+$/.test(rawText.trim())) {
        return `\\mathbf{${rawText.trim()}}`;
      }
      return rawText;
    }

    case 't':
      return renderNodes(children);

    case 'f': {
      const num = findChild(children, 'num');
      const den = findChild(children, 'den');
      return `\\frac{${num ? renderNode(num) : ''}}{${den ? renderNode(den) : ''}}`;
    }

    case 'rad': {
      const radPr = findChild(children, 'radPr');
      const degHide = getValAttr(radPr, 'degHide');
      const deg = findChild(children, 'deg');
      const e = findChild(children, 'e');
      const degStr = degHide === 'on' || degHide === '1' ? '' : deg ? renderNode(deg).trim() : '';
      const baseStr = e ? renderNode(e) : '';
      return degStr ? `\\sqrt[${degStr}]{${baseStr}}` : `\\sqrt{${baseStr}}`;
    }

    case 'sSup': {
      const e = findChild(children, 'e');
      const sup = findChild(children, 'sup');
      return `{${e ? renderNode(e) : ''}}^{${sup ? renderNode(sup) : ''}}`;
    }

    case 'sSub': {
      const e = findChild(children, 'e');
      const sub = findChild(children, 'sub');
      return `{${e ? renderNode(e) : ''}}_{${sub ? renderNode(sub) : ''}}`;
    }

    case 'sSubSup': {
      const e = findChild(children, 'e');
      const sub = findChild(children, 'sub');
      const sup = findChild(children, 'sup');
      return `{${e ? renderNode(e) : ''}}_{${sub ? renderNode(sub) : ''}}^{${sup ? renderNode(sup) : ''}}`;
    }

    case 'sPre': {
      const e = findChild(children, 'e');
      const sub = findChild(children, 'sub');
      const sup = findChild(children, 'sup');
      return `{}_{${sub ? renderNode(sub) : ''}}^{${sup ? renderNode(sup) : ''}}{${e ? renderNode(e) : ''}}`;
    }

    case 'd': {
      const dPr = findChild(children, 'dPr');
      const beg = getValAttr(dPr, 'begChr') || '(';
      const end = getValAttr(dPr, 'endChr') || ')';
      const sepNode = dPr ? findChild(getChildren(dPr), 'sepChr') : undefined;
      const sep = sepNode ? getAttr(sepNode, 'val') : ',';
      const eNodes = findChildren(children, 'e');
      // Detect system of equations: { with eqArr or matrix inside and no closing delimiter
      if (beg === '{' && (end === '' || end === ' ') && eNodes.length === 1) {
        const innerChildren = getChildren(eNodes[0]);
        const eqArr = findChild(innerChildren, 'eqArr');
        const mat = findChild(innerChildren, 'm');
        if (eqArr) {
          const rows = findChildren(getChildren(eqArr), 'e').map(renderNode);
          return `\\begin{cases}${rows.join(' \\\\ ')}\\end{cases}`;
        }
        if (mat) {
          const rows = findChildren(getChildren(mat), 'mr').map((mr) =>
            findChildren(getChildren(mr), 'e').map(renderNode).join(' & '),
          );
          return `\\begin{cases}${rows.join(' \\\\ ')}\\end{cases}`;
        }
      }
      const es = eNodes.map(renderNode);
      const mapDelim = (d: string) => (d === '{' || d === '}' ? `\\${d}` : d === '' || d === ' ' ? '.' : d);
      return `\\left${mapDelim(beg)}${es.join(sep)}\\right${mapDelim(end)}`;
    }

    case 'nary': {
      const pr = findChild(children, 'naryPr');
      const chr = getValAttr(pr, 'chr') || '\u222B';
      const opMap: Record<string, string> = {
        '\u222B': '\\int',
        '\u2211': '\\sum',
        '\u220F': '\\prod',
        '\u222C': '\\iint',
        '\u222D': '\\iiint',
        '\u222E': '\\oint',
      };
      const op = opMap[chr] || mapMathText(chr);
      const sub = findChild(children, 'sub');
      const sup = findChild(children, 'sup');
      const e = findChild(children, 'e');
      const subStr = sub ? renderNode(sub).trim() : '';
      const supStr = sup ? renderNode(sup).trim() : '';
      return `${op}${subStr ? `_{${subStr}}` : ''}${supStr ? `^{${supStr}}` : ''} ${e ? renderNode(e) : ''}`;
    }

    case 'func': {
      const fName = findChild(children, 'fName');
      const e = findChild(children, 'e');
      const fn = (fName ? renderNode(fName) : '').trim();
      const known = new Set(['sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lim', 'min', 'max', 'exp', 'arcsin', 'arccos', 'arctan']);
      const fnTex = known.has(fn) ? `\\${fn}` : `\\operatorname{${fn}}`;
      return `${fnTex} ${e ? renderNode(e) : ''}`;
    }

    case 'limLow': {
      const e = findChild(children, 'e');
      const lim = findChild(children, 'lim');
      return `${e ? renderNode(e) : ''}_{${lim ? renderNode(lim) : ''}}`;
    }

    case 'limUpp': {
      const e = findChild(children, 'e');
      const lim = findChild(children, 'lim');
      return `${e ? renderNode(e) : ''}^{${lim ? renderNode(lim) : ''}}`;
    }

    case 'acc': {
      const pr = findChild(children, 'accPr');
      const chr = getValAttr(pr, 'chr') || '\u0302';
      const e = findChild(children, 'e');
      const inner = e ? renderNode(e) : '';
      if (chr === '\u20D7' || chr === '\u2192') return `\\overrightarrow{${inner}}`;
      if (chr === '\u0304' || chr === '\u00AF') return `\\overline{${inner}}`;
      if (chr === '\u0303' || chr === '~') return `\\tilde{${inner}}`;
      return `\\widehat{${inner}}`;
    }

    case 'bar': {
      const pr = findChild(children, 'barPr');
      const pos = getValAttr(pr, 'pos');
      const e = findChild(children, 'e');
      const inner = e ? renderNode(e) : '';
      return pos === 'bot' ? `\\underline{${inner}}` : `\\overline{${inner}}`;
    }

    case 'm': {
      const rows = findChildren(children, 'mr').map((mr) =>
        findChildren(getChildren(mr), 'e').map(renderNode).join(' & '),
      );
      return `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}`;
    }

    case 'eqArr': {
      const rows = findChildren(children, 'e').map(renderNode);
      return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`;
    }

    case 'rPr':
    case 'ctrlPr':
    case 'fPr':
    case 'radPr':
    case 'dPr':
    case 'naryPr':
    case 'accPr':
    case 'barPr':
    case 'mPr':
    case 'oMathParaPr':
      return '';

    default:
      return renderNodes(children);
  }
}

export function ommlNodeToLatex(node: OrderedNode): string {
  const latex = renderNode(node).replace(/\s+/g, ' ').trim();
  return latex;
}
