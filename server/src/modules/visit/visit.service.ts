import { createHash } from 'node:crypto';
import { type Db, lockMember, type Tx } from '../../common/db';
import { AppError } from '../../common/errors/app-error';
import { distanceBetween } from '../../common/geo';
import { findCurrentSeason } from '../../common/season';
import { addSeconds, kstStartOfToday, toKstIso, toKstIsoOrNull } from '../../common/time';
import { env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { readStoredPhotoMeta } from '../../lib/exif';
import { createReadUrl } from '../../lib/storage';
import { refreshRestaurantStat } from '../restaurant/restaurant-stat-calc';
import { RestaurantError } from '../restaurant/restaurant.errors';
import { grantReward } from '../reward/reward.service';
import { UPLOAD_PURPOSES } from '../upload/upload-purpose';
import { assertUploadedImage } from '../upload/uploaded-image';
import { checkFoodPhoto, isDishOnMenu } from './food-photo';
import { withSubjectParticle } from '../../common/josa';
import { readReceipt } from './receipt-ocr';
import type {
  LocationCheckBody,
  OnSiteBody,
  ReceiptBody,
  RestaurantConfirmBody,
  VerificationQuery,
} from './visit.schema';
import { FAIL_MESSAGES, VisitError } from './visit.errors';

/** 현장 인증 허용 거리 (m) — "매장에서 42m · 인증 범위 100m 이내" */
export const ALLOWED_DISTANCE_M = 100;
/** 위치 확인 뒤 음식 사진을 올릴 수 있는 시간 (초). 가게에 도착해 확인하고 다 먹은 뒤 올릴 수 있게 2시간 */
export const LOCATION_CHECK_TTL_SEC = 2 * 60 * 60;
/** 시연용 가짜 가게(category_detail = 'DEMO 시연용')는 발표에서 바로 보여 주려고 대기 시간을 이만큼만 */
export const DEMO_CATEGORY_DETAIL = 'DEMO 시연용';
const DEMO_STAY_SEC = 5;

/** 이 가게의 현장 인증 대기 시간(초): 보통 ONSITE_MIN_STAY_SEC, 시연용 가게는 5초 */
const staySecFor = (restaurant: { categoryDetail: string | null } | null) =>
  restaurant?.categoryDetail === DEMO_CATEGORY_DETAIL
    ? Math.min(DEMO_STAY_SEC, env.ONSITE_MIN_STAY_SEC)
    : env.ONSITE_MIN_STAY_SEC;

/** 위치 확인 시각부터 음식 사진 인증이 열리는 시각과 지금 남은 초 */
function stayOf(checkinAt: Date, now: Date, staySec: number) {
  const photoAvailableAt = addSeconds(checkinAt, staySec);
  return {
    photoAvailableAt,
    stayRemainingSec: Math.max(0, Math.ceil((photoAvailableAt.getTime() - now.getTime()) / 1000)),
  };
}

/** 응답용: photoAvailableAt(KST)·stayRemainingSec. 위치 확인 전이면 null·0 */
function stayView(checkinAt: Date | null, now: Date, staySec: number) {
  if (!checkinAt) return { photoAvailableAt: null, stayRemainingSec: 0 };
  const stay = stayOf(checkinAt, now, staySec);
  return {
    photoAvailableAt: toKstIso(stay.photoAvailableAt),
    stayRemainingSec: stay.stayRemainingSec,
  };
}

/** 사진 EXIF 위치가 가게에서 이보다 멀면 다른 곳 사진으로 본다 (m) */
const PHOTO_DISTANCE_LIMIT_M = 300;
/** 사진 EXIF 촬영 시각이 위치 확인보다 이만큼 이전이면 오래된 사진으로 본다 (시간) */
const PHOTO_MAX_AGE_HOURS = 24;
/** 영수증은 결제 후 7일 안에만 인증 */
const RECEIPT_VALID_DAYS = 7;

const STATUS_API: Record<string, string> = {
  P: 'READING',
  R: 'RESTAURANT_CHECK',
  L: 'LOCATION_CHECKED',
  V: 'VERIFIED',
  C: 'CONQUERED',
  F: 'FAILED',
};
const METHOD_API: Record<string, string> = { R: 'RECEIPT', S: 'ON_SITE' };

async function findOpenRestaurant(restaurantId: number) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: BigInt(restaurantId) },
    select: {
      id: true,
      name: true,
      status: true,
      lat: true,
      lng: true,
      sigunguId: true,
      businessNo: true,
      categoryDetail: true,
      roadAddress: true,
      category: { select: { name: true } },
      region: { select: { name: true } },
    },
  });
  if (!restaurant || restaurant.status !== 'A')
    throw new AppError(RestaurantError.RESTAURANT_NOT_FOUND);
  return restaurant;
}

