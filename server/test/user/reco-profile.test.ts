import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import {
  buildRecoProfile,
  distancePenaltyPerKm,
  type RecoSurvey,
  type RecoVisit,
  SURVEY_WEIGHT,
  topCategoryIds,
} from '../../src/modules/user/reco-profile';
import { resetDb } from '../helpers/db';
import { bearer, createMember } from '../helpers/fixtures';

const app = createApp();

const visit = (id: number, categoryId: number, score: number | null, km: number | null = null) =>
  ({ restaurantId: BigInt(id), categoryId, score, km }) satisfies RecoVisit;

describe('설문 + 방문 기록 섞기 (buildRecoProfile)', () => {
  it('방문이 없으면 설문만: 고른 음식에 똑같이, 반반이면 새로운 곳 0.5, 동네 안이면 1.5km', () => {
    const p = buildRecoProfile(
      { preferredCategoryIds: [1, 6], explorePref: 'BOTH', distancePref: 'DONG' },
      [],
    );
    expect(Object.fromEntries(p.affinity)).toEqual({ 1: 0.5, 6: 0.5 });
    expect(p.newShare).toBe(0.5);
    expect(p.comfortKm).toBe(1.5);
    // 동네 안이면 감점은 설문 전과 같은 1km마다 0.2
    expect(distancePenaltyPerKm(p)).toBeCloseTo(0.2);
    expect(topCategoryIds(p)).toEqual([1, 6]);
  });

  it(`방문 ${SURVEY_WEIGHT}번이면 설문과 기록이 반반, 더 쌓이면 기록 쪽으로`, () => {
    const survey: RecoSurvey = {
      preferredCategoryIds: [1],
      explorePref: 'FAMILIAR',
      distancePref: 'WALK',
    };
    // 중식(2) 5번, 모두 처음 가는 곳, 3km
    const five = Array.from({ length: 5 }, (_, i) => visit(i + 1, 2, 4, 3));
    const half = buildRecoProfile(survey, five);
    expect(half.affinity.get(1)).toBeCloseTo(0.5);
    expect(half.affinity.get(2)).toBeCloseTo(0.5);
    // 새로운 곳: 설문 0(가던 곳) × 5 + 처음 간 곳 5 → 0.5
    expect(half.newShare).toBeCloseTo(0.5);
    // 거리: (5 × 0.8 + 5 × 3) ÷ 10 = 1.9km
    expect(half.comfortKm).toBeCloseTo(1.9);

    const fifteen = Array.from({ length: 15 }, (_, i) => visit((i % 3) + 1, 2, 4));
    const more = buildRecoProfile(survey, fifteen);
    expect(more.affinity.get(2)).toBeCloseTo(15 / 20);
    expect(topCategoryIds(more)).toEqual([2]);
    // 같은 3곳을 되풀이: 처음 간 곳 3번뿐 → (0 + 3) ÷ 20
    expect(more.newShare).toBeCloseTo(3 / 20);
  });

  it('맛 별점 2.0 이하로 남긴 방문은 그 음식을 0.3만큼만 센다', () => {
    const p = buildRecoProfile(
      { preferredCategoryIds: [1], explorePref: 'BOTH', distancePref: 'DONG' },
      [visit(1, 2, 2), visit(2, 3, 2.5), visit(3, 4, null)],
    );
    const total = SURVEY_WEIGHT + 0.3 + 1 + 1;
    expect(p.affinity.get(2)).toBeCloseTo(0.3 / total);
    expect(p.affinity.get(3)).toBeCloseTo(1 / total);
    expect(p.affinity.get(4)).toBeCloseTo(1 / total);
  });
});

describe('USER-11·12 /users/me/reco-survey', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('기본은 반반·동네 안, 저장하면 좋아하는 음식까지 통째로 바꾼다', async () => {
    const me = await createMember();
    await prisma.memberPreferredCategory.create({ data: { userId: me.id, categoryId: 1 } });

    const before = await request(app)
      .get('/api/v1/users/me/reco-survey')
      .set('Authorization', bearer(me.id));
    expect(before.body.data).toEqual({
      preferredCategories: [{ categoryId: 1, categoryName: '한식' }],
      explorePref: 'BOTH',
      distancePref: 'DONG',
    });

    const saved = await request(app)
      .put('/api/v1/users/me/reco-survey')
      .set('Authorization', bearer(me.id))
      .send({ preferredCategoryIds: [6, 2], explorePref: 'NEW', distancePref: 'WALK' });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({
      preferredCategories: [
        { categoryId: 2, categoryName: '중식' },
        { categoryId: 6, categoryName: '고깃집' },
      ],
      explorePref: 'NEW',
      distancePref: 'WALK',
    });
    expect(
      await prisma.member.findUniqueOrThrow({
        where: { id: me.id },
        select: { explorePref: true, distancePref: true },
      }),
    ).toEqual({ explorePref: 'N', distancePref: 'W' });
  });

  it('음식을 안 고르거나 답이 없으면 거절한다', async () => {
    const me = await createMember();
    const put = (body: object) =>
      request(app)
        .put('/api/v1/users/me/reco-survey')
        .set('Authorization', bearer(me.id))
        .send(body);
    expect(
      (await put({ preferredCategoryIds: [], explorePref: 'NEW', distancePref: 'GU' })).body.code,
    ).toBe('PREFERRED_CATEGORY_INVALID');
    expect((await put({ preferredCategoryIds: [1], explorePref: 'FAST' })).body.code).toBe(
      'INVALID_RECO_SURVEY',
    );
    expect(
      (await put({ preferredCategoryIds: [99], explorePref: 'NEW', distancePref: 'GU' })).body.code,
    ).toBe('PREFERRED_CATEGORY_INVALID');
  });
});
