/**
 * Black-and-white pictures in the encodings office and archive scanners write: CCITT Group 4
 * fax (ITU-T T.6) and JBIG2 (ITU-T T.88) — for the OCR suites, FR-208. Never for production.
 *
 * Nothing in the engines image encodes either, and the usual JBIG2 tools are GPL or AGPL, so
 * the suites' scans are encoded here. T.6 is small enough to write out: each row is coded
 * against the row above it, as a handful of modes and the modified Huffman run lengths of
 * T.4. JBIG2's generic region in MMR mode is that same coding behind a few segment headers.
 *
 * Whether these tables are right is not asserted by reading them: PDFium decodes what they
 * produce, in the rasteriser's suite, and the pixels it draws are compared with the pixels
 * encoded.
 */

/** A picture as the suites hold one; only 1-bit grey is coded here. Structurally `Pixels` in `scans.ts`. */
interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 3;
  readonly bitsPerComponent: 1 | 8;
  readonly data: Uint8Array;
}

/** T.4 Table 2: terminating codes for runs of 0 to 63 white pixels. */
const WHITE_TERMINATING = [
  '00110101', '000111', '0111', '1000', '1011', '1100', '1110', '1111', '10011', '10100', '00111', '01000',
  '001000', '000011', '110100', '110101', '101010', '101011', '0100111', '0001100', '0001000', '0010111',
  '0000011', '0000100', '0101000', '0101011', '0010011', '0100100', '0011000', '00000010', '00000011',
  '00011010', '00011011', '00010010', '00010011', '00010100', '00010101', '00010110', '00010111', '00101000',
  '00101001', '00101010', '00101011', '00101100', '00101101', '00000100', '00000101', '00001010', '00001011',
  '01010010', '01010011', '01010100', '01010101', '00100100', '00100101', '01011000', '01011001', '01011010',
  '01011011', '01001010', '01001011', '00110010', '00110011', '00110100',
] as const;

/** T.4 Table 2: terminating codes for runs of 0 to 63 black pixels. */
const BLACK_TERMINATING = [
  '0000110111', '010', '11', '10', '011', '0011', '0010', '00011', '000101', '000100', '0000100', '0000101',
  '0000111', '00000100', '00000111', '000011000', '0000010111', '0000011000', '0000001000', '00001100111',
  '00001101000', '00001101100', '00000110111', '00000101000', '00000010111', '00000011000', '000011001010',
  '000011001011', '000011001100', '000011001101', '000001101000', '000001101001', '000001101010',
  '000001101011', '000011010010', '000011010011', '000011010100', '000011010101', '000011010110',
  '000011010111', '000001101100', '000001101101', '000011011010', '000011011011', '000001010100',
  '000001010101', '000001010110', '000001010111', '000001100100', '000001100101', '000001010010',
  '000001010011', '000000100100', '000000110111', '000000111000', '000000100111', '000000101000',
  '000001011000', '000001011001', '000000101011', '000000101100', '000001011010', '000001100110',
  '000001100111',
] as const;

/** T.4 Table 3: make-up codes for runs of 64 to 1,728 white pixels, in steps of 64. */
const WHITE_MAKEUP = [
  '11011', '10010', '010111', '0110111', '00110110', '00110111', '01100100', '01100101', '01101000', '01100111',
  '011001100', '011001101', '011010010', '011010011', '011010100', '011010101', '011010110', '011010111',
  '011011000', '011011001', '011011010', '011011011', '010011000', '010011001', '010011010', '011000',
  '010011011',
] as const;

/** T.4 Table 3: make-up codes for runs of 64 to 1,728 black pixels, in steps of 64. */
const BLACK_MAKEUP = [
  '0000001111', '000011001000', '000011001001', '000001011011', '000000110011', '000000110100',
  '000000110101', '0000001101100', '0000001101101', '0000001001010', '0000001001011', '0000001001100',
  '0000001001101', '0000001110010', '0000001110011', '0000001110100', '0000001110101', '0000001110110',
  '0000001110111', '0000001010010', '0000001010011', '0000001010100', '0000001010101', '0000001011010',
  '0000001011011', '0000001100100', '0000001100101',
] as const;

/** T.4 Table 4: make-up codes shared by both colours, for 1,792 to 2,560 pixels. */
const EXTENDED_MAKEUP = [
  '00000001000', '00000001100', '00000001101', '000000010010', '000000010011', '000000010100', '000000010101',
  '000000010110', '000000010111', '000000011100', '000000011101', '000000011110', '000000011111',
] as const;

/** T.6 Table 1: the two-dimensional coding modes. */
const PASS = '0001';
const HORIZONTAL = '001';
const VERTICAL: Readonly<Record<number, string>> = { [-3]: '0000010', [-2]: '000010', [-1]: '010', 0: '1', 1: '011', 2: '000011', 3: '0000011' };
const END_OF_FACSIMILE_BLOCK = '000000000001000000000001';

/** Every code table, for the suite that checks each is prefix-free. */
export const FAX_CODE_TABLES = {
  WHITE_TERMINATING,
  BLACK_TERMINATING,
  WHITE_MAKEUP: [...WHITE_MAKEUP, ...EXTENDED_MAKEUP],
  BLACK_MAKEUP: [...BLACK_MAKEUP, ...EXTENDED_MAKEUP],
  MODES: [PASS, HORIZONTAL, ...Object.values(VERTICAL)],
} as const;

