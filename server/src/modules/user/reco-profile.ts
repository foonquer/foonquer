import type { Db } from '../../common/db';
import { distanceBetween } from '../../common/geo';
import { prisma } from '../../lib/prisma';
import { REVISIT_INTENT_MIN_SCORE } from '../restaurant/restaurant-stat-calc';
import { AppError } from '../../common/errors/app-error';
import { UserError } from './user.errors';

// 추천 설문 + 쌓인 기록으로 만드는 내 추천 기준 (2026-12-07).
// 가입 때 고른 설문(좋아하는 음식 · 새로운 곳 vs 가던 곳 · 얼마나 멀리까지)으로 시작하고,
// 방문이 쌓일수록 실제 기록 쪽으로 옮겨 간다: 값 = (α × 설문 + 기록 합) ÷ (α + 기록 수), α = 방문 5번.
// 따로 저장하지 않고 추천할 때마다 계산한다.

/** 설문을 방문 몇 번만큼 믿을지 (이만큼 방문하면 설문과 기록이 반반) */
export const SURVEY_WEIGHT = 5;
/** 맛 별점이 이보다 낮은 방문(다시 안 갈 곳)은 그 음식 종류를 이만큼만 센다 */
const DISLIKED_VISIT_WEIGHT = 0.3;
/** 기록으로 볼 최근 방문 수 */
const RECENT_VISITS = 100;

export const EXPLORE_PREFS = ['NEW', 'BOTH', 'FAMILIAR'] as const;
export type ExplorePref = (typeof EXPLORE_PREFS)[number];
export const DISTANCE_PREFS = ['WALK', 'DONG', 'GU'] as const;
export type DistancePref = (typeof DISTANCE_PREFS)[number];

const EXPLORE_CODE: Record<ExplorePref, string> = { NEW: 'N', BOTH: 'B', FAMILIAR: 'F' };
const DISTANCE_CODE: Record<DistancePref, string> = { WALK: 'W', DONG: 'D', GU: 'G' };
export const explorePrefOf = (code: string): ExplorePref =>
  EXPLORE_PREFS.find((p) => EXPLORE_CODE[p] === code) ?? 'BOTH';
export const distancePrefOf = (code: string): DistancePref =>
  DISTANCE_PREFS.find((p) => DISTANCE_CODE[p] === code) ?? 'DONG';
export const explorePrefCode = (p: ExplorePref) => EXPLORE_CODE[p];
export const distancePrefCode = (p: DistancePref) => DISTANCE_CODE[p];

/** 새로운 곳을 고르는 비율 (설문) */
const NEW_SHARE: Record<ExplorePref, number> = { NEW: 1, BOTH: 0.5, FAMILIAR: 0 };
/** 편하게 가는 거리 km (설문): 걸어서 10분 / 동네 안 / 구 안 */
const COMFORT_KM: Record<DistancePref, number> = { WALK: 0.8, DONG: 1.5, GU: 4 };

export interface RecoSurvey {
  preferredCategoryIds: number[];
  explorePref: ExplorePref;
  distancePref: DistancePref;
}

/** 방문 하나 (오래된 것부터) */
export interface RecoVisit {
  restaurantId: bigint;
  categoryId: number | null;
  /** 내 맛 별점 (아직 안 남겼으면 null) */
  score: number | null;
  /** 내 동 중심에서 그 가게까지 km (모르면 null) */
  km: number | null;
}

export interface RecoProfile {
  /** 음식 종류별 선호도 a_c (합 1) */
  affinity: Map<number, number>;
  /** 새로운 곳을 고르는 비율 0~1 */
  newShare: number;
  /** 편하게 가는 거리 km */
  comfortKm: number;
  /** 기록으로 센 방문 수 */
  visitCount: number;
}

const blend = (survey: number, observedSum: number, n: number) =>
  (SURVEY_WEIGHT * survey + observedSum) / (SURVEY_WEIGHT + n);

/** 설문과 방문 기록을 섞는다 (순수 함수) */
export function buildRecoProfile(survey: RecoSurvey, visits: RecoVisit[]): RecoProfile {
  // 음식 종류: 설문에서 고른 종류에 α를 나눠 주고, 방문마다 그 종류에 g(맛 별점 2.5 이상·미평가 1, 그 아래 0.3)
  const mass = new Map<number, number>();
  const add = (categoryId: number, w: number) =>
    mass.set(categoryId, (mass.get(categoryId) ?? 0) + w);
  for (const id of survey.preferredCategoryIds) {
    add(id, SURVEY_WEIGHT / survey.preferredCategoryIds.length);
  }
  for (const v of visits) {
    if (v.categoryId === null) continue;
    add(
      v.categoryId,
      v.score !== null && v.score < REVISIT_INTENT_MIN_SCORE ? DISLIKED_VISIT_WEIGHT : 1,
    );
  }
  const total = [...mass.values()].reduce((s, w) => s + w, 0);
  const affinity = new Map([...mass].map(([id, w]) => [id, total > 0 ? w / total : 0]));

  // 새로운 곳: 처음 가 본 가게 방문의 비율
  const seen = new Set<string>();
  let firstVisits = 0;
  for (const v of visits) {
    const key = v.restaurantId.toString();
    if (!seen.has(key)) firstVisits += 1;
    seen.add(key);
  }

  // 거리: 실제로 다닌 거리 평균
  const kms = visits.flatMap((v) => (v.km === null ? [] : [v.km]));

  return {
    affinity,
    newShare: blend(NEW_SHARE[survey.explorePref], firstVisits, visits.length),
    comfortKm: blend(
      COMFORT_KM[survey.distancePref],
      kms.reduce((s, k) => s + k, 0),
      kms.length,
    ),
    visitCount: visits.length,
  };
}

