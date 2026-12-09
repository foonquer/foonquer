import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import * as storage from '../../src/lib/storage';
import { resetDb } from '../helpers/db';
import { bearer, createMember, createRestaurant } from '../helpers/fixtures';
import { resetStorageMock } from '../helpers/storage-mock';

vi.mock('../../src/lib/storage', async () =>
  (await import('../helpers/storage-mock.js')).storageMock(),
);

const app = createApp();
// 강서구 가양동 중심 근처
const SPOT = { lat: 37.5617, lng: 126.8545 };

beforeEach(async () => {
  await resetDb();
  resetStorageMock(storage);
});

afterEach(() => {
  vi.clearAllMocks();
});

const submit = (userId: bigint, patch: Record<string, unknown> = {}) =>
  request(app)
    .post('/api/v1/restaurants/requests')
    .set('Authorization', bearer(userId))
    .send({
      kakaoPlaceId: '12345678',
      name: '새로생긴분식',
      categoryId: 5,
      roadAddress: '서울 강서구 양천로 100',
      businessHours: { mon: [{ open: '11:00', close: '21:00' }], sun: [] },
      menu: '떡볶이',
      memo: '지난달에 새로 열었어요',
      photoKey: `store/${userId}/${randomUUID()}.jpg`,
      ...SPOT,
      ...patch,
    });

const admin = (adminId: bigint) => ({
  list: (status = 'PENDING') =>
    request(app)
      .get(`/api/v1/admin/restaurant-requests?status=${status}`)
      .set('Authorization', bearer(adminId)),
  review: (requestId: number, body: object) =>
    request(app)
      .patch(`/api/v1/admin/restaurant-requests/${requestId}`)
      .set('Authorization', bearer(adminId))
      .send(body),
});

describe('가게 정보 제보 (REST-03, ADMIN-19·20)', () => {
  it('제보하면 운영자 목록에 뜨고, 등록하면 가게가 생기고 제보자에게 +50P와 알림', async () => {
    const me = await createMember();
    const res = await submit(me.id);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'PENDING' });

    // 같은 가게를 또 제보하면 막는다
    expect((await submit(me.id)).body.code).toBe('RESTAURANT_REQUEST_DUPLICATE');

    const boss = await createMember({ role: 'A' });
    const list = await admin(boss.id).list();
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0]).toMatchObject({
      name: '새로생긴분식',
      categoryName: '분식',
      roadAddress: '서울 강서구 양천로 100',
      menu: '떡볶이',
      kakaoPlaceId: '12345678',
      user: { userId: Number(me.id) },
    });
    expect(list.body.data.items[0].businessHours.mon).toEqual([{ open: '11:00', close: '21:00' }]);

    // 운영자가 이름을 고쳐서 등록
    const done = await admin(boss.id).review(res.body.data.requestId, {
      action: 'APPROVE',
      name: '새로생긴분식 가양점',
    });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'APPROVED', rewardPoint: 50 });

    const shop = await prisma.restaurant.findUniqueOrThrow({
      where: { id: BigInt(done.body.data.restaurantId) },
      include: { restaurantStat: true, region: true, sigungu: true },
    });
    expect(shop).toMatchObject({
      name: '새로생긴분식 가양점',
      categoryId: 5,
      kakaoPlaceId: '12345678',
      status: 'A',
    });
    expect(shop.sigungu.name).toBe('강서구');
    expect(shop.restaurantStat).not.toBeNull();
    expect((await prisma.member.findUniqueOrThrow({ where: { id: me.id } })).pointBalance).toBe(50);
    const noti = await prisma.notification.findFirstOrThrow({ where: { userId: me.id } });
    expect(noti.title).toBe('제보한 가게가 등록됐어요');

    // 두 번 처리할 수 없고, 이제 같은 카카오 장소는 이미 있는 가게
    expect(
      (await admin(boss.id).review(res.body.data.requestId, { action: 'APPROVE' })).body.code,
    ).toBe('RESTAURANT_REQUEST_ALREADY_REVIEWED');
    expect((await submit(me.id)).body.code).toBe('RESTAURANT_ALREADY_EXISTS');
  });

  it('반려하면 사유를 알림으로 보내고 포인트는 없다', async () => {
    const me = await createMember();
    const res = await submit(me.id, { kakaoPlaceId: undefined, photoKey: undefined });
    const boss = await createMember({ role: 'A' });
    const done = await admin(boss.id).review(res.body.data.requestId, {
      action: 'REJECT',
      rejectReason: '폐업한 가게예요',
    });
    expect(done.body.data).toMatchObject({ status: 'REJECTED', rewardPoint: 0 });
    const noti = await prisma.notification.findFirstOrThrow({ where: { userId: me.id } });
    expect(noti.content).toBe('새로생긴분식 · 폐업한 가게예요');
    expect((await admin(boss.id).list('REJECTED')).body.data.items[0].rejectReason).toBe(
      '폐업한 가게예요',
    );
  });

  it('등록할 때 같은 카카오 장소에 이어진 가게가 이미 있으면 새로 만들지 않고 잇는다', async () => {
    const a = await createMember();
    const b = await createMember();
    const first = await submit(a.id);
    const second = await submit(b.id);
    const boss = await createMember({ role: 'A' });
    const one = await admin(boss.id).review(first.body.data.requestId, { action: 'APPROVE' });
    const two = await admin(boss.id).review(second.body.data.requestId, { action: 'APPROVE' });
    expect(two.body.data.restaurantId).toBe(one.body.data.restaurantId);
    expect(await prisma.restaurant.count({ where: { kakaoPlaceId: '12345678' } })).toBe(1);
  });

  it('이미 있는 가게·서울 밖·없는 종류·남의 사진은 거절, 운영자만 처리할 수 있다', async () => {
    const me = await createMember();
    await createRestaurant({ kakaoPlaceId: '999' });
    expect((await submit(me.id, { kakaoPlaceId: '999' })).body.code).toBe(
      'RESTAURANT_ALREADY_EXISTS',
    );
    expect((await submit(me.id, { lat: 35.1, lng: 129.0 })).body.code).toBe(
      'RESTAURANT_REQUEST_OUTSIDE_SEOUL',
    );
    expect((await submit(me.id, { categoryId: 99 })).body.code).toBe('INVALID_CATEGORY');
    expect((await submit(me.id, { photoKey: `mapae/${me.id}/${randomUUID()}.jpg` })).status).toBe(
      400,
    );
    expect((await admin(me.id).list()).status).toBe(403);
  });
});
