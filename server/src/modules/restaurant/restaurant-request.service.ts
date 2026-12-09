import { AppError } from '../../common/errors/app-error';
import { toPageResult } from '../../common/pagination';
import { kstStartOfToday, toKstIso, toKstIsoOrNull } from '../../common/time';
import { Prisma } from '../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { createReadUrl } from '../../lib/storage';
import { notify } from '../notification/notify';
import { SEOUL } from '../region/seoul-regions';
import { grantReward } from '../reward/reward.service';
import { assertUploadedImage } from '../upload/uploaded-image';
import { parseBusinessHours } from './business-hours';
import type {
  RestaurantRequestBody,
  RestaurantRequestListQuery,
  RestaurantRequestReviewBody,
} from './restaurant-request.schema';
import { RestaurantError } from './restaurant.errors';

// 가게 정보 제보 (2026-12-09). 공공데이터로 가져오지 못한 가게(지도에서 "먹장깨기에 없어요")를 사용자가 알려 주면
// 운영자가 확인해서 맞으면 가게를 만들고(이미 같은 카카오 장소에 이어진 가게가 있으면 그 가게에 잇고) 제보자에게 +50P와 알림.

/** 한 사람이 하루에 제보할 수 있는 수 */
export const RESTAURANT_REQUEST_DAILY_LIMIT = 10;
const REWARD_REASON = 'RESTAURANT_REQUEST';

const STATUS_API = { P: 'PENDING', A: 'APPROVED', R: 'REJECTED' } as const;
const STATUS_CODE = { PENDING: 'P', APPROVED: 'A', REJECTED: 'R' } as const;

function inSeoul(lat: number, lng: number) {
  const [swLat, swLng, neLat, neLng] = SEOUL.bbox;
  return lat >= swLat && lat <= neLat && lng >= swLng && lng <= neLng;
}

/** REST-03 가게 정보 제보 */
export async function submitRestaurantRequest(
  userId: bigint,
  body: RestaurantRequestBody,
  now = new Date(),
) {
  if (!inSeoul(body.lat, body.lng)) {
    throw new AppError(RestaurantError.RESTAURANT_REQUEST_OUTSIDE_SEOUL);
  }
  const category = await prisma.category.findUnique({ where: { id: body.categoryId } });
  if (!category) throw new AppError(RestaurantError.INVALID_CATEGORY);
  if (body.kakaoPlaceId) {
    const linked = await prisma.restaurant.findUnique({
      where: { kakaoPlaceId: body.kakaoPlaceId },
      select: { id: true },
    });
    if (linked) throw new AppError(RestaurantError.RESTAURANT_ALREADY_EXISTS);
    const mine = await prisma.restaurantRequest.findFirst({
      where: { userId, kakaoPlaceId: body.kakaoPlaceId, status: 'P' },
      select: { id: true },
    });
    if (mine) throw new AppError(RestaurantError.RESTAURANT_REQUEST_DUPLICATE);
  }
  const today = await prisma.restaurantRequest.count({
    where: { userId, regDate: { gte: kstStartOfToday(now) } },
  });
  if (today >= RESTAURANT_REQUEST_DAILY_LIMIT) {
    throw new AppError(RestaurantError.RESTAURANT_REQUEST_TOO_MANY);
  }
  if (body.photoKey) await assertUploadedImage(userId, 'STORE_REQUEST', body.photoKey);

  const request = await prisma.restaurantRequest.create({
    data: {
      userId,
      kakaoPlaceId: body.kakaoPlaceId ?? null,
      name: body.name,
      categoryId: body.categoryId,
      roadAddress: body.roadAddress,
      businessHours: body.businessHours ?? Prisma.DbNull,
      menu: body.menu ?? null,
      memo: body.memo ?? null,
      photoKey: body.photoKey ?? null,
      lat: body.lat,
      lng: body.lng,
      regDate: now,
    },
  });
  return { requestId: request.id, status: 'PENDING' as const };
}

/** ADMIN-19 가게 제보 목록 (사진은 잠깐 볼 수 있는 URL) */
export async function listRestaurantRequests(query: RestaurantRequestListQuery) {
  const where = { status: STATUS_CODE[query.status] };
  const [rows, totalCount] = await Promise.all([
    prisma.restaurantRequest.findMany({
      where,
      orderBy: { id: query.status === 'PENDING' ? 'asc' : 'desc' },
      skip: (query.page - 1) * query.size,
      take: query.size,
      include: {
        user: { select: { id: true, nickname: true } },
        category: { select: { name: true } },
      },
    }),
    prisma.restaurantRequest.count({ where }),
  ]);
  const items = await Promise.all(
    rows.map(async (r) => ({
      requestId: r.id,
      status: STATUS_API[r.status as keyof typeof STATUS_API],
      user: { userId: r.user.id, nickname: r.user.nickname },
      kakaoPlaceId: r.kakaoPlaceId,
      name: r.name,
      categoryId: r.categoryId,
      categoryName: r.category.name,
      roadAddress: r.roadAddress,
      businessHours: parseBusinessHours(r.businessHours),
      menu: r.menu,
      memo: r.memo,
      photoUrl: await createReadUrl(r.photoKey),
      lat: r.lat.toNumber(),
      lng: r.lng.toNumber(),
      restaurantId: r.restaurantId,
      rejectReason: r.rejectReason,
      reviewedAt: toKstIsoOrNull(r.reviewedAt),
      requestedAt: toKstIso(r.regDate),
    })),
  );
  return toPageResult(items, { ...query, totalCount });
}