/**
 * 같은 가게를 새로 인증할 수 있는지.
 * - 별점을 아직 안 남긴 인증(status V)이 있으면 409 VISIT_PENDING_RATING (data.verificationId)
 * - 오늘(KST) 이미 인증을 마친 가게면 409 ALREADY_VERIFIED_TODAY
 */
async function assertCanVerify(
  userId: bigint,
  restaurantId: bigint,
  now: Date,
  exceptVisitId?: bigint,
  db: Db = prisma,
) {
  const pending = await db.visit.findFirst({
    where: {
      userId,
      restaurantId,
      status: 'V',
      id: exceptVisitId ? { not: exceptVisitId } : undefined,
    },
    select: { id: true },
  });
  if (pending) {
    throw new AppError(VisitError.VISIT_PENDING_RATING, undefined, { verificationId: pending.id });
  }
  const today = await db.visit.findFirst({
    where: {
      userId,
      restaurantId,
      status: { in: ['V', 'C'] },
      verifiedAt: { gte: kstStartOfToday(now) },
    },
    select: { id: true },
  });
  if (today) throw new AppError(VisitError.ALREADY_VERIFIED_TODAY);
}

/**
 * 인증 성공 처리 (현장·영수증 공통): status V, 시즌·로컬 여부 확정, 방문 인증 +50P, 가게 집계.
 * 별점(REVIEW-01)을 남기면 정복이 끝난다.
 */
async function completeVerification(
  tx: Tx,
  visit: { id: bigint; userId: bigint; restaurantId: bigint },
  restaurantName: string,
  sigunguId: number,
  now: Date,
) {
  const [season, local] = await Promise.all([
    findCurrentSeason(tx),
    tx.memberLocalRegion.findFirst({
      where: { userId: visit.userId, sigunguId },
      select: { id: true },
    }),
  ]);
  await tx.visit.update({
    where: { id: visit.id },
    data: {
      status: 'V',
      verifiedAt: now,
      seasonId: season?.id ?? null,
      isLocal: local !== null,
      failReason: null,
    },
  });
  const reward = await grantReward(
    tx,
    visit.userId,
    'VISIT_VERIFIED',
    `${restaurantName} 방문 인증`,
    { type: 'VISIT', id: visit.id },
    now,
  );
  await refreshRestaurantStat(tx, visit.restaurantId, now);
  return reward;
}

/**
 * 음식 사진을 찍은 곳·시각 (2026-12-10)
 * - CAMERA: 앱에서 바로 찍었으니 찍은 순간 내 위치(capture*)가 가게 100m 안이어야 한다. 시각은 지금
 * - GALLERY: 서버가 파일 EXIF를 직접 읽어, 위치가 있으면 가게 300m 안, 시각이 있으면 위치 확인 전 너무 오래된 사진이 아니어야.
 *   폰이 위치를 지운 사진은 위치 확인 + 대기 시간 + AI 음식 확인으로만 거른다
 */
async function photoPlaceAndTime(
  body: OnSiteBody,
  restaurant: { lat: Prisma.Decimal; lng: Prisma.Decimal },
  checkinAt: Date,
  now: Date,
): Promise<{ lat?: number; lng?: number; takenAt: Date | null }> {
  const shopLat = restaurant.lat.toNumber();
  const shopLng = restaurant.lng.toNumber();
  if (body.source === 'CAMERA') {
    if (body.captureLat === undefined || body.captureLng === undefined) {
      throw new AppError(VisitError.CAPTURE_LOCATION_REQUIRED);
    }
    const distanceM = Math.round(
      distanceBetween(body.captureLat, body.captureLng, shopLat, shopLng),
    );
    if (distanceM > ALLOWED_DISTANCE_M) {
      throw new AppError(VisitError.PHOTO_TOO_FAR, undefined, {
        distanceM,
        allowedM: ALLOWED_DISTANCE_M,
      });
    }
    return { lat: body.captureLat, lng: body.captureLng, takenAt: now };
  }

  const meta = await readStoredPhotoMeta(body.sitePhotoKey, UPLOAD_PURPOSES.SITE_PHOTO.bucket);
  const takenAt = meta.takenAt ? new Date(meta.takenAt) : null;
  if (takenAt && takenAt.getTime() < checkinAt.getTime() - PHOTO_MAX_AGE_HOURS * 3600_000) {
    throw new AppError(VisitError.PHOTO_MISMATCH);
  }
  if (meta.lat !== undefined && meta.lng !== undefined) {
    if (distanceBetween(meta.lat, meta.lng, shopLat, shopLng) > PHOTO_DISTANCE_LIMIT_M) {
      throw new AppError(VisitError.PHOTO_MISMATCH);
    }
  }
  return { lat: meta.lat, lng: meta.lng, takenAt };
}