/** 거리 감점 (1km마다). 편한 거리가 동네 안(1.5km)이면 0.2 — 설문 전과 같다 */
export const distancePenaltyPerKm = (p: RecoProfile) => 0.3 / p.comfortKm;

/** 선호도가 가장 높은 음식 종류들: 가장 높은 것의 절반 이상, 3개까지 (높은 순) */
export function topCategoryIds(p: RecoProfile) {
  const sorted = [...p.affinity].filter(([, a]) => a > 0).sort((x, y) => y[1] - x[1]);
  const max = sorted[0]?.[1] ?? 0;
  return sorted
    .filter(([, a]) => a >= max / 2)
    .slice(0, 3)
    .map(([id]) => id);
}

/** 설문 답 (회원이 없으면 기본값) */
export async function loadRecoSurvey(db: Db, userId: bigint): Promise<RecoSurvey> {
  const [member, preferred] = await Promise.all([
    db.member.findUnique({
      where: { id: userId },
      select: { explorePref: true, distancePref: true },
    }),
    db.memberPreferredCategory.findMany({
      where: { userId },
      select: { categoryId: true },
      orderBy: { category: { sortOrder: 'asc' } },
    }),
  ]);
  return {
    preferredCategoryIds: preferred.map((c) => c.categoryId),
    explorePref: explorePrefOf(member?.explorePref ?? 'B'),
    distancePref: distancePrefOf(member?.distancePref ?? 'D'),
  };
}

/**
 * 내 추천 기준. useVisits가 false면(방문 기록으로 맞춤 추천을 끔) 설문만 쓴다.
 * home은 거리를 잴 내 동 중심 (모르면 거리 기록은 쓰지 않는다)
 */
export async function loadRecoProfile(
  db: Db,
  userId: bigint,
  opts: { useVisits: boolean; home: { lat: number; lng: number } | null },
): Promise<RecoProfile> {
  const survey = await loadRecoSurvey(db, userId);
  if (!opts.useVisits) return buildRecoProfile(survey, []);
  const rows = await db.visit.findMany({
    where: { userId, status: { in: ['V', 'C'] }, restaurantId: { not: null } },
    orderBy: { verifiedAt: 'desc' },
    take: RECENT_VISITS,
    select: {
      restaurantId: true,
      restaurant: { select: { categoryId: true, lat: true, lng: true } },
      review: { select: { overallScore: true } },
    },
  });
  const { home } = opts;
  const visits = rows.reverse().flatMap((v) =>
    v.restaurantId && v.restaurant
      ? [
          {
            restaurantId: v.restaurantId,
            categoryId: v.restaurant.categoryId,
            score: v.review?.overallScore.toNumber() ?? null,
            km: home
              ? distanceBetween(
                  home.lat,
                  home.lng,
                  v.restaurant.lat.toNumber(),
                  v.restaurant.lng.toNumber(),
                ) / 1000
              : null,
          },
        ]
      : [],
  );
  return buildRecoProfile(survey, visits);
}

/** 첫 추천 맛집(RECO-01)에서 먼저 보여 줄 음식 종류 (이름과 함께, 선호도 높은 순) */
export async function loadTopCategories(userId: bigint) {
  const member = await prisma.member.findUnique({
    where: { id: userId },
    select: { personalizedReco: true },
  });
  const profile = await loadRecoProfile(prisma, userId, {
    useVisits: member?.personalizedReco ?? true,
    home: null,
  });
  const ids = topCategoryIds(profile);
  if (ids.length === 0) return [];
  const categories = await prisma.category.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return ids.flatMap((id) => {
    const c = categories.find((x) => x.id === id);
    return c ? [{ categoryId: c.id, categoryName: c.name }] : [];
  });
}

/** S-05-1에서 고른 카테고리가 모두 있는지 확인하고 id 순서(= 칩 순서)로 돌려준다 */
export async function requirePreferredCategories(ids: number[]) {
  const categories = await prisma.category.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  });
  if (categories.length !== ids.length) throw new AppError(UserError.PREFERRED_CATEGORY_INVALID);
  return categories;
}

async function surveyView(userId: bigint) {
  const survey = await loadRecoSurvey(prisma, userId);
  const categories = await prisma.category.findMany({
    where: { id: { in: survey.preferredCategoryIds } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  });
  return {
    preferredCategories: categories.map((c) => ({ categoryId: c.id, categoryName: c.name })),
    explorePref: survey.explorePref,
    distancePref: survey.distancePref,
  };
}

/** USER-11 추천 설문 조회 (내 정보 → 추천 설문) */
export const getRecoSurvey = (userId: bigint) => surveyView(userId);

/** USER-12 추천 설문 저장. 좋아하는 음식은 통째로 바꾼다 */
export async function updateRecoSurvey(
  userId: bigint,
  body: { preferredCategoryIds: number[]; explorePref: ExplorePref; distancePref: DistancePref },
  now = new Date(),
) {
  const categories = await requirePreferredCategories(body.preferredCategoryIds);
  await prisma.$transaction([
    prisma.member.update({
      where: { id: userId },
      data: {
        explorePref: explorePrefCode(body.explorePref),
        distancePref: distancePrefCode(body.distancePref),
      },
    }),
    prisma.memberPreferredCategory.deleteMany({ where: { userId } }),
    prisma.memberPreferredCategory.createMany({
      data: categories.map((c) => ({ userId, categoryId: c.id, regDate: now })),
    }),
  ]);
  return surveyView(userId);
}
