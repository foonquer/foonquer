/** 테스트용 JPEG: EXIF에 촬영 시각("YYYY:MM:DD HH:MM:SS", 한국 시간)·GPS 위치를 담는다 (big-endian TIFF) */
export function jpegWithExif(meta: { takenAt?: Date; lat?: number; lng?: number }): Buffer {
  const tiff = Buffer.alloc(200);
  tiff.write('MM', 0, 'ascii');
  tiff.writeUInt16BE(0x2a, 2);
  tiff.writeUInt32BE(8, 4);

  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    tiff.writeUInt16BE(tag, at);
    tiff.writeUInt16BE(type, at + 2);
    tiff.writeUInt32BE(count, at + 4);
    tiff.writeUInt32BE(value, at + 8);
  };
  // IFD0 (8): Exif IFD 포인터, GPS IFD 포인터
  tiff.writeUInt16BE(2, 8);
  entry(10, 0x8769, 4, 1, 38);
  entry(22, 0x8825, 4, 1, 76);
  // Exif IFD (38): DateTimeOriginal
  if (meta.takenAt) {
    tiff.writeUInt16BE(1, 38);
    entry(40, 0x9003, 2, 20, 56);
    const kst = new Date(meta.takenAt.getTime() + 9 * 3600_000).toISOString();
    tiff.write(`${kst.slice(0, 10).replaceAll('-', ':')} ${kst.slice(11, 19)}\0`, 56, 'ascii');
  }
  // GPS IFD (76): N/E + 도·분·초
  if (meta.lat !== undefined && meta.lng !== undefined) {
    tiff.writeUInt16BE(4, 76);
    entry(78, 0x0001, 2, 2, 0);
    tiff.write('N\0', 86, 'ascii');
    entry(90, 0x0002, 5, 3, 130);
    entry(102, 0x0003, 2, 2, 0);
    tiff.write('E\0', 110, 'ascii');
    entry(114, 0x0004, 5, 3, 154);
    const dms = (v: number, at: number) => {
      const d = Math.floor(v);
      const m = Math.floor((v - d) * 60);
      const s = Math.round(((v - d) * 60 - m) * 60 * 1000);
      [d, 1, m, 1, s, 1000].forEach((n, i) => tiff.writeUInt32BE(n, at + i * 4));
    };
    dms(meta.lat, 130);
    dms(meta.lng, 154);
  }
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(app1.length + 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    len,
    app1,
    Buffer.from([0xff, 0xd9]),
  ]);
}