/** VISIT-01 현장 위치 확인 */
export async function checkLocation(userId: bigint, body: LocationCheckBody, now = new Date()) {
  const restaurant = await findOpenRestaurant(body.restaurantId);
  await assertCanVerify(userId, restaurant.id, now);
  const distanceM = Math.round(
    distanceBetween(body.lat, body.lng, restaurant.lat.toNumber(), restaurant.lng.toNumber()),
  );
  if (distanceM > ALLOWED_DISTANCE_M) {
    throw new AppError(VisitError.VISIT_TOO_FAR, undefined, {
      distanceM,
      allowedM: ALLOWED_DISTANCE_M,
    });
  }
  const visit = await prisma.visit.create({
    data: {
      userId,
      restaurantId: restaurant.id,
      method: 'S',
      status: 'L',
      checkinLat: body.lat,
      checkinLng: body.lng,
      checkinAccuracy: body.accuracyM ?? null,
      checkinDistanceM: distanceM,
      checkinAt: now,
      regDate: now,
    },
  });
  return {
    verificationId: visit.id,
    restaurantId: restaurant.id,
    distanceM,
    allowedM: ALLOWED_DISTANCE_M,
    expiresAt: toKstIso(addSeconds(now, LOCATION_CHECK_TTL_SEC)),
    // 식사 시간: 이 시각부터 음식 사진 인증 (앱은 남은 초로 타이머를 센다)
    ...stayView(now, now, staySecFor(restaurant)),
  };
}

async function findMyVisit(userId: bigint, visitId: number) {
  const visit = await prisma.visit.findUnique({ where: { id: BigInt(visitId) } });
  if (!visit || visit.userId !== userId) throw new AppError(VisitError.VISIT_NOT_FOUND);
  return visit;
}

