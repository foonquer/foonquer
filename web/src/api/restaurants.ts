// 지도·가게·검색·추천 API (MAP-01·02, REST-01, SEARCH-01·02, RECO-01)

import { api } from '../lib/api';

export type ConquestState = 'CONQUERED' | 'MOVING' | 'NOT_CONQUERED';

/** score: 맛 별점 — 신뢰도 가중 별점 R (리뷰가 없거나 아직 계산 전이면 null → "아직 별점이 없어요") */
export type Rating = { score: number | null; reviewCount: number };

export type TasteKey = 'taste' | 'cleanliness' | 'portion' | 'service' | 'price';

/** 내 종합 별점 = 항목 평균 × 내 취향 비중 (맛 별점이 없으면 score null) */
export type MyOverall = {
  score: number | null;
  items: { key: TasteKey; average: number | null; weightPercent: number | null }[];
};

/** 가게 종합 평점: 맛·청결·양·서비스·가격 평균의 단순 평균 (모두에게 같다) */
export type StoreOverall = {
  score: number | null;
  items: { key: TasteKey; average: number | null }[];
};

export type BusinessStatus = {
  isOpen: boolean;
  todayOpenTime: string | null;
  todayCloseTime: string | null;
};

export type Bounds = { swLat: number; swLng: number; neLat: number; neLng: number };

/** 지도·목록 정렬과 거리 계산에 쓰는 내 위치 (없으면 거리를 빼고 받는다) */
export type Coords = { lat: number; lng: number };

/** MAP-01 지도 핀 */
export type MapRestaurant = {
  restaurantId: number;
  name: string;
  categoryId: number | null;
  categoryName: string | null;
  /** 시연용 가짜 가게 (현장인증 근처 가게에 1km 안이면 보여 준다). 옛 서버 응답에는 없다 */
  isDemo?: boolean;
  lat: number;
  lng: number;
  conquestState: ConquestState;
  conqueredInPastSeason: boolean;
  isSaved: boolean;
  /** 신뢰 별점. 리뷰가 없으면 score null (1개부터 핀 옆 ★) */
  rating: { score: number | null; reviewCount: number };
};

/** mineOnly: 내가 찜한 곳·정복한 곳만 */
export const getMapRestaurants = (query: Bounds & { mineOnly?: boolean }, signal?: AbortSignal) =>
  api.get<{ items: MapRestaurant[]; totalCount: number; truncated: boolean }>(
    '/map/restaurants',
    query,
    signal,
  );

/** MAP-03 누른 자리 근처 음식점 한 곳. restaurantId가 null이면 아직 먹장깨기에 없는 카카오 가게 */
export type NearbyPlace = {
  name: string;
  restaurantId: number | null;
  /** 먹장깨기에 없는 카카오 가게의 장소 ID (가게 정보 제보에 같이 보낸다) */
  kakaoPlaceId: string | null;
  categoryName: string | null;
};

/** 영업시간: 요일(mon~sun)별 영업 구간, 24시간제 "HH:MM". 빈 배열은 휴무 */
export type BusinessDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type BusinessHours = Partial<Record<BusinessDay, { open: string; close: string }[]>>;

/** REST-03 가게 정보 제보 (먹장깨기에 없는 가게, 운영자가 확인 후 등록) */
export type RestaurantRequestInput = {
  kakaoPlaceId?: string;
  name: string;
  categoryId: number;
  roadAddress: string;
  businessHours?: BusinessHours;
  menu?: string;
  memo?: string;
  photoKey?: string;
  lat: number;
  lng: number;
};
export const submitRestaurantRequest = (body: RestaurantRequestInput) =>
  api.call<{ requestId: number; status: 'PENDING' }>('POST', '/restaurants/requests', { body });

/** MAP-03 누른 자리 근처 음식점, 가까운 순 5곳까지 (카카오 음식점·카페 기준) */
export const getNearbyPlaces = (query: Coords & { radiusM: number }, signal?: AbortSignal) =>
  api.get<{ items: NearbyPlace[] }>('/map/nearby-places', query, signal);

/** MAP-02 가게 미리보기 */
export type RestaurantPreview = {
  restaurantId: number;
  name: string;
  categoryId: number | null;
  categoryName: string | null;
  /** 대표 사진 (인증 리뷰 사진, 없으면 null → 음식 종류 그림) */
  imageUrl: string | null;
  sigunguName: string | null;
  dongName: string | null;
  distanceM: number | null;
  rating: Rating;
  /** 내 종합 별점 ("★ 4.2 맛 · 내 종합 4.0") */
  myOverallScore: number | null;
  /** 마패: 뒷광고·리뷰 이벤트가 확인된 가게 */
  hasMapae: boolean;
  businessStatus: BusinessStatus | null;
  currentSeasonConquerorCount: number;
  conquestState: ConquestState;
  conqueredInPastSeason: boolean;
  isSaved: boolean;
  myConquest: {
    conqueredAt: string;
    myScore: number | null;
    revisitIntent: boolean | null;
    hasTextReview: boolean;
    reviewId: number | null;
  } | null;
  moving: { visitId: number; verifiedAt: string } | null;
};

export const getRestaurantPreview = (restaurantId: number, coords?: Coords | null) =>
  api.get<RestaurantPreview>(`/restaurants/${restaurantId}/preview`, coords ?? undefined);

