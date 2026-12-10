import { describe, expect, it } from 'vitest';
import { parseExif } from '../../src/lib/exif';
import { jpegWithExif } from '../helpers/exif-jpeg';

const view = (b: Buffer) => new DataView(b.buffer, b.byteOffset, b.byteLength);

describe('서버 EXIF 읽기', () => {
  it('촬영 시각(한국 시간)과 GPS 위치를 읽는다', () => {
    const takenAt = new Date('2026-12-10T03:04:05Z');
    expect(parseExif(view(jpegWithExif({ takenAt, lat: 37.5035875, lng: 126.9570469 })))).toEqual({
      takenAt: '2026-12-10T12:04:05+09:00',
      lat: 37.503588,
      lng: 126.957047,
    });
  });

  it('위치가 지워진 사진은 시각만, JPEG가 아니면 빈 값', () => {
    expect(parseExif(view(jpegWithExif({ takenAt: new Date('2026-12-10T03:04:05Z') })))).toEqual({
      takenAt: '2026-12-10T12:04:05+09:00',
    });
    expect(parseExif(view(Buffer.from('not a jpeg')))).toEqual({});
  });
});