/** VISIT-02 현장 사진 인증 (위치 확인 다음 단계) */
export async function completeOnSite(
  userId: bigint,
  visitId: number,
  body: OnSiteBody,
  now = new Date(),
) {
  const visit = await findMyVisit(userId, visitId);
  if (visit.method !== 'S' || visit.status !== 'L' || !visit.restaurantId || !visit.checkinAt) {
    throw new AppError(VisitError.INVALID_VISIT_STATE);
  }
  if (addSeconds(visit.checkinAt, LOCATION_CHECK_TTL_SEC) < now) {
    throw new AppError(VisitError.LOCATION_CHECK_EXPIRED);
  }
  const restaurant = await findOpenRestaurant(Number(visit.restaurantId));
  // 위치만 찍고 바로 인증하지 못하게: 위치 확인 뒤 대기 시간(기본 10분)이 지나야 한다
  const stay = stayOf(visit.checkinAt, now, staySecFor(restaurant));
  if (stay.stayRemainingSec > 0) {
    const minutes = Math.ceil(stay.stayRemainingSec / 60);
    throw new AppError(
      VisitError.ONSITE_STAY_TOO_SHORT,
      `식사 후 ${minutes}분 뒤에 인증할 수 있어요.`,
      { photoAvailableAt: toKstIso(stay.photoAvailableAt), remainingSec: stay.stayRemainingSec },
    );
  }
  await assertCanVerify(userId, restaurant.id, now, visit.id);
  await assertUploadedImage(userId, 'SITE_PHOTO', body.sitePhotoKey);

  const photo = await photoPlaceAndTime(body, restaurant, visit.checkinAt, now);
  // 음식이 보이는지, 이 가게 종류 음식인지 (Gemini). 확인하지 못하면 막지 않고, 아니면 다른 사진으로 다시
  const food = await checkFoodPhoto(body.sitePhotoKey, {
    name: restaurant.name,
    categoryName: restaurant.category?.name ?? null,
    categoryDetail: restaurant.categoryDetail,
  });
  if (food.verdict === 'NOT_FOOD') throw new AppError(VisitError.PHOTO_UNCLEAR);
  if (food.verdict === 'WRONG_FOOD') {
    throw new AppError(
      VisitError.PHOTO_WRONG_FOOD,
      `${food.dish ? `사진 속 ${withSubjectParticle(food.dish)} ` : ''}${restaurant.category?.name ?? '이'} 가게에서 나올 음식으로 보이지 않아요. 이 가게에서 먹은 음식을 찍어 주세요.`,
      { dish: food.dish },
    );
  }
  // 사진 속 음식이 이 가게 메뉴에 있는지 구글 검색으로 (찾으면 "메뉴 확인됨"만, 못 찾아도 인증은 그대로).
  // 시연용 가짜 가게는 검색해도 나오지 않으니 "그 종류(한식) 음식을 파는 집"으로 보고, 종류에 맞는 음식이면 메뉴 확인
  const menuMatched =
    restaurant.categoryDetail === DEMO_CATEGORY_DETAIL
      ? food.verdict === 'FOOD' && food.fitsCategory
      : food.verdict === 'FOOD' && food.dish
        ? await isDishOnMenu(
            {
              name: restaurant.name,
              roadAddress: restaurant.roadAddress,
              regionName: restaurant.region.name,
            },
            food.dish,
          )
        : false;

  const reward = await prisma.$transaction(async (tx) => {
    // 같은 위치 확인으로 두 번 보내도 한 번만 처리되도록 잠그고 상태를 다시 본다
    const [locked] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM visit WHERE id = ${visit.id} FOR UPDATE`;
    if (locked?.status !== 'L') throw new AppError(VisitError.INVALID_VISIT_STATE);
    // 같은 가게 인증이 동시에 두 건 통과하지 않게 회원을 잠그고 다시 본다 (잠금 순서: visit → member)
    await lockMember(tx, userId);
    await assertCanVerify(userId, restaurant.id, now, visit.id, tx);
    await tx.visit.update({
      where: { id: visit.id },
      data: {
        sitePhotoKey: body.sitePhotoKey,
        photoTakenAt: photo.takenAt,
        photoLat: photo.lat ?? null,
        photoLng: photo.lng ?? null,
      },
    });
    return completeVerification(
      tx,
      { id: visit.id, userId, restaurantId: restaurant.id },
      restaurant.name,
      restaurant.sigunguId,
      now,
    );
  });
  return {
    verificationId: visit.id,
    status: 'VERIFIED',
    restaurant: { restaurantId: restaurant.id, name: restaurant.name },
    reward: { point: reward.point, levelUp: reward.levelUp },
    /** AI가 사진에서 본 음식 이름 (확인하지 못했으면 null) */
    dish: food.dish,
    /** 사진 속 음식이 이 가게 메뉴에 있다고 검색으로 확인됐는지 */
    menuMatched,
  };
}

// 영수증 확인은 OCR이 몇 초 걸려서 요청과 따로 돈다. 테스트는 flushReceiptChecks()로 끝날 때까지 기다린다.
const running = new Set<Promise<void>>();

export function scheduleReceiptCheck(visitId: bigint) {
  const job = processReceipt(visitId)
    .catch(async (err: unknown) => {
      console.error(`영수증 확인 실패 visit=${visitId}`, err);
      // READING(P)으로 영원히 남지 않게 실패로 바꾼다 (이미 바뀐 상태는 그대로)
      await prisma.visit
        .updateMany({
          where: { id: visitId, status: 'P', purgedAt: null },
          data: { status: 'F', failReason: 'UNREADABLE' },
        })
        .catch((e: unknown) => console.error(`영수증 실패 기록 실패 visit=${visitId}`, e));
    })
    .finally(() => running.delete(job));
  running.add(job);
}

/** 테스트 전용: 돌고 있는 영수증 확인이 모두 끝날 때까지 기다린다 */
export async function flushReceiptChecks() {
  while (running.size > 0) await Promise.all([...running]);
}

/**
 * VISIT-03 영수증 인증 요청 — status P로 접수하고 OCR은 따로 돌린다. 결과는 VISIT-04.
 * restaurantId가 없으면 홈에서 바로 찍은 영수증: OCR로 후보 가게를 찾아 status R("이 가게가 맞나요?") → VISIT-05
 */
export async function submitReceipt(userId: bigint, body: ReceiptBody, now = new Date()) {
  let restaurantId: bigint | null = null;
  if (body.restaurantId) {
    const restaurant = await findOpenRestaurant(body.restaurantId);
    await assertCanVerify(userId, restaurant.id, now);
    restaurantId = restaurant.id;
  }
  await assertUploadedImage(userId, 'RECEIPT', body.receiptImageKey);
  const visit = await prisma.visit.create({
    data: {
      userId,
      restaurantId,
      method: 'R',
      status: 'P',
      receiptImageKey: body.receiptImageKey,
      regDate: now,
    },
  });
  return { verificationId: visit.id, status: STATUS_API.P };
}

/** 가게 이름 비교용: 공백·기호·(주)를 지운다 */
export function normalizeStoreName(name: string) {
  return name
    .replace(/\(주\)|㈜|주식회사/g, '')
    .replace(/[\s()[\]{}·.,\-_'"&/]/g, '')
    .toLowerCase();
}

/** 영수증 가게명이 고른 가게와 같은지 (한쪽이 다른 쪽을 포함하면 같은 가게로 본다: "스이루 중앙대점" ↔ "스이루") */
export function storeNameMatches(receiptName: string, restaurantName: string) {
  const a = normalizeStoreName(receiptName);
  const b = normalizeStoreName(restaurantName);
  if (a.length < 2 || b.length < 2) return false;
  return a.includes(b) || b.includes(a);
}

interface StoreOcr {
  storeName: string | null;
  businessNo: string | null;
}

/** 영수증이 이 가게 것인지 — 사업자번호가 양쪽에 다 있으면 그것으로, 아니면 가게명으로 */
function receiptMatch(restaurant: { name: string; businessNo: string | null }, ocr: StoreOcr) {
  const businessNoMatched =
    restaurant.businessNo && ocr.businessNo ? restaurant.businessNo === ocr.businessNo : null;
  const storeNameMatched = ocr.storeName ? storeNameMatches(ocr.storeName, restaurant.name) : null;
  const matched =
    businessNoMatched === true || (businessNoMatched === null && storeNameMatched === true);
  return { businessNoMatched, storeNameMatched, matched };
}

/** 후보를 찾을 때 이름 검색에 쓰는 앞부분 ("(주)옛날손칼국수 가양점" → "옛날손칼") */
function nameSearchToken(storeName: string) {
  const name = storeName.replace(/\(주\)|㈜|주식회사/g, '').trim();
  const first = normalizeStoreName(name.split(/\s+/)[0]);
  // 첫 단어가 한 글자면("더 맛있는 식당") 공백을 뺀 전체 이름의 앞부분으로 찾는다
  const token = first.length >= 2 ? first : normalizeStoreName(name);
  return token.length >= 2 ? token.slice(0, 4) : null;
}

/**
 * 이름에 token이 들어간 가게 id 300개. 프랜차이즈처럼 많으면 가까운 순(위치가 없으면 id 순)으로 자른다 —
 * 집에서 올린 영수증이라 현재 위치 범위로 거르지는 않는다
 */
/** normalizeStoreName이 빼는 공백·기호 (MySQL REGEXP_REPLACE용) */
const STORE_NAME_SYMBOLS = '[[:space:]()\\[\\]{}·.,_\'"&/-]';

async function nameCandidateIds(token: string, near: { lat: number; lng: number } | null) {
  const pattern = `%${token.replace(/[\\%_]/g, '\\$&')}%`;
  // 경도 1도는 서울(북위 37.5도)에서 위도 1도의 약 0.8배 길이
  const order = near
    ? Prisma.sql`(POW(lat - ${near.lat}, 2) + POW((lng - ${near.lng}) * 0.8, 2)), id`
    : Prisma.sql`id`;
  // 가게명도 normalizeStoreName처럼 공백·기호를 빼고 비교한다 ("옛날 손칼국수" ↔ 영수증 "옛날손칼국수")
  const rows = await prisma.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM restaurant
    WHERE status = 'A' AND REGEXP_REPLACE(name, ${STORE_NAME_SYMBOLS}, '') LIKE ${pattern}
    ORDER BY ${order} LIMIT 300`;
  return rows.map((r) => r.id);
}

/**
 * 영수증과 맞는 가게 후보 (홈 영수증 인증). 사업자번호가 같은 가게가 있으면 그것만,
 * 없으면 가게명이 맞는 가게(다른 사업자번호가 등록된 가게는 다른 지점이라 뺀다). 이름이 똑같은 가게 → 가까운 가게 순
 */
export async function findReceiptCandidates(
  ocr: StoreOcr,
  near: { lat: number; lng: number } | null,
  limit = 5,
) {
  const select = {
    id: true,
    name: true,
    lat: true,
    lng: true,
    businessNo: true,
    roadAddress: true,
    category: { select: { name: true } },
  } as const;
  let rows = ocr.businessNo
    ? await prisma.restaurant.findMany({
        where: { status: 'A', businessNo: ocr.businessNo },
        select,
        take: 50,
      })
    : [];
  if (rows.length === 0 && ocr.storeName) {
    const token = nameSearchToken(ocr.storeName);
    const found = token
      ? await prisma.restaurant.findMany({
          where: { id: { in: await nameCandidateIds(token, near) } },
          select,
        })
      : [];
    rows = found.filter((r) => receiptMatch(r, ocr).matched);
  }
  const target = ocr.storeName ? normalizeStoreName(ocr.storeName) : null;
  const ranked = rows.map((r) => ({
    r,
    exact: target !== null && normalizeStoreName(r.name) === target,
    distanceM: near
      ? Math.round(distanceBetween(near.lat, near.lng, r.lat.toNumber(), r.lng.toNumber()))
      : null,
  }));
  ranked.sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      (a.distanceM ?? 0) - (b.distanceM ?? 0) ||
      a.r.name.length - b.r.name.length,
  );
  return ranked.slice(0, limit).map(({ r, distanceM }) => ({
    restaurantId: r.id,
    name: r.name,
    categoryName: r.category?.name ?? null,
    roadAddress: r.roadAddress,
    distanceM,
    matchedBy: ocr.businessNo && r.businessNo === ocr.businessNo ? 'BUSINESS_NO' : 'NAME',
  }));
}

/** 가게가 정해진 영수증 방문을 인증한다 (VISIT-03 가게 있음 / VISIT-05 공통). 같은 가게 인증이 이미 있으면 false */
async function verifyReceiptVisit(
  tx: Tx,
  visit: { id: bigint; userId: bigint },
  restaurant: { id: bigint; name: string; sigunguId: number; businessNo: string | null },
  ocr: StoreOcr,
  data: Prisma.VisitUncheckedUpdateInput,
  now: Date,
) {
  // 같은 가게 영수증 두 장이 함께 읽히면 앞의 것만 인증한다 (잠금 순서: visit → member)
  await lockMember(tx, visit.userId);
  try {
    await assertCanVerify(visit.userId, restaurant.id, now, visit.id, tx);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return { ok: false as const, error: err };
  }
  await tx.visit.update({ where: { id: visit.id }, data });
  // 처음 인증된 영수증의 사업자번호를 가게에 저장해 같은 이름 다른 지점을 구분한다.
  // 이름이 포함 관계로만 맞은 경우(다른 지점일 수 있음)는 저장하지 않는다
  const sameName =
    ocr.storeName !== null &&
    normalizeStoreName(ocr.storeName) === normalizeStoreName(restaurant.name);
  if (!restaurant.businessNo && ocr.businessNo && sameName) {
    await tx.restaurant.update({
      where: { id: restaurant.id },
      data: { businessNo: ocr.businessNo },
    });
  }
  const reward = await completeVerification(
    tx,
    { id: visit.id, userId: visit.userId, restaurantId: restaurant.id },
    restaurant.name,
    restaurant.sigunguId,
    now,
  );
  return { ok: true as const, reward };
}

const isExpiredReceipt = (paidAt: Date, now: Date) => {
  const ageMs = now.getTime() - paidAt.getTime();
  return ageMs > RECEIPT_VALID_DAYS * 86_400_000 || ageMs < -86_400_000;
};

/** 영수증 OCR → 검증 → 성공이면 인증 완료(가게 없음: 가게 확인 대기 R), 아니면 status F + fail_reason */
export async function processReceipt(visitId: bigint, now = new Date()) {
  const visit = await prisma.visit.findUnique({
    where: { id: visitId },
    include: {
      restaurant: { select: { id: true, name: true, sigunguId: true, businessNo: true } },
    },
  });
  if (!visit || visit.status !== 'P' || !visit.receiptImageKey) return;
  const restaurant = visit.restaurant;

  // OCR 도중 탈퇴해서 파기된(purged_at) 방문에는 영수증 정보를 다시 쓰지 않는다
  const fail = (failReason: string, extra: Prisma.VisitUpdateManyMutationInput = {}) =>
    prisma.visit.updateMany({
      where: { id: visit.id, status: 'P', purgedAt: null },
      data: { status: 'F', failReason, ...extra },
    });

  const url = await createReadUrl(visit.receiptImageKey, 600);
  const ext = visit.receiptImageKey.split('.').pop() ?? 'jpg';
  const receipt = url ? await readReceipt(url, ext) : null;
  if (
    !receipt ||
    !receipt.paidAt ||
    receipt.totalAmount === null ||
    (!receipt.storeName && !receipt.businessNo)
  ) {
    await fail('UNREADABLE', receipt ? { ocrRaw: receipt.raw as Prisma.InputJsonValue } : {});
    return;
  }

  const ocr: StoreOcr = { storeName: receipt.storeName, businessNo: receipt.businessNo };
  const ocrFields = {
    ocrRaw: receipt.raw as Prisma.InputJsonValue,
    ocrStoreName: receipt.storeName?.slice(0, 100) ?? null,
    ocrBusinessNo: receipt.businessNo,
    ocrApprovalNo: receipt.approvalNo?.slice(0, 20) ?? null,
    paidAt: receipt.paidAt,
    totalAmount: receipt.totalAmount,
  };
  if (isExpiredReceipt(receipt.paidAt, now)) {
    await fail('EXPIRED', ocrFields);
    return;
  }
  const match = restaurant ? receiptMatch(restaurant, ocr) : null;
  if (match && !match.matched) {
    await fail('STORE_MISMATCH', {
      ...ocrFields,
      storeNameMatched: match.storeNameMatched,
      businessNoMatched: match.businessNoMatched,
    });
    return;
  }
  if (!restaurant && (await findReceiptCandidates(ocr, null, 1)).length === 0) {
    await fail('STORE_NOT_FOUND', ocrFields);
    return;
  }
  const receiptHash = createHash('sha256')
    .update(
      [
        receipt.businessNo ?? receipt.storeName,
        receipt.paidAt.toISOString(),
        receipt.totalAmount,
        receipt.approvalNo ?? '',
      ].join('|'),
    )
    .digest('hex');

  try {
    await prisma.$transaction(async (tx) => {
      // 탈퇴(파기)와 같은 방문 행 잠금으로 순서를 맞춘다 — 파기가 먼저 끝났으면 아무것도 쓰지 않는다
      const [locked] = await tx.$queryRaw<{ status: string; purged_at: Date | null }[]>`
        SELECT status, purged_at FROM visit WHERE id = ${visit.id} FOR UPDATE`;
      if (locked?.status !== 'P' || locked.purged_at !== null) return;
      if (receipt.items.length > 0) {
        await tx.visitReceiptItem.createMany({
          data: receipt.items.map((item) => ({ visitId: visit.id, ...item })),
        });
      }
      if (!restaurant || !match) {
        // 홈 영수증: 같은 영수증 재사용은 여기서 막고(receipt_hash unique), 가게는 VISIT-05에서 고른다
        await tx.visit.update({
          where: { id: visit.id },
          data: { ...ocrFields, receiptHash, status: 'R' },
        });
        return;
      }
      const result = await verifyReceiptVisit(
        tx,
        visit,
        restaurant,
        ocr,
        {
          ...ocrFields,
          storeNameMatched: match.storeNameMatched,
          businessNoMatched: match.businessNoMatched,
          receiptHash,
        },
        now,
      );
      if (!result.ok) {
        await tx.visitReceiptItem.deleteMany({ where: { visitId: visit.id } });
        await tx.visit.update({
          where: { id: visit.id },
          data: { ...ocrFields, status: 'F', failReason: 'ALREADY_VERIFIED' },
        });
      }
    });
  } catch (err) {
    // 같은 영수증(receipt_hash unique)을 이미 다른 인증에 썼다
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      await fail('DUPLICATE', ocrFields);
      return;
    }
    throw err;
  }
}

