import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { readReceipt } from '../../src/modules/visit/receipt-ocr';
import { flushReceiptChecks } from '../../src/modules/visit/visit.service';
import { resetDb } from '../helpers/db';
import {
  bearer,
  createActiveSeason,
  createMember,
  createRestaurant,
  createVisit,
} from '../helpers/fixtures';
import * as storage from '../../src/lib/storage';
import { resetStorageMock } from '../helpers/storage-mock';

vi.mock('../../src/lib/storage', async () =>
  (await import('../helpers/storage-mock.js')).storageMock(),
);
vi.mock('../../src/modules/visit/receipt-ocr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/modules/visit/receipt-ocr')>()),
  readReceipt: vi.fn(),
}));

const app = createApp();

beforeEach(async () => {
  await resetDb();
  resetStorageMock(storage);
});

afterEach(async () => {
  await flushReceiptChecks();
  vi.clearAllMocks();
});

/** 가게 좌표에서 북쪽으로 dM 미터 떨어진 점 */
function north(lat: number, dM: number) {
  return lat + dM / 111_195;
}

async function setup() {
  const season = await createActiveSeason(3);
  const me = await createMember();
  const restaurant = await createRestaurant({ name: '옛날손칼국수', businessNo: '1234567890' });
  await prisma.memberLocalRegion.create({
    data: {
      userId: me.id,
      regionId: restaurant.regionId,
      sigunguId: restaurant.sigunguId,
      sortOrder: 0,
    },
  });
  return { season, me, restaurant, lat: restaurant.lat.toNumber(), lng: restaurant.lng.toNumber() };
}

