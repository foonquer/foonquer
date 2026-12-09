import { z } from 'zod';
import { pageQuery } from '../../common/pagination';
import { businessHoursSchema } from './business-hours';

const text = (max: number) => z.string().trim().min(1).max(max);
const lat = z.number().min(33).max(39);
const lng = z.number().min(124).max(132);

/** REST-03 가게 정보 제보 */
export const restaurantRequestBody = z.object({
  /** 지도에서 누른 카카오 장소 ID (MAP-03 kakaoPlaceId) */
  kakaoPlaceId: z
    .string()
    .regex(/^\d{1,20}$/)
    .optional(),
  name: text(100),
  categoryId: z.number().int().positive(),
  roadAddress: text(255),
  businessHours: businessHoursSchema.optional(),
  menu: text(100).optional(),
  memo: text(200).optional(),
  /** UPLOAD-01 purpose STORE_REQUEST로 올린 가게(간판) 사진 */
  photoKey: z.string().min(1).max(255).optional(),
  /** 지도에서 누른 자리 */
  lat,
  lng,
});
export type RestaurantRequestBody = z.infer<typeof restaurantRequestBody>;

/** ADMIN-19 가게 제보 목록 */
export const restaurantRequestListQuery = z.object({
  ...pageQuery,
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING'),
});
export type RestaurantRequestListQuery = z.infer<typeof restaurantRequestListQuery>;
export const restaurantRequestParams = z.object({ requestId: z.coerce.number().int().positive() });

/** ADMIN-20 가게 제보 처리 — 등록할 때 이름·종류·주소·좌표를 고쳐서 넣을 수 있다 */
export const restaurantRequestReviewBody = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('APPROVE'),
    name: text(100).optional(),
    categoryId: z.number().int().positive().optional(),
    roadAddress: text(255).optional(),
    lat: lat.optional(),
    lng: lng.optional(),
  }),
  z.object({ action: z.literal('REJECT'), rejectReason: text(255) }),
]);
export type RestaurantRequestReviewBody = z.infer<typeof restaurantRequestReviewBody>;