/** VISIT-05 홈 영수증 — "이 가게가 맞나요?"에서 가게를 고르면 인증한다 (영수증과 맞는 가게만) */
export async function confirmReceiptRestaurant(
  userId: bigint,
  visitId: number,
  body: RestaurantConfirmBody,
  now = new Date(),
) {
  const visit = await findMyVisit(userId, visitId);
  if (visit.method !== 'R' || visit.status !== 'R')
    throw new AppError(VisitError.INVALID_VISIT_STATE);
  const restaurant = await findOpenRestaurant(body.restaurantId);
  const ocr: StoreOcr = { storeName: visit.ocrStoreName, businessNo: visit.ocrBusinessNo };
  const match = receiptMatch(restaurant, ocr);
  if (!match.matched) throw new AppError(VisitError.RESTAURANT_NOT_CANDIDATE);
  // 후보 목록(findReceiptCandidates)과 같게: 사업자번호가 같은 가게가 있으면 그 가게만 고를 수 있다
  if (ocr.businessNo && restaurant.businessNo !== ocr.businessNo) {
    const sameBusinessNo = await prisma.restaurant.count({
      where: { status: 'A', businessNo: ocr.businessNo },
    });
    if (sameBusinessNo > 0) throw new AppError(VisitError.RESTAURANT_NOT_CANDIDATE);
  }
  if (visit.paidAt && isExpiredReceipt(visit.paidAt, now)) {
    await prisma.visit.update({
      where: { id: visit.id },
      data: { status: 'F', failReason: 'EXPIRED' },
    });
    return {
      verificationId: visit.id,
      status: STATUS_API.F,
      failReason: 'EXPIRED',
      failMessage: FAIL_MESSAGES.EXPIRED,
      restaurant: null,
      reward: null,
    };
  }
  const reward = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM visit WHERE id = ${visit.id} FOR UPDATE`;
    if (locked?.status !== 'R') throw new AppError(VisitError.INVALID_VISIT_STATE);
    const result = await verifyReceiptVisit(
      tx,
      visit,
      restaurant,
      ocr,
      {
        restaurantId: restaurant.id,
        storeNameMatched: match.storeNameMatched,
        businessNoMatched: match.businessNoMatched,
      },
      now,
    );
    if (!result.ok) throw result.error;
    return result.reward;
  });
  return {
    verificationId: visit.id,
    status: STATUS_API.V,
    failReason: null,
    failMessage: null,
    restaurant: { restaurantId: restaurant.id, name: restaurant.name },
    reward: { point: reward.point, levelUp: reward.levelUp },
  };
}

/** VISIT-04 방문 인증 결과 조회 */
export async function getVerification(
  userId: bigint,
  visitId: number,
  query: VerificationQuery = {},
  now = new Date(),
) {
  const visit = await prisma.visit.findUnique({
    where: { id: BigInt(visitId) },
    include: {
      restaurant: {
        select: {
          id: true,
          name: true,
          categoryDetail: true,
          category: { select: { name: true } },
        },
      },
      visitReceiptItems: { orderBy: { id: 'asc' } },
      review: { select: { id: true } },
    },
  });
  if (!visit || visit.userId !== userId) throw new AppError(VisitError.VISIT_NOT_FOUND);
  const near =
    query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : null;
  const [receiptImageUrl, sitePhotoUrl, candidates] = await Promise.all([
    createReadUrl(visit.receiptImageKey),
    createReadUrl(visit.sitePhotoKey),
    visit.status === 'R'
      ? findReceiptCandidates(
          { storeName: visit.ocrStoreName, businessNo: visit.ocrBusinessNo },
          near,
        )
      : null,
  ]);
  const expiresAt =
    visit.status === 'L' && visit.checkinAt
      ? addSeconds(visit.checkinAt, LOCATION_CHECK_TTL_SEC)
      : null;
  return {
    verificationId: visit.id,
    method: METHOD_API[visit.method] ?? visit.method,
    status: STATUS_API[visit.status] ?? visit.status,
    failReason: visit.failReason,
    failMessage: visit.failReason ? (FAIL_MESSAGES[visit.failReason] ?? null) : null,
    restaurant: visit.restaurant
      ? {
          restaurantId: visit.restaurant.id,
          name: visit.restaurant.name,
          categoryName: visit.restaurant.category?.name ?? null,
        }
      : null,
    receipt:
      visit.method === 'R'
        ? {
            storeName: visit.ocrStoreName,
            paidAt: toKstIsoOrNull(visit.paidAt),
            totalAmount: visit.totalAmount,
            storeNameMatched: visit.storeNameMatched,
            businessNoMatched: visit.businessNoMatched,
            items: visit.visitReceiptItems.map((i) => ({
              menuName: i.menuName,
              quantity: i.quantity,
              price: i.price,
            })),
          }
        : null,
    onSite:
      visit.method === 'S'
        ? {
            distanceM: visit.checkinDistanceM,
            allowedM: ALLOWED_DISTANCE_M,
            checkedAt: toKstIsoOrNull(visit.checkinAt),
            ...stayView(visit.checkinAt, now, staySecFor(visit.restaurant)),
          }
        : null,
    receiptImageUrl,
    sitePhotoUrl,
    isLocal: visit.isLocal,
    verifiedAt: toKstIsoOrNull(visit.verifiedAt),
    expiresAt: expiresAt ? toKstIso(expiresAt) : null,
    isExpired: expiresAt ? expiresAt < now : false,
    candidates,
    canRate: visit.status === 'V',
    reviewId: visit.review?.id ?? null,
  };
}
