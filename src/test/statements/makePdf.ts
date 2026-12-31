import { createHash, randomBytes } from 'node:crypto';

/** Just enough of a PDF writer to make sample statements: Helvetica text at given places, with a password. */
export interface Text { text: string; x: number; y: number; size?: number; isSideways?: boolean }

const PADDING = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest();

function rc4(key: Buffer, data: Buffer) {
  const state = Array.from({ length: 256 }, (_, index) => index);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + state[i] + key[i % key.length]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(data.map((byte) => {
    i = (i + 1) & 255;
    j = (j + state[i]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
    return byte ^ state[(state[i] + state[j]) & 255];
  }));
}
/** Twenty rounds, each with the key changed a little, as the PDF standard asks. */
const rounds = (key: Buffer, data: Buffer) => Array.from({ length: 20 }, (_, round) => round).reduce((result, round) => rc4(Buffer.from(key.map((byte) => byte ^ round)), result), data);

function protect(password: string, id: Buffer) {
  const padded = Buffer.concat([Buffer.from(password, 'latin1'), PADDING]).subarray(0, 32);
  let ownerKey = md5(padded);
  for (let round = 0; round < 50; round += 1) ownerKey = md5(ownerKey);
  const owner = rounds(ownerKey, padded);
  const rights = Buffer.from([0xfc, 0xff, 0xff, 0xff]);
  let key = md5(padded, owner, rights, id);
  for (let round = 0; round < 50; round += 1) key = md5(key);
  const user = Buffer.concat([rounds(key, md5(PADDING, id)), Buffer.alloc(16)]);
  return {
    dictionary: `<< /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> >>`,
    lock: (object: number, data: Buffer) => rc4(md5(key, Buffer.from([object & 255, object >> 8, 0, 0, 0])), data),
  };
}

export function makePdf(pages: Text[][], password = ''): Uint8Array<ArrayBuffer> {
  const id = randomBytes(16);
  const lock = password ? protect(password, id) : null;
  const streams = pages.map((texts) => Buffer.from(texts.map(({ text, x, y, size = 7, isSideways }) => (
    `BT /F1 ${size} Tf ${isSideways ? `0 1 -1 0 ${x} ${y}` : `1 0 0 1 ${x} ${y}`} Tm (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`
  )).join('\n'), 'latin1'));
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] >>`),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    ...streams.flatMap((stream, index) => {
      const number = 5 + index * 2;
      const data = lock ? lock.lock(number, stream) : stream;
      return [
        Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${number} 0 R >>`),
        Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]),
      ];
    }),
    ...(lock ? [Buffer.from(lock.dictionary)] : []),
  ];
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let size = parts[0].length;
  objects.forEach((body, index) => {
    const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    offsets.push(size);
    size += object.length;
    parts.push(object);
  });
  const encrypt = lock ? ` /Encrypt ${objects.length} 0 R` : '';
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} /ID [<${id.toString('hex')}> <${id.toString('hex')}>] >>\nstartxref\n${size}\n%%EOF\n`));
  return Uint8Array.from(Buffer.concat(parts));
}
