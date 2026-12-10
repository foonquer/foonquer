// 방문 인증 API (VISIT-01~05)

import { api } from '../lib/api';
import type { Coords } from './restaurants';
import type { LevelUp } from './reviews';

export type VerificationStatus =
  | 'READING' // 영수증 읽는 중
  | 'RESTAURANT_CHECK' // 홈 영수증: "이 가게가 맞나요?"
  | 'LOCATION_CHECKED' // 현장인증 위치 확인까지
  | 'VERIFIED' // 인증 완료 (별점을 남기면 정복)
  | 'CONQUERED'
  | 'FAILED';

export type FailReason =
  | 'UNREADABLE'
  | 'DUPLICATE'
  | 'ALREADY_VERIFIED'
  | 'STORE_NOT_FOUND'
  | 'STORE_MISMATCH'
  | 'EXPIRED'
  | 'TOO_FAR'
  | 'PHOTO_UNCLEAR'
  | 'PHOTO_MISMATCH';

export type VisitReward = { point: number; levelUp: LevelUp | null };

/** VISIT-01 현장 위치 확인 (100m 안이면 위치 확인 기록을 만든다) */
export const checkLocation = (body: {
  restaurantId: number;
  lat: number;
  lng: number;
  accuracyM?: number;
}) =>
  api.post<{
    verificationId: number;
    restaurantId: number;
    distanceM: number;
    allowedM: number;
    expiresAt: string;
    /** 이 시각부터 음식 사진 인증 (위치 확인 + 대기 시간, 기본 10분) */
    photoAvailableAt: string;
    /** 서버 기준 지금 남은 초 (앱 타이머는 이 값으로 센다) */
    stayRemainingSec: number;
  }>('/visit-verifications/location-checks', body);

/** VISIT-02 현장 사진 인증 */
export const completeOnSite = (
  verificationId: number,
  body: {
    sitePhotoKey: string;
    /** CAMERA면 찍은 순간 내 위치(capture*)가 가게 100m 안이어야 한다. 갤러리 사진의 EXIF는 서버가 파일에서 읽는다 */
    source: 'CAMERA' | 'GALLERY';
    captureLat?: number;
    captureLng?: number;
    captureAccuracyM?: number;
  },
) =>
  api.post<{
    verificationId: number;
    status: 'VERIFIED';
    restaurant: { restaurantId: number; name: string };
    reward: VisitReward;
    /** AI가 사진에서 본 음식 이름 (확인하지 못했으면 null) */
    dish?: string | null;
    /** 사진 속 음식이 이 가게 메뉴에 있다고 검색으로 확인됐는지 */
    menuMatched?: boolean;
  }>(`/visit-verifications/${verificationId}/on-site`, body);

/** VISIT-03 영수증 인증 요청. restaurantId가 없으면 홈에서 찍은 영수증 (결과는 VISIT-04) */
export const submitReceipt = (body: { restaurantId?: number; receiptImageKey: string }) =>
  api.post<{ verificationId: number; status: VerificationStatus }>(
    '/visit-verifications/receipt',
    body,
  );

export type ReceiptCandidate = {
  restaurantId: number;
  name: string;
  categoryName: string | null;
  roadAddress: string | null;
  distanceM: number | null;
  matchedBy: 'BUSINESS_NO' | 'NAME';
};

export type Verification = {
  verificationId: number;
  method: 'RECEIPT' | 'ON_SITE';
  status: VerificationStatus;
  failReason: FailReason | null;
  failMessage: string | null;
  restaurant: { restaurantId: number; name: string; categoryName: string | null } | null;
  receipt: {
    storeName: string | null;
    paidAt: string | null;
    totalAmount: number | null;
    storeNameMatched: boolean | null;
    businessNoMatched: boolean | null;
    items: { menuName: string; quantity: number | null; price: number | null }[];
  } | null;
  onSite: {
    distanceM: number | null;
    allowedM: number;
    checkedAt: string | null;
    /** 음식 사진 인증이 열리는 시각·서버 기준 남은 초 (옛 서버 응답에는 없을 수 있다) */
    photoAvailableAt?: string | null;
    stayRemainingSec?: number;
  } | null;
  receiptImageUrl: string | null;
  sitePhotoUrl: string | null;
  isLocal: boolean;
  verifiedAt: string | null;
  expiresAt: string | null;
  isExpired: boolean;
  /** 가게 확인 대기(RESTAURANT_CHECK)일 때 후보 가게 (가까운 순) */
  candidates: ReceiptCandidate[] | null;
  /** 별점을 남길 수 있는지 (VERIFIED) */
  canRate: boolean;
  reviewId: number | null;
};

/** VISIT-04 방문 인증 결과 */
export const getVerification = (verificationId: number, coords?: Coords | null) =>
  api.get<Verification>(`/visit-verifications/${verificationId}`, coords ?? undefined);

/** VISIT-05 홈 영수증 "이 가게가 맞나요?"에서 가게 고르기 */
export const confirmReceiptRestaurant = (verificationId: number, restaurantId: number) =>
  api.post<{
    verificationId: number;
    status: VerificationStatus;
    failReason: FailReason | null;
    failMessage: string | null;
    restaurant: { restaurantId: number; name: string } | null;
    reward: VisitReward | null;
  }>(`/visit-verifications/${verificationId}/restaurant`, { restaurantId });