/** REST-01 음식점 상세 */
export type RestaurantDetail = {
  restaurantId: number;
  kakaoPlaceId: string | null;
  name: string;
  /** A 영업 / C 폐업 */
  status: 'A' | 'C';
  categoryId: number | null;
  categoryName: string | null;
  /** 대표 사진 (인증 리뷰 사진, 없으면 null → 음식 종류 그림) */
  imageUrl: string | null;
  /** 공공데이터 업종 소분류. 예) 국수/칼국수 */
  categoryDetail: string | null;
  /** 카카오에서 실시간으로 찾은 전화번호 (저장하지 않는다) */
  phone: string | null;
  roadAddress: string | null;
  jibunAddress: string | null;
  sigunguName: string | null;
  dongName: string | null;
  lat: number;
  lng: number;
  distanceM: number | null;
  kakaoPlaceUrl: string | null;
  businessHours: Record<string, { open: string; close: string }[]> | null;
  businessStatus: BusinessStatus | null;
  rating: Rating;
  /** 항목별 평균의 "내 종합"과 계산 보기 시트 */
  /** 가게 종합 평점 (맛 별점 아래, 누르면 항목별 평균). 옛 서버 응답에는 없을 수 있다 */
  storeOverall?: StoreOverall;
  myOverall: MyOverall;
  /** 마패: 뒷광고·리뷰 이벤트가 확인된 가게 → "리뷰 이벤트를 하는 가게입니다" */
  hasMapae: boolean;
  /** 마패가 방문자 사진 제보로 붙었으면 그 제보자 수 (운영자가 붙였으면 0). 옛 서버 응답에는 없을 수 있다 */
  mapaeReportCount?: number;
  stats: {
    cleanliness: number | null;
    portion: number | null;
    service: number | null;
    price: number | null;
    revisitIntentRate: number | null;
    revisitIntentCount: number;
    localVisitRate: number | null;
    revisitRate: number | null;
    textReviewCount: number;
    photoReviewCount: number;
    visitCount: number;
    currentSeasonConquerorCount: number;
  };
  my: {
    conquestState: ConquestState;
    conqueredInPastSeason: boolean;
    conqueredAt: string | null;
    myScore: number | null;
    myReviewId: number | null;
    movingVisitId: number | null;
    isSaved: boolean;
  };
};

export const getRestaurant = (restaurantId: number, coords?: Coords | null) =>
  api.get<RestaurantDetail>(`/restaurants/${restaurantId}`, coords ?? undefined);

/** SEARCH-01 검색 홈 (음식 종류 12개와 동네별 가게 수) */
export type Category = { categoryId: number; name: string; restaurantCount: number };

export const getSearchHome = (regionId: number) =>
  api.get<{
    region: { regionId: number; dongName: string; sigunguId: number; sigunguName: string };
    categories: Category[];
  }>('/search/home', { regionId });

/** SEARCH-02·RECO-01 목록 카드 */
export type RestaurantCardItem = {
  restaurantId: number;
  name: string;
  categoryId: number | null;
  categoryName: string | null;
  /** 대표 사진 (인증 리뷰 사진, 없으면 null → 음식 종류 그림) */
  imageUrl: string | null;
  /** 업종 소분류 (예: 해장국·냉면). 옛 서버 응답에는 없을 수 있다 */
  categoryDetail?: string | null;
  distanceM: number | null;
  rating: Rating;
  /** 내 종합 별점 ("★ 4.6 맛 · 내 종합 4.4") */
  myOverallScore: number | null;
  hasMapae: boolean;
  revisitRate: number | null;
  localVisitRate: number | null;
  conquestState: ConquestState;
};

export type SearchSort = 'LOCAL_POPULAR' | 'REVISIT' | 'DISTANCE';
export type SearchScope = 'DONG' | 'SIGUNGU';

export type SearchResult = {
  items: (RestaurantCardItem & {
    matchedBy: 'NAME' | 'MENU' | null;
    matchedMenuName: string | null;
  })[];
  page: number;
  size: number;
  totalCount: number;
  hasNext: boolean;
  emptyGuide: { canSearchSigungu: boolean; similarKeywords: string[] } | null;
};

/** SEARCH-02 키워드·음식 종류 검색. 결과가 없을 때 서버 문구도 쓰려고 message까지 받는다 */
export const searchRestaurants = (query: {
  keyword?: string;
  categoryId?: number;
  regionId: number;
  scope: SearchScope;
  sort: SearchSort;
  lat?: number;
  lng?: number;
  page?: number;
  size?: number;
}) => api.call<SearchResult>('GET', '/restaurants/search', { query });

/** RECO-01 추천 맛집 */
export type RecommendationType = 'LOCAL_POPULAR' | 'REVISIT' | 'RATING';

export type RecommendationItem = RestaurantCardItem & { rank: number; visitorCount: number };

export const getRecommendations = (query: {
  type: RecommendationType;
  regionId: number;
  categoryId?: number;
  lat?: number;
  lng?: number;
  page?: number;
  size?: number;
}) =>
  api.get<{
    type: RecommendationType;
    /** 좋아하는 음식(S-05-1) 가게를 먼저 보여 줬으면 그 카테고리 (카테고리를 골랐으면 빈 배열) */
    preferredCategories: { categoryId: number; categoryName: string }[];
    region: {
      regionId: number;
      level: number;
      dongName: string | null;
      sigunguId: number;
      sigunguName: string;
    };
    items: RecommendationItem[];
    page: number;
    size: number;
    totalCount: number;
    hasNext: boolean;
  }>('/recommendations', query);