describe('VISIT-01·02 현장 인증', () => {
  describe('음식 사진 확인 (Gemini)', () => {
    type Answer = { isFood: boolean; dish: string | null; categoryFit: string };
    const FOOD: Answer = { isFood: true, dish: '칼국수', categoryFit: 'FITS' };
    const gemini = (answer: Answer | 'error') =>
      vi.fn(() =>
        Promise.resolve(
          answer === 'error'
            ? new Response('down', { status: 503 })
            : Response.json({
                candidates: [
                  {
                    content: {
                      parts: [{ text: JSON.stringify({ ...answer, reason: '테스트' }) }],
                    },
                  },
                ],
              }),
        ),
      );

    beforeEach(() => {
      env.GEMINI_API_KEY = 'test-key';
    });
    afterEach(() => {
      env.GEMINI_API_KEY = undefined;
      vi.unstubAllGlobals();
    });

    async function readyCheck() {
      const { me, restaurant, lat, lng } = await setup();
      const check = await request(app)
        .post('/api/v1/visit-verifications/location-checks')
        .set('Authorization', bearer(me.id))
        .send({ restaurantId: Number(restaurant.id), lat, lng, accuracyM: 10 });
      const id = check.body.data.verificationId as number;
      here = { captureLat: lat, captureLng: lng };
      return { me, id };
    }
    let here = {};
    const send = (userId: bigint, id: number) =>
      request(app)
        .post(`/api/v1/visit-verifications/${id}/on-site`)
        .set('Authorization', bearer(userId))
        .send({ sitePhotoKey: `site/${userId}/${randomUUID()}.jpg`, ...here });

    it('음식이 아니면 PHOTO_UNCLEAR로 막고, 위치 확인은 남아 다른 사진으로 다시 할 수 있다', async () => {
      const { me, id } = await readyCheck();
      const fetch = gemini({ isFood: false, dish: null, categoryFit: 'FITS' });
      vi.stubGlobal('fetch', fetch);
      const bad = await send(me.id, id);
      expect(bad.status).toBe(422);
      expect(bad.body.code).toBe('PHOTO_UNCLEAR');
      // 사진을 그대로 Gemini에 보낸다
      const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toContain(':generateContent');
      const [image, prompt] = JSON.parse(init.body as string).contents[0].parts;
      expect(image.inline_data.mime_type).toBe('image/jpeg');
      // 가게 종류를 같이 알려 준다
      expect(prompt.text).toContain('가게: "옛날손칼국수" · 가게 종류: 한식');
      expect((await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).status).toBe(
        'L',
      );

      vi.stubGlobal('fetch', gemini(FOOD));
      // AI가 본 음식 이름을 같이 준다
      expect((await send(me.id, id)).body.data).toMatchObject({
        status: 'VERIFIED',
        dish: '칼국수',
      });
    });

    it('가게 종류에서 나올 수 없는 음식이 분명하면 PHOTO_WRONG_FOOD, 애매하면 통과', async () => {
      const { me, id } = await readyCheck();
      vi.stubGlobal('fetch', gemini({ isFood: true, dish: '초밥', categoryFit: 'MISMATCH' }));
      const bad = await send(me.id, id);
      expect(bad.status).toBe(422);
      expect(bad.body.code).toBe('PHOTO_WRONG_FOOD');
      expect(bad.body.message).toBe(
        '사진 속 초밥이 한식 가게에서 나올 음식으로 보이지 않아요. 이 가게에서 먹은 음식을 찍어 주세요.',
      );

      vi.stubGlobal('fetch', gemini({ isFood: true, dish: '돈가스', categoryFit: 'UNSURE' }));
      expect((await send(me.id, id)).body.data).toMatchObject({ status: 'VERIFIED' });
    });

    it('기타 가게는 무슨 음식이든 종류로 막지 않는다', async () => {
      const { me, id } = await readyCheck();
      await prisma.restaurant.updateMany({ data: { categoryId: 12 } });
      vi.stubGlobal('fetch', gemini({ isFood: true, dish: '초밥', categoryFit: 'MISMATCH' }));
      expect((await send(me.id, id)).body.data).toMatchObject({ status: 'VERIFIED' });
    });

    it('사진 속 음식이 가게 메뉴에 있으면 검색으로 확인해 menuMatched, 없거나 못 찾아도 인증은 된다', async () => {
      const reply = (text: string) =>
        Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
      const run = async (menuText: string) => {
        const { me, id } = await readyCheck();
        const fetch = vi.fn((_url: string, init: RequestInit) => {
          const body = JSON.parse(init.body as string) as { tools?: unknown[] };
          return Promise.resolve(
            body.tools ? reply(menuText) : reply(JSON.stringify({ ...FOOD, reason: '테스트' })),
          );
        });
        vi.stubGlobal('fetch', fetch);
        const res = await send(me.id, id);
        return { res, fetch };
      };

      const yes = await run('찾아봤어요.\n{"menuFound": true, "dishOnMenu": "YES"}');
      expect(yes.res.body.data).toMatchObject({
        status: 'VERIFIED',
        dish: '칼국수',
        menuMatched: true,
      });
      // 두 번째 호출은 구글 검색 도구를 켜고, 가게 이름과 본 음식을 묻는다
      const [, init] = yes.fetch.mock.calls[1];
      const body = JSON.parse(init.body as string);
      expect(body.tools).toEqual([{ google_search: {} }]);
      expect(body.contents[0].parts[0].text).toContain('가게: "옛날손칼국수"');
      expect(body.contents[0].parts[0].text).toContain('"칼국수"');

      vi.unstubAllGlobals();
      await resetDb();
      const no = await run('{"menuFound": true, "dishOnMenu": "NO"}');
      expect(no.res.body.data).toMatchObject({ status: 'VERIFIED', menuMatched: false });
    });

    it('시연용 가게는 검색하지 않고, 가게 종류(한식)에 맞는 음식이면 메뉴 확인', async () => {
      const { me, id } = await readyCheck();
      await prisma.restaurant.updateMany({ data: { categoryDetail: 'DEMO 시연용' } });
      const fetch = gemini(FOOD);
      vi.stubGlobal('fetch', fetch);
      expect((await send(me.id, id)).body.data).toMatchObject({
        status: 'VERIFIED',
        dish: '칼국수',
        menuMatched: true,
      });
      // 음식 사진 확인 한 번만 (구글 검색 없음)
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('Gemini가 안 되면 막지 않는다', async () => {
      const { me, id } = await readyCheck();
      vi.stubGlobal('fetch', gemini('error'));
      expect((await send(me.id, id)).body.data).toMatchObject({ status: 'VERIFIED' });
    });
  });

  it('100m 안이면 위치 확인 → 음식 사진으로 인증 완료(V), 방문 인증 +50P·로컬·시즌을 채운다', async () => {
    const { season, me, restaurant, lat, lng } = await setup();
    const check = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat: north(lat, 42), lng, accuracyM: 15 });
    expect(check.status).toBe(201);
    expect(check.body.data).toMatchObject({ distanceM: 42, allowedM: 100 });
    // 가게에 도착해 확인하고 다 먹은 뒤 사진을 올릴 수 있게 2시간
    const expiresInMin = (Date.parse(check.body.data.expiresAt) - Date.now()) / 60_000;
    expect(expiresInMin).toBeGreaterThan(119);
    expect(expiresInMin).toBeLessThanOrEqual(120);
    const id = check.body.data.verificationId as number;

    // 1시간 반 뒤에 올려도 된다
    await prisma.visit.update({
      where: { id: BigInt(id) },
      data: { checkinAt: new Date(Date.now() - 90 * 60_000) },
    });
    const photo = await request(app)
      .post(`/api/v1/visit-verifications/${id}/on-site`)
      .set('Authorization', bearer(me.id))
      .send({
        sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
        captureLat: lat,
        captureLng: lng,
      });
    expect(photo.status).toBe(200);
    expect(photo.body.data).toMatchObject({ status: 'VERIFIED', reward: { point: 50 } });

    const visit = await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(visit).toMatchObject({ status: 'V', seasonId: season.id, isLocal: true });
    const stat = await prisma.restaurantStat.findUniqueOrThrow({
      where: { restaurantId: restaurant.id },
    });
    expect(stat).toMatchObject({ visitCount: 1, localVisitCount: 1, visitorCount: 1 });

    const result = await request(app)
      .get(`/api/v1/visit-verifications/${id}`)
      .set('Authorization', bearer(me.id));
    expect(result.body.data).toMatchObject({
      method: 'ON_SITE',
      status: 'VERIFIED',
      canRate: true,
    });
    expect(result.body.data.sitePhotoUrl).toMatch(/^https:\/\/signed\.test\/site\//);

    // 별점을 남기기 전에는 같은 가게를 다시 인증할 수 없다
    const again = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat, lng });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('VISIT_PENDING_RATING');
    expect(again.body.data.verificationId).toBe(id);
  });

  it('위치 확인 뒤 대기 시간(ONSITE_MIN_STAY_SEC) 전에는 409 ONSITE_STAY_TOO_SHORT와 남은 시간, 지나면 인증', async () => {
    const before = env.ONSITE_MIN_STAY_SEC;
    env.ONSITE_MIN_STAY_SEC = 600;
    try {
      const { me, restaurant, lat, lng } = await setup();
      const check = await request(app)
        .post('/api/v1/visit-verifications/location-checks')
        .set('Authorization', bearer(me.id))
        .send({ restaurantId: Number(restaurant.id), lat, lng });
      expect(check.body.data.stayRemainingSec).toBe(600);
      const openInMin = (Date.parse(check.body.data.photoAvailableAt) - Date.now()) / 60_000;
      expect(openInMin).toBeGreaterThan(9.9);
      expect(openInMin).toBeLessThanOrEqual(10);
      const id = check.body.data.verificationId as number;
      const send = () =>
        request(app)
          .post(`/api/v1/visit-verifications/${id}/on-site`)
          .set('Authorization', bearer(me.id))
          .send({
            sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
            captureLat: lat,
            captureLng: lng,
          });

      // 7분 뒤: 3분 남음 (앱을 다시 열면 VISIT-04로 남은 시간을 다시 받는다)
      await prisma.visit.update({
        where: { id: BigInt(id) },
        data: { checkinAt: new Date(Date.now() - 7 * 60_000) },
      });
      const early = await send();
      expect(early.status).toBe(409);
      expect(early.body.code).toBe('ONSITE_STAY_TOO_SHORT');
      expect(early.body.message).toBe('식사 후 3분 뒤에 인증할 수 있어요.');
      expect(early.body.data.remainingSec).toBeGreaterThan(170);
      expect(early.body.data.remainingSec).toBeLessThanOrEqual(180);
      const status = await request(app)
        .get(`/api/v1/visit-verifications/${id}`)
        .set('Authorization', bearer(me.id));
      expect(status.body.data.onSite.stayRemainingSec).toBeLessThanOrEqual(180);
      expect(status.body.data.onSite.photoAvailableAt).toBe(early.body.data.photoAvailableAt);

      // 10분이 지나면 인증 (2시간 안)
      await prisma.visit.update({
        where: { id: BigInt(id) },
        data: { checkinAt: new Date(Date.now() - 11 * 60_000) },
      });
      const ok = await send();
      expect(ok.status).toBe(200);
      expect(ok.body.data.status).toBe('VERIFIED');
    } finally {
      env.ONSITE_MIN_STAY_SEC = before;
    }
  });

  it('시연용 가게(DEMO 시연용)는 대기 시간이 5초', async () => {
    const before = env.ONSITE_MIN_STAY_SEC;
    env.ONSITE_MIN_STAY_SEC = 600;
    try {
      const { me, restaurant, lat, lng } = await setup();
      await prisma.restaurant.update({
        where: { id: restaurant.id },
        data: { categoryDetail: 'DEMO 시연용' },
      });
      const check = await request(app)
        .post('/api/v1/visit-verifications/location-checks')
        .set('Authorization', bearer(me.id))
        .send({ restaurantId: Number(restaurant.id), lat, lng });
      expect(check.body.data.stayRemainingSec).toBe(5);
      const id = check.body.data.verificationId as number;
      await prisma.visit.update({
        where: { id: BigInt(id) },
        data: { checkinAt: new Date(Date.now() - 6_000) },
      });
      const ok = await request(app)
        .post(`/api/v1/visit-verifications/${id}/on-site`)
        .set('Authorization', bearer(me.id))
        .send({
          sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
          captureLat: lat,
          captureLng: lng,
        });
      expect(ok.body.data.status).toBe('VERIFIED');
    } finally {
      env.ONSITE_MIN_STAY_SEC = before;
    }
  });

  it('시연용 가게는 1km 안이면 위치 확인·사진 위치가 통과한다 (실내 GPS 어긋남), 1km 밖은 막는다', async () => {
    const { me, restaurant, lat, lng } = await setup();
    await prisma.restaurant.update({
      where: { id: restaurant.id },
      data: { categoryDetail: 'DEMO 시연용' },
    });
    const far = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat: north(lat, 1200), lng });
    expect(far.body).toMatchObject({ code: 'VISIT_TOO_FAR', data: { allowedM: 1000 } });

    const check = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat: north(lat, 600), lng });
    expect(check.status).toBe(201);
    expect(check.body.data).toMatchObject({ distanceM: 600, allowedM: 1000 });
    const id = check.body.data.verificationId as number;
    await prisma.visit.update({
      where: { id: BigInt(id) },
      data: { checkinAt: new Date(Date.now() - 6_000) },
    });
    const ok = await request(app)
      .post(`/api/v1/visit-verifications/${id}/on-site`)
      .set('Authorization', bearer(me.id))
      .send({
        sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
        captureLat: north(lat, 600),
        captureLng: lng,
      });
    expect(ok.body.data.status).toBe('VERIFIED');
  });

  it('100m 밖이면 422 VISIT_TOO_FAR, 2시간 지나면 409', async () => {
    const { me, restaurant, lat, lng } = await setup();
    const far = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat: north(lat, 250), lng });
    expect(far.status).toBe(422);
    expect(far.body).toMatchObject({
      code: 'VISIT_TOO_FAR',
      data: { distanceM: 250, allowedM: 100 },
    });

    const check = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat, lng });
    const id = check.body.data.verificationId as number;

    await prisma.visit.update({
      where: { id: BigInt(id) },
      data: { checkinAt: new Date(Date.now() - 121 * 60_000) },
    });
    const expired = await request(app)
      .post(`/api/v1/visit-verifications/${id}/on-site`)
      .set('Authorization', bearer(me.id))
      .send({
        sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
        captureLat: lat,
        captureLng: lng,
      });
    expect(expired.status).toBe(409);
    expect(expired.body.code).toBe('LOCATION_CHECK_EXPIRED');
  });

  it('앱이 보낸 EXIF 숫자는 믿지 않는다 (예전 앱 호환으로 받기만)', async () => {
    const { me, restaurant, lat, lng } = await setup();
    const check = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat, lng });
    const res = await request(app)
      .post(`/api/v1/visit-verifications/${check.body.data.verificationId}/on-site`)
      .set('Authorization', bearer(me.id))
      .send({
        sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
        captureLat: lat,
        captureLng: lng,
        photoLat: 48.85,
        photoLng: 2.35,
      });
    expect(res.body.data.status).toBe('VERIFIED');
  });

  it('카메라로 찍은 순간 내 위치가 없으면(갤러리) 막고, 가게 100m 안이어야 한다', async () => {
    const { me, restaurant, lat, lng } = await setup();
    const check = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat, lng });
    const id = check.body.data.verificationId as number;
    const shoot = (body: object) =>
      request(app)
        .post(`/api/v1/visit-verifications/${id}/on-site`)
        .set('Authorization', bearer(me.id))
        .send({ sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`, ...body });

    // 예전 앱이 갤러리 사진을 올리면 위치가 없다
    const gallery = await shoot({ source: 'GALLERY' });
    expect(gallery.status).toBe(400);
    expect(gallery.body.code).toBe('CAPTURE_LOCATION_REQUIRED');
    const far = await shoot({ captureLat: north(lat, 300), captureLng: lng });
    expect(far.status).toBe(400);
    expect(far.body).toMatchObject({ code: 'PHOTO_TOO_FAR', data: { allowedM: 100 } });

    const ok = await shoot({ captureLat: north(lat, 30), captureLng: lng, captureAccuracyM: 12 });
    expect(ok.body.data.status).toBe('VERIFIED');
    const visit = await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(visit.photoLat?.toNumber()).toBeCloseTo(north(lat, 30), 6);
    expect(visit.photoTakenAt).not.toBeNull();
  });

  it('사진 좌표·키 검사, 같은 위치 확인 두 번, 오늘 이미 인증한 가게', async () => {
    const { me, restaurant, lat, lng } = await setup();
    const other = await createMember();
    const check = async () =>
      (
        await request(app)
          .post('/api/v1/visit-verifications/location-checks')
          .set('Authorization', bearer(me.id))
          .send({ restaurantId: Number(restaurant.id), lat, lng })
      ).body.data.verificationId as number;
    const onSite = (id: number, body: object) =>
      request(app)
        .post(`/api/v1/visit-verifications/${id}/on-site`)
        .set('Authorization', bearer(me.id))
        .send({
          sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
          captureLat: lat,
          captureLng: lng,
          ...body,
        });
    const id = await check();

    const halfCoord = await onSite(id, { photoLat: lat });
    expect(halfCoord.status).toBe(400);
    expect(halfCoord.body.code).toBe('INVALID_COORDINATE');
    expect((await onSite(id, { captureLng: undefined })).body.code).toBe('INVALID_COORDINATE');
    const othersKey = await request(app)
      .post(`/api/v1/visit-verifications/${id}/on-site`)
      .set('Authorization', bearer(me.id))
      .send({
        sitePhotoKey: `site/${other.id}/${randomUUID()}.jpg`,
        captureLat: lat,
        captureLng: lng,
      });
    expect(othersKey.status).toBe(403);
    expect(othersKey.body.code).toBe('IMAGE_KEY_FORBIDDEN');
    expect(await prisma.pointHistory.count({ where: { userId: me.id } })).toBe(0);

    expect((await onSite(id, {})).status).toBe(200);
    const twice = await onSite(id, {});
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('INVALID_VISIT_STATE');

    // 별점까지 남긴(C) 오늘은 같은 가게를 다시 인증할 수 없다
    await prisma.visit.update({ where: { id: BigInt(id) }, data: { status: 'C' } });
    const today = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat, lng });
    expect(today.status).toBe(409);
    expect(today.body.code).toBe('ALREADY_VERIFIED_TODAY');
  });

  it('같은 가게 위치 확인 두 건을 동시에 사진 인증해도 하나만 통과한다', async () => {
    const { me, restaurant, lat, lng } = await setup();
    const ids: number[] = [];
    for (let i = 0; i < 2; i += 1) {
      // 두 번째 위치 확인을 만들 수 있게 앞의 것은 아직 L 상태다
      const res = await request(app)
        .post('/api/v1/visit-verifications/location-checks')
        .set('Authorization', bearer(me.id))
        .send({ restaurantId: Number(restaurant.id), lat, lng });
      ids.push(res.body.data.verificationId as number);
    }
    const results = await Promise.all(
      ids.map((id) =>
        request(app)
          .post(`/api/v1/visit-verifications/${id}/on-site`)
          .set('Authorization', bearer(me.id))
          .send({
            sitePhotoKey: `site/${me.id}/${randomUUID()}.jpg`,
            captureLat: lat,
            captureLng: lng,
          }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await prisma.pointHistory.count({ where: { userId: me.id, reason: 'VISIT_VERIFIED' } }),
    ).toBe(1);
  });

  it('다른 회원의 인증은 404', async () => {
    const { me, restaurant, lat, lng } = await setup();
    const other = await createMember();
    const check = await request(app)
      .post('/api/v1/visit-verifications/location-checks')
      .set('Authorization', bearer(me.id))
      .send({ restaurantId: Number(restaurant.id), lat, lng });
    const res = await request(app)
      .get(`/api/v1/visit-verifications/${check.body.data.verificationId}`)
      .set('Authorization', bearer(other.id));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('VISIT_NOT_FOUND');
  });
});

describe('VISIT-03·04 영수증 인증', () => {
  const receipt = (over: Partial<Awaited<ReturnType<typeof readReceipt>> & object> = {}) => ({
    storeName: '옛날손칼국수 가양점',
    businessNo: '1234567890',
    paidAt: new Date(Date.now() - 2 * 3600_000),
    totalAmount: 18000,
    approvalNo: '12345678',
    items: [{ menuName: '칼국수', quantity: 2, price: 18000 }],
    raw: { ok: true },
    ...over,
  });

  async function submit(userId: bigint, restaurantId: bigint) {
    const res = await request(app)
      .post('/api/v1/visit-verifications/receipt')
      .set('Authorization', bearer(userId))
      .send({
        restaurantId: Number(restaurantId),
        receiptImageKey: `receipt/${userId}/${randomUUID()}.jpg`,
      });
    await flushReceiptChecks();
    return res;
  }

  const visitOf = (res: { body: { data: { verificationId: number } } }) =>
    prisma.visit.findUniqueOrThrow({ where: { id: BigInt(res.body.data.verificationId) } });

  it('접수 202 → OCR 결과가 맞으면 인증 완료, 메뉴 줄을 남긴다', async () => {
    const { me, restaurant } = await setup();
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    const res = await submit(me.id, restaurant.id);
    expect(res.status).toBe(202);
    expect(res.body.data.status).toBe('READING');

    const result = await request(app)
      .get(`/api/v1/visit-verifications/${res.body.data.verificationId}`)
      .set('Authorization', bearer(me.id));
    expect(result.body.data).toMatchObject({
      method: 'RECEIPT',
      status: 'VERIFIED',
      receipt: {
        storeName: '옛날손칼국수 가양점',
        totalAmount: 18000,
        businessNoMatched: true,
        items: [{ menuName: '칼국수', quantity: 2 }],
      },
    });
    expect(readReceipt).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/signed\.test\/receipt\//),
      'jpg',
    );
  });

  it('같은 영수증은 DUPLICATE, 7일 지나면 EXPIRED, 가게가 다르면 STORE_MISMATCH, 못 읽으면 UNREADABLE', async () => {
    const { me, restaurant } = await setup();
    const friend = await createMember();
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    await submit(me.id, restaurant.id);
    const dup = await submit(friend.id, restaurant.id);
    const dupVisit = await prisma.visit.findUniqueOrThrow({
      where: { id: BigInt(dup.body.data.verificationId) },
    });
    expect(dupVisit).toMatchObject({ status: 'F', failReason: 'DUPLICATE' });

    const other = await createRestaurant({ name: '다른집' });
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ paidAt: new Date(Date.now() - 8 * 86_400_000), approvalNo: '1' }),
    );
    const old = await submit(friend.id, other.id);
    expect(
      (
        await prisma.visit.findUniqueOrThrow({
          where: { id: BigInt(old.body.data.verificationId) },
        })
      ).failReason,
    ).toBe('EXPIRED');

    vi.mocked(readReceipt).mockResolvedValue(receipt({ businessNo: null, approvalNo: '2' }));
    const mismatch = await submit(friend.id, other.id);
    const failed = await request(app)
      .get(`/api/v1/visit-verifications/${mismatch.body.data.verificationId}`)
      .set('Authorization', bearer(friend.id));
    expect(failed.body.data).toMatchObject({ status: 'FAILED', failReason: 'STORE_MISMATCH' });
    expect(failed.body.data.failMessage).toContain('가게 정보가 달라요');

    vi.mocked(readReceipt).mockResolvedValue(null);
    const unreadable = await submit(friend.id, other.id);
    expect(
      (
        await prisma.visit.findUniqueOrThrow({
          where: { id: BigInt(unreadable.body.data.verificationId) },
        })
      ).failReason,
    ).toBe('UNREADABLE');
  });

  it('가게에 사업자번호가 없으면 가게명으로 맞추고, 이름이 똑같을 때만 사업자번호를 저장한다', async () => {
    const { me } = await setup();
    const shop = await createRestaurant({ name: '스이루 중앙대점' });
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ storeName: '(주)스이루 중앙대점', businessNo: '9876543210', approvalNo: '3' }),
    );
    const res = await submit(me.id, shop.id);
    expect(await visitOf(res)).toMatchObject({ status: 'V' });
    expect((await prisma.restaurant.findUniqueOrThrow({ where: { id: shop.id } })).businessNo).toBe(
      '9876543210',
    );
  });

  it('이름이 포함 관계로만 맞으면(다른 지점일 수 있음) 인증은 되지만 사업자번호는 저장하지 않는다', async () => {
    const { me } = await setup();
    const shop = await createRestaurant({ name: '스이루 중앙대점' });
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ storeName: '스이루', businessNo: '1111111111', approvalNo: '4' }),
    );
    const res = await submit(me.id, shop.id);
    expect(await visitOf(res)).toMatchObject({ status: 'V' });
    expect(
      (await prisma.restaurant.findUniqueOrThrow({ where: { id: shop.id } })).businessNo,
    ).toBeNull();
  });

  it('같은 가게 영수증 두 장을 함께 내면 하나만 인증(+50P), 다른 하나는 ALREADY_VERIFIED', async () => {
    const { me, restaurant } = await setup();
    vi.mocked(readReceipt)
      .mockResolvedValueOnce(receipt({ approvalNo: '11' }))
      .mockResolvedValueOnce(receipt({ approvalNo: '22' }));
    const send = () =>
      request(app)
        .post('/api/v1/visit-verifications/receipt')
        .set('Authorization', bearer(me.id))
        .send({
          restaurantId: Number(restaurant.id),
          receiptImageKey: `receipt/${me.id}/${randomUUID()}.jpg`,
        });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status]).toEqual([202, 202]);
    await flushReceiptChecks();
    const visits = await prisma.visit.findMany({
      where: { userId: me.id },
      orderBy: { id: 'asc' },
    });
    expect(visits.map((v) => v.status).sort()).toEqual(['F', 'V']);
    expect(visits.find((v) => v.status === 'F')?.failReason).toBe('ALREADY_VERIFIED');
    expect(
      await prisma.pointHistory.count({ where: { userId: me.id, reason: 'VISIT_VERIFIED' } }),
    ).toBe(1);
  });

  it('OCR 처리 중 예외가 나도 READING으로 남지 않고 UNREADABLE 실패가 되며 포인트는 없다', async () => {
    const { me, restaurant } = await setup();
    vi.mocked(readReceipt).mockRejectedValueOnce(new Error('OCR 서버 오류'));
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await submit(me.id, restaurant.id);
    errorLog.mockRestore();
    expect(await visitOf(res)).toMatchObject({ status: 'F', failReason: 'UNREADABLE' });
    expect(await prisma.pointHistory.count({ where: { userId: me.id } })).toBe(0);
  });
});

describe('VISIT-03·04·05 홈에서 바로 찍은 영수증', () => {
  const receipt = (over: Partial<Awaited<ReturnType<typeof readReceipt>> & object> = {}) => ({
    storeName: '옛날손칼국수 가양점',
    businessNo: '1234567890',
    paidAt: new Date(Date.now() - 2 * 3600_000),
    totalAmount: 18000,
    approvalNo: '12345678',
    items: [{ menuName: '칼국수', quantity: 2, price: 18000 }],
    raw: { ok: true },
    ...over,
  });
  const submitHome = async (userId: bigint) => {
    const res = await request(app)
      .post('/api/v1/visit-verifications/receipt')
      .set('Authorization', bearer(userId))
      .send({ receiptImageKey: `receipt/${userId}/${randomUUID()}.jpg` });
    await flushReceiptChecks();
    return res.body.data.verificationId as number;
  };
  const confirm = (userId: bigint, id: number, restaurantId: bigint) =>
    request(app)
      .post(`/api/v1/visit-verifications/${id}/restaurant`)
      .set('Authorization', bearer(userId))
      .send({ restaurantId: Number(restaurantId) });

  it('사업자번호로 후보를 찾아 "이 가게가 맞나요?"(R) → 가게를 고르면 인증(+50P)', async () => {
    const { me, restaurant, lat, lng } = await setup();
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    const id = await submitHome(me.id);
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).toMatchObject({
      status: 'R',
      restaurantId: null,
      ocrBusinessNo: '1234567890',
    });
    const check = await request(app)
      .get(`/api/v1/visit-verifications/${id}?lat=${lat}&lng=${lng}`)
      .set('Authorization', bearer(me.id));
    expect(check.body.data).toMatchObject({
      status: 'RESTAURANT_CHECK',
      restaurant: null,
      candidates: [{ restaurantId: Number(restaurant.id), matchedBy: 'BUSINESS_NO', distanceM: 0 }],
    });

    const other = await createRestaurant({ name: '다른집' });
    const wrong = await confirm(me.id, id, other.id);
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('RESTAURANT_NOT_CANDIDATE');

    const ok = await confirm(me.id, id, restaurant.id);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'VERIFIED', reward: { point: 50 } });
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).toMatchObject({
      status: 'V',
      restaurantId: restaurant.id,
      businessNoMatched: true,
    });
    const again = await confirm(me.id, id, restaurant.id);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INVALID_VISIT_STATE');
  });

  it('사업자번호가 없으면 가게명으로 후보를 찾고 가까운 순, 다른 사업자번호가 있는 지점은 뺀다', async () => {
    const { me } = await setup();
    const near = await createRestaurant({ name: '스이루 가양점' });
    const far = await createRestaurant({ name: '스이루 강남점', lat: 37.4979, lng: 127.0276 });
    await createRestaurant({ name: '스이루 홍대점', businessNo: '5555555555' });
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ storeName: '스이루', businessNo: '9999999999' }),
    );
    const id = await submitHome(me.id);
    const check = await request(app)
      .get(
        `/api/v1/visit-verifications/${id}?lat=${near.lat.toNumber()}&lng=${near.lng.toNumber()}`,
      )
      .set('Authorization', bearer(me.id));
    expect(
      (check.body.data.candidates as { restaurantId: number }[]).map((c) => c.restaurantId),
    ).toEqual([Number(near.id), Number(far.id)]);
  });

  it('맞는 가게가 하나도 없으면 STORE_NOT_FOUND 실패', async () => {
    const { me } = await setup();
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ storeName: '세상에없는집', businessNo: null }),
    );
    const id = await submitHome(me.id);
    const res = await request(app)
      .get(`/api/v1/visit-verifications/${id}`)
      .set('Authorization', bearer(me.id));
    expect(res.body.data).toMatchObject({ status: 'FAILED', failReason: 'STORE_NOT_FOUND' });
    expect(res.body.data.failMessage).toContain('가게를 찾지 못했어요');
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).toMatchObject({
      status: 'F',
      failReason: 'STORE_NOT_FOUND',
      restaurantId: null,
      ocrStoreName: '세상에없는집',
    });
  });

  it('접수하면 receipt_hash·메뉴 줄을 저장하고, 같은 영수증을 또 올리면 DUPLICATE, 남의 인증은 404', async () => {
    const { me, restaurant } = await setup();
    const other = await createMember();
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    const id = await submitHome(me.id);
    const saved = await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(saved.receiptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await prisma.visitReceiptItem.count({ where: { visitId: BigInt(id) } })).toBe(1);

    const dup = await submitHome(me.id);
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(dup) } })).toMatchObject({
      status: 'F',
      failReason: 'DUPLICATE',
    });
    const dupResult = await request(app)
      .get(`/api/v1/visit-verifications/${dup}`)
      .set('Authorization', bearer(me.id));
    expect(dupResult.body.data).toMatchObject({
      status: 'FAILED',
      failReason: 'DUPLICATE',
      failMessage: '이미 인증한 영수증이에요.',
    });
    expect(await prisma.visitReceiptItem.count({ where: { visitId: BigInt(dup) } })).toBe(0);

    const peek = await request(app)
      .get(`/api/v1/visit-verifications/${id}`)
      .set('Authorization', bearer(other.id));
    expect(peek.status).toBe(404);
    expect(peek.body.code).toBe('VISIT_NOT_FOUND');
    const steal = await confirm(other.id, id, restaurant.id);
    expect(steal.status).toBe(404);
    expect(steal.body.code).toBe('VISIT_NOT_FOUND');
    expect((await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).status).toBe('R');
  });

  it('결제 7일이 지난 영수증은 접수할 때도, 가게를 고를 때도 EXPIRED', async () => {
    const { me, restaurant } = await setup();
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ paidAt: new Date(Date.now() - 8 * 86400_000), approvalNo: '11111111' }),
    );
    const old = await submitHome(me.id);
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(old) } })).toMatchObject({
      status: 'F',
      failReason: 'EXPIRED',
    });
    const oldResult = await request(app)
      .get(`/api/v1/visit-verifications/${old}`)
      .set('Authorization', bearer(me.id));
    expect(oldResult.body.data).toMatchObject({ status: 'FAILED', failReason: 'EXPIRED' });
    expect(oldResult.body.data.failMessage).toContain('7일');

    vi.mocked(readReceipt).mockResolvedValue(receipt({ approvalNo: '22222222' }));
    const id = await submitHome(me.id);
    // "이 가게가 맞나요?"에서 오래 머물러 7일이 지났다
    await prisma.visit.update({
      where: { id: BigInt(id) },
      data: { paidAt: new Date(Date.now() - 8 * 86400_000) },
    });
    const res = await confirm(me.id, id, restaurant.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'FAILED', failReason: 'EXPIRED', reward: null });
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).toMatchObject({
      status: 'F',
      failReason: 'EXPIRED',
      restaurantId: null,
    });
    expect(await prisma.pointHistory.count({ where: { userId: me.id } })).toBe(0);
  });

  it('오늘 이미 인증한 가게를 고르면 409 ALREADY_VERIFIED_TODAY, 방문은 R로 남는다', async () => {
    const { season, me, restaurant } = await setup();
    await createVisit(me.id, restaurant.id, { seasonId: season.id, status: 'C' });
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    const id = await submitHome(me.id);
    const res = await confirm(me.id, id, restaurant.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_VERIFIED_TODAY');
    expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).toMatchObject({
      status: 'R',
      restaurantId: null,
    });
  });

  it('가게명의 공백·기호가 달라도 후보로 찾는다 ("옛날 손칼국수" ↔ 영수증 "옛날손칼국수")', async () => {
    const { me } = await setup();
    const spaced = await createRestaurant({ name: '옛날 손칼국수 가양점' });
    vi.mocked(readReceipt).mockResolvedValue(receipt({ businessNo: null }));
    const id = await submitHome(me.id);
    expect((await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).status).toBe('R');
    const check = await request(app)
      .get(`/api/v1/visit-verifications/${id}`)
      .set('Authorization', bearer(me.id));
    expect(
      (check.body.data.candidates as { restaurantId: number }[]).map((c) => c.restaurantId),
    ).toContain(Number(spaced.id));
  });

  it('첫 단어가 한 글자인 가게명도 후보로 찾는다 ("더 맛있는 식당")', async () => {
    const { me } = await setup();
    const shop = await createRestaurant({ name: '더 맛있는 식당' });
    vi.mocked(readReceipt).mockResolvedValue(
      receipt({ storeName: '더 맛있는 식당', businessNo: null }),
    );
    const id = await submitHome(me.id);
    expect((await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).status).toBe('R');
    const check = await request(app)
      .get(`/api/v1/visit-verifications/${id}`)
      .set('Authorization', bearer(me.id));
    expect(check.body.data.candidates).toEqual([
      expect.objectContaining({ restaurantId: Number(shop.id), matchedBy: 'NAME' }),
    ]);
  });

  it('사업자번호가 같은 가게가 있으면 이름만 맞는 다른 가게는 고를 수 없다', async () => {
    const { me } = await setup();
    const branch = await createRestaurant({ name: '옛날손칼국수 가양점' });
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    const id = await submitHome(me.id);
    const res = await confirm(me.id, id, branch.id);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RESTAURANT_NOT_CANDIDATE');
    // 다른 지점에 사업자번호가 잘못 저장되지 않았다
    expect(
      (await prisma.restaurant.findUniqueOrThrow({ where: { id: branch.id } })).businessNo,
    ).toBeNull();
  });

  it('OCR 도중 탈퇴해서 파기된 방문에는 영수증 정보를 다시 쓰지 않는다', async () => {
    const { me } = await setup();
    const purgeDuringOcr = (result: ReturnType<typeof receipt>) => async () => {
      await prisma.visit.updateMany({
        where: { userId: me.id, purgedAt: null },
        data: { purgedAt: new Date(), receiptImageKey: null },
      });
      return result;
    };
    vi.mocked(readReceipt).mockImplementationOnce(purgeDuringOcr(receipt()));
    const ok = await submitHome(me.id);
    vi.mocked(readReceipt).mockImplementationOnce(
      purgeDuringOcr(receipt({ paidAt: new Date(Date.now() - 8 * 86400_000), approvalNo: '3' })),
    );
    const expired = await submitHome(me.id);
    for (const id of [ok, expired]) {
      expect(await prisma.visit.findUniqueOrThrow({ where: { id: BigInt(id) } })).toMatchObject({
        status: 'P',
        ocrRaw: null,
        ocrStoreName: null,
        paidAt: null,
        receiptHash: null,
      });
      expect(await prisma.visitReceiptItem.count({ where: { visitId: BigInt(id) } })).toBe(0);
    }
  });

  it('위치 쿼리가 숫자가 아니면 400 INVALID_COORDINATE', async () => {
    const { me } = await setup();
    vi.mocked(readReceipt).mockResolvedValue(receipt());
    const id = await submitHome(me.id);
    for (const q of ['lat=abc&lng=127', 'lat=37.5&lng=200', 'lat=37.5']) {
      const res = await request(app)
        .get(`/api/v1/visit-verifications/${id}?${q}`)
        .set('Authorization', bearer(me.id));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_COORDINATE');
    }
  });
});
