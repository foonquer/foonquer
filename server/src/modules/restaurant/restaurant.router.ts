import { Router } from 'express';
import type { z } from 'zod';
import { getAuthUser, requireAuth } from '../../common/auth/require-auth';
import { validate } from '../../common/middlewares/validate';
import { created, ok } from '../../common/response';
import { type RestaurantSearchQuery, restaurantSearchQuery } from '../search/search.schema';
import { searchRestaurants } from '../search/search.service';
import {
  type RestaurantLocationQuery,
  restaurantLocationQuery,
  restaurantParams,
} from './restaurant.schema';
import { type RestaurantRequestBody, restaurantRequestBody } from './restaurant-request.schema';
import { submitRestaurantRequest } from './restaurant-request.service';
import { getRestaurantDetail, getRestaurantPreview } from './restaurant.service';

/** /api/v1/restaurants */
export const restaurantRouter = Router();

// SEARCH-02 맛집 검색 (/:restaurantId보다 먼저 둔다)
restaurantRouter.get(
  '/search',
  requireAuth(),
  validate({ query: restaurantSearchQuery }),
  async (req, res) => {
    const { userId } = getAuthUser(req);
    const { data, message } = await searchRestaurants(
      userId,
      req.query as unknown as RestaurantSearchQuery,
    );
    ok(res, data, message);
  },
);

// REST-03 가게 정보 제보 (먹장깨기에 없는 가게, 운영자가 확인 후 등록)
restaurantRouter.post(
  '/requests',
  requireAuth(),
  validate({ body: restaurantRequestBody }),
  async (req, res) => {
    const { userId } = getAuthUser(req);
    const data = await submitRestaurantRequest(userId, req.body as RestaurantRequestBody);
    created(res, data, '가게 정보를 알려 줘서 고마워요. 확인하고 등록되면 알려 드릴게요.');
  },
);

// MAP-02 가게 미리보기
restaurantRouter.get(
  '/:restaurantId/preview',
  requireAuth(),
  validate({ params: restaurantParams, query: restaurantLocationQuery }),
  async (req, res) => {
    const { userId } = getAuthUser(req);
    const { restaurantId } = req.params as unknown as z.infer<typeof restaurantParams>;
    const from = req.query as unknown as RestaurantLocationQuery;
    const data = await getRestaurantPreview(userId, BigInt(restaurantId), from);
    ok(res, data, '가게 미리보기를 조회했어요.');
  },
);

// REST-01 음식점 상세 조회
restaurantRouter.get(
  '/:restaurantId',
  requireAuth(),
  validate({ params: restaurantParams, query: restaurantLocationQuery }),
  async (req, res) => {
    const { userId } = getAuthUser(req);
    const { restaurantId } = req.params as unknown as z.infer<typeof restaurantParams>;
    const from = req.query as unknown as RestaurantLocationQuery;
    const data = await getRestaurantDetail(userId, BigInt(restaurantId), from);
    ok(res, data, '음식점 상세를 조회했어요.');
  },
);