class Bits {
  private readonly bytes: number[] = [];
  private current = 0;
  private used = 0;

  write(code: string): void {
    for (const bit of code) {
      this.current = (this.current << 1) | (bit === '1' ? 1 : 0);
      this.used += 1;
      if (this.used === 8) {
        this.bytes.push(this.current);
        this.current = 0;
        this.used = 0;
      }
    }
  }

  finish(): Uint8Array {
    if (this.used > 0) this.bytes.push(this.current << (8 - this.used));
    return Uint8Array.from(this.bytes);
  }
}

function writeRun(bits: Bits, length: number, black: boolean): void {
  let remaining = length;
  const makeup = (n: number): string => {
    const step = n / 64 - 1;
    const table = black ? BLACK_MAKEUP : WHITE_MAKEUP;
    return (step < table.length ? table[step] : EXTENDED_MAKEUP[step - table.length]) ?? '';
  };
  while (remaining >= 2560) {
    bits.write(makeup(2560));
    remaining -= 2560;
  }
  if (remaining >= 64) {
    const chunk = remaining - (remaining % 64);
    bits.write(makeup(chunk));
    remaining -= chunk;
  }
  bits.write((black ? BLACK_TERMINATING : WHITE_TERMINATING)[remaining] ?? '');
}

/** Whether a pixel of a 1-bit picture is black: a 0 bit, as a scan stores it with `BlackIs1` false. */
function blackAt(picture: Pixels, x: number, y: number): boolean {
  const rowBytes = Math.ceil(picture.width / 8);
  return (((picture.data[y * rowBytes + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1) === 0;
}

/**
 * A 1-bit picture, 0 as black, coded as T.6 (CCITT Group 4), ending with the end-of-facsimile
 * block. What a PDF stores behind `/CCITTFaxDecode` with `/K -1`, and what JBIG2 stores in a
 * generic region coded with MMR.
 */
export function group4(picture: Pixels): Uint8Array {
  if (picture.bitsPerComponent !== 1 || picture.channels !== 1) throw new Error('group4 codes 1-bit grey');
  const { width, height } = picture;
  const bits = new Bits();
  let reference: boolean[] = new Array<boolean>(width).fill(false);
  // The next changing element after `from`: a pixel whose colour differs from the one before
  // it, with an imaginary white pixel before the row. The row's width where there is none.
  const nextChange = (row: readonly boolean[], from: number): number => {
    for (let x = Math.max(0, from + 1); x < width; x += 1) if ((row[x] ?? false) !== (x === 0 ? false : (row[x - 1] ?? false))) return x;
    return width;
  };
  for (let y = 0; y < height; y += 1) {
    const row = Array.from({ length: width }, (_, x) => blackAt(picture, x, y));
    let a0 = -1;
    let black = false;
    while (a0 < width) {
      const a1 = nextChange(row, a0);
      let b1 = nextChange(reference, a0);
      if (b1 < width && (reference[b1] ?? false) === black) b1 = nextChange(reference, b1);
      const b2 = nextChange(reference, b1);
      if (b2 < a1) {
        bits.write(PASS);
        a0 = b2;
      } else if (Math.abs(a1 - b1) <= 3) {
        bits.write(VERTICAL[a1 - b1] ?? '');
        a0 = a1;
        black = !black;
      } else {
        const a2 = nextChange(row, a1);
        bits.write(HORIZONTAL);
        writeRun(bits, a1 - Math.max(a0, 0), black);
        writeRun(bits, a2 - a1, !black);
        a0 = a2;
      }
    }
    reference = row;
  }
  bits.write(END_OF_FACSIMILE_BLOCK);
  return bits.finish();
}

const SEGMENT_PAGE_INFORMATION = 48; // config-exempt: T.88 7.3 segment type
const SEGMENT_IMMEDIATE_LOSSLESS_GENERIC_REGION = 39; // config-exempt: T.88 7.3 segment type

function segment(number: number, type: number, data: Uint8Array): Uint8Array {
  const header = new Uint8Array(11);
  const view = new DataView(header.buffer);
  view.setUint32(0, number);
  header[4] = type; // one-byte page association, not deferred
  header[5] = 0; // refers to no other segment
  header[6] = 1; // page 1
  view.setUint32(7, data.length);
  return Uint8Array.from([...header, ...data]);
}

/**
 * A 1-bit picture, 0 as black, as the JBIG2 a PDF stores behind `/JBIG2Decode`: the embedded
 * organisation, with no file header and no end-of-page segment (ISO 32000-1 7.4.7), one page
 * holding one generic region coded with MMR.
 */
export function jbig2(picture: Pixels): Uint8Array {
  const page = new Uint8Array(19);
  const pageView = new DataView(page.buffer);
  pageView.setUint32(0, picture.width);
  pageView.setUint32(4, picture.height);
  // Resolution unknown (0), flags 0: white default, OR combination; no striping.
  const region = new Uint8Array(18);
  const regionView = new DataView(region.buffer);
  regionView.setUint32(0, picture.width);
  regionView.setUint32(4, picture.height);
  // At (0, 0), combined by OR; then the generic region's flags: MMR.
  region[17] = 0x01;
  const coded = group4(picture);
  return Uint8Array.from([
    ...segment(0, SEGMENT_PAGE_INFORMATION, page),
    ...segment(1, SEGMENT_IMMEDIATE_LOSSLESS_GENERIC_REGION, Uint8Array.from([...region, ...coded])),
  ]);
}
