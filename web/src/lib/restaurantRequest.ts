import type { BusinessDay, BusinessHours } from '../api/restaurants';

/** 지도(MAP-03)에서 "먹장깨기에 없어요" 가게를 눌러 들어올 때 넘기는 값 */
export type RestaurantRequestState = {
  name: string;
  kakaoPlaceId: string | null;
  lat: number;
  lng: number;
};

export const REQUEST_DAYS: { value: BusinessDay; label: string }[] = [
  { value: 'mon', label: '월' },
  { value: 'tue', label: '화' },
  { value: 'wed', label: '수' },
  { value: 'thu', label: '목' },
  { value: 'fri', label: '금' },
  { value: 'sat', label: '토' },
  { value: 'sun', label: '일' },
];

/** 여는·닫는 시각이 있으면 쉬는 요일만 빼고 매일 같은 시간 (서버 business_hours 형식) */
export function toBusinessHours(open: string, close: string, closedDays: BusinessDay[]) {
  if (!open || !close) return undefined;
  return Object.fromEntries(
    REQUEST_DAYS.map(({ value }) => [value, closedDays.includes(value) ? [] : [{ open, close }]]),
  ) as BusinessHours;
}
