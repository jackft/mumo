// Text that is code or JSON goes in a CDATA section, so quotes, `<` and `&`
// stay readable in the file. The sections are put in AFTER the XML is built:
// the builder's own CDATA support indents around them, and that whitespace
// would be read back as part of the text.

const MARK = 'mumo-cdata'

export interface CdataSections {
  /** A stand-in for `text`, to use as an element's text while building. */
  hold(text: string): string
  /** Replace every stand-in in the built XML by its CDATA section. */
  fill(xml: string): string
}

export function cdataSections(nonce: string): CdataSections {
  const held: string[] = []
  const standIn = new RegExp(`${MARK}:${nonce}:(\\d+);`, 'g')
  return {
    hold: text => `${MARK}:${nonce}:${held.push(text) - 1};`,
    // "]]>" would end the section early, so it is split across two
    fill: xml => xml.replace(standIn, (_, index: string) =>
      `<![CDATA[${held[Number(index)]!.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`),
  }
}