/** 좌표에서 가장 가까운 동(중심 좌표 기준)과 그 구 */
async function regionAt(lat: number, lng: number) {
  const [row] = await prisma.$queryRaw<{ id: number; parentId: number }[]>`
    SELECT id, parent_id AS parentId FROM region
    WHERE level = 3 AND center_lat IS NOT NULL AND parent_id IS NOT NULL
    ORDER BY POW(center_lat - ${lat}, 2) + POW((center_lng - ${lng}) * COS(RADIANS(${lat})), 2)
    LIMIT 1`;
  if (!row) throw new AppError(RestaurantError.RESTAURANT_REQUEST_OUTSIDE_SEOUL);
  return { regionId: Number(row.id), sigunguId: Number(row.parentId) };
}

/**
 * ADMIN-20 가게 제보 처리.
 * - APPROVE: 같은 카카오 장소에 이어진 가게가 이미 있으면 그 가게에 잇고, 없으면 제보 내용(운영자가 고친 값 우선)으로 가게를 만든다.
 *   제보자에게 +50P(RESTAURANT_REQUEST)와 알림
 * - REJECT: 반려 사유와 함께 알림
 */
export async function reviewRestaurantRequest(
  requestId: bigint,
  body: RestaurantRequestReviewBody,
  now = new Date(),
) {
  const request = await prisma.restaurantRequest.findUnique({ where: { id: requestId } });
  if (!request) throw new AppError(RestaurantError.RESTAURANT_REQUEST_NOT_FOUND);
  if (request.status !== 'P') {
    throw new AppError(RestaurantError.RESTAURANT_REQUEST_ALREADY_REVIEWED);
  }

  if (body.action === 'REJECT') {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.restaurantRequest.updateMany({
        where: { id: requestId, status: 'P' },
        data: { status: 'R', rejectReason: body.rejectReason, reviewedAt: now },
      });
      if (count === 0) throw new AppError(RestaurantError.RESTAURANT_REQUEST_ALREADY_REVIEWED);
      await notify(
        tx,
        request.userId,
        {
          category: 'REVIEW',
          type: 'EVENT',
          title: '제보한 가게를 등록하지 못했어요',
          content: `${request.name} · ${body.rejectReason}`,
        },
        now,
      );
    });
    return { requestId, status: 'REJECTED' as const, restaurantId: null, rewardPoint: 0 };
  }

  const name = body.name ?? request.name;
  const categoryId = body.categoryId ?? request.categoryId;
  const lat = body.lat ?? request.lat.toNumber();
  const lng = body.lng ?? request.lng.toNumber();
  if (body.categoryId !== undefined) {
    const category = await prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) throw new AppError(RestaurantError.INVALID_CATEGORY);
  }
  const region = await regionAt(lat, lng);

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.restaurantRequest.updateMany({
      where: { id: requestId, status: 'P' },
      data: { status: 'A', reviewedAt: now },
    });
    if (count === 0) throw new AppError(RestaurantError.RESTAURANT_REQUEST_ALREADY_REVIEWED);

    const existing = request.kakaoPlaceId
      ? await tx.restaurant.findUnique({
          where: { kakaoPlaceId: request.kakaoPlaceId },
          select: { id: true, name: true },
        })
      : null;
    const restaurant =
      existing ??
      (await tx.restaurant.create({
        data: {
          kakaoPlaceId: request.kakaoPlaceId,
          name,
          categoryId,
          roadAddress: body.roadAddress ?? request.roadAddress,
          regionId: region.regionId,
          sigunguId: region.sigunguId,
          lat,
          lng,
          businessHours: request.businessHours ?? Prisma.DbNull,
          regDate: now,
          restaurantStat: { create: {} },
        },
        select: { id: true, name: true },
      }));
    await tx.restaurantRequest.update({
      where: { id: requestId },
      data: { restaurantId: restaurant.id },
    });

    const reward = await grantReward(
      tx,
      request.userId,
      REWARD_REASON,
      `${restaurant.name} 가게 제보`,
      { type: 'RESTAURANT_REQUEST', id: requestId },
      now,
    );
    await notify(
      tx,
      request.userId,
      {
        category: 'REVIEW',
        type: 'EVENT',
        title: '제보한 가게가 등록됐어요',
        content: `${restaurant.name} · 이제 먹장깨기에서 정복할 수 있어요 (+${reward.point}P)`,
        refType: 'RESTAURANT',
        refId: restaurant.id,
      },
      now,
    );
    return {
      requestId,
      status: 'APPROVED' as const,
      restaurantId: restaurant.id,
      rewardPoint: reward.point,
    };
  });
}
