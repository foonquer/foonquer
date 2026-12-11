import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Review } from '../api/reviews';
import type { Verification } from '../api/visits';
import { setMyCoordsForTest } from '../lib/useMyCoords';
import { fail, mockApi, ok } from './http';
import { renderRoute } from './render';

const UPLOAD = {
  'POST /uploads/signed-url': ok({
    uploadUrl: 'https://storage.test/upload',
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    imageKey: 'receipt/1/a.jpg',
    expiresIn: 300,
  }),
  'PUT /upload': ok(null),
};

const photo = (name = 'photo.jpg') => new File(['jpeg'], name, { type: 'image/jpeg' });

function verification(patch: Partial<Verification> = {}): Verification {
  return {
    verificationId: 31,
    method: 'RECEIPT',
    status: 'VERIFIED',
    failReason: null,
    failMessage: null,
    restaurant: { restaurantId: 7, name: '새맛집', categoryName: '한식' },
    receipt: {
      storeName: '새맛집',
      paidAt: '2026-09-25T12:34:00+09:00',
      totalAmount: 12000,
      storeNameMatched: true,
      businessNoMatched: true,
      items: [],
    },
    onSite: null,
    receiptImageUrl: null,
    sitePhotoUrl: null,
    isLocal: true,
    verifiedAt: '2026-09-25T12:40:00+09:00',
    expiresAt: null,
    isExpired: false,
    candidates: null,
    canRate: true,
    reviewId: null,
    ...patch,
  };
}

function review(patch: Partial<Review> = {}): Review {
  return {
    reviewId: 50,
    restaurant: {
      restaurantId: 7,
      name: '새맛집',
      categoryName: '한식',
      sigunguName: '강서구',
      dongName: '가양동',
    },
    author: {
      userId: 2,
      nickname: '동네탐험가',
      profileImageUrl: null,
      trustTemp: null,
      trustLevel: null,
      title: '강서구 미식가',
      isLocal: true,
    },
    verificationMethod: 'RECEIPT',
    visitedAt: '2026-09-21T12:00:00+09:00',
    overallScore: 4.5,
    detailScores: null,
    aspects: [],
    content: null,
    imageUrls: [],
    imageCount: 0,
    helpfulCount: 12,
    myReaction: null,
    isMine: false,
    isRevisit: false,
    regDate: '2026-09-21T12:00:00+09:00',
    updatedAt: null,
    ...patch,
  };
}

beforeEach(() => {
  setMyCoordsForTest(null);
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

describe('방문 인증', () => {
  it('가게에서 들어오면 현장인증·영수증 인증 중에서 고른다', async () => {
    mockApi({});
    renderRoute('/visits/new?restaurantId=7');
    expect(await screen.findByText('어떻게 방문을 인증할까요?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /현장인증/ })).toHaveAttribute(
      'href',
      '/visits/new/on-site?restaurantId=7',
    );
    expect(screen.getByRole('link', { name: /영수증 인증/ })).toHaveAttribute(
      'href',
      '/visits/new/receipt?restaurantId=7',
    );
  });

  it('홈에서 바로 오면(가게 없음) 현장인증은 근처 가게 고르기로, 영수증 인증은 영수증 촬영으로', async () => {
    mockApi({});
    renderRoute('/visits/new');
    expect(await screen.findByText('어떻게 방문을 인증할까요?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /현장인증/ })).toHaveAttribute(
      'href',
      '/visits/new/on-site',
    );
    expect(screen.getByRole('link', { name: /영수증 인증/ })).toHaveAttribute(
      'href',
      '/visits/new/receipt',
    );
  });

  describe('홈에서 바로 현장인증', () => {
    const ME = { latitude: 37.5627, longitude: 126.8572, accuracy: 12 };
    /** 내 위치에서 북쪽 dLatM, 동쪽 dLngM 떨어진 가게 */
    const shop = (restaurantId: number, name: string, dLatM: number, dLngM: number) => ({
      restaurantId,
      name,
      categoryId: 1,
      categoryName: '한식',
      lat: ME.latitude + dLatM / 111_320,
      lng: ME.longitude + dLngM / (111_320 * Math.cos((ME.latitude * Math.PI) / 180)),
      conquestState: 'NOT_CONQUERED',
      conqueredInPastSeason: false,
      isSaved: false,
    });

    beforeEach(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition: (done: (p: object) => void) => done({ coords: ME }) },
      });
    });
    // 단언이 실패해도 Date.now 등 스파이가 다음 테스트로 새지 않게
    afterEach(() => vi.restoreAllMocks());

    it('내 위치 100m 안 가게를 가까운 순으로 고르면, 그 위치로 바로 매장 위치를 확인한다', async () => {
      const server = mockApi({
        'GET /map/restaurants': ok({
          // 네모 모서리의 114m 가게는 빠진다
          items: [shop(7, '옆집국밥', 33, 0), shop(8, '2층카페', 0, 71), shop(9, '먼집', 89, 71)],
          totalCount: 3,
          truncated: false,
        }),
        'GET /restaurants/:id': ok({
          restaurantId: 8,
          name: '2층카페',
          categoryName: '카페',
          dongName: '가양동',
          lat: 37.5627,
          lng: 126.858,
        }),
        'POST /visit-verifications/location-checks': ok({
          verificationId: 41,
          restaurantId: 8,
          distanceM: 71,
          allowedM: 100,
          expiresAt: '2026-09-25T12:50:00+09:00',
        }),
      });
      const { router } = renderRoute('/visits/new');
      fireEvent.click(await screen.findByRole('link', { name: /현장인증/ }));
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));

      const list = await screen.findByRole('radiogroup', { name: '지금 있는 가게' });
      const options = within(list).getAllByRole('radio');
      expect(options.map((o) => o.textContent)).toEqual([
        '옆집국밥한식 · 33m',
        '2층카페한식 · 71m',
      ]);
      expect(options[0]).toHaveAttribute('aria-checked', 'true');
      const [find] = server.calls('GET /map/restaurants');
      expect(find.query.has('mineOnly')).toBe(false);
      expect((Number(find.query.get('swLat')) + Number(find.query.get('neLat'))) / 2).toBeCloseTo(
        ME.latitude,
        6,
      );

      fireEvent.click(options[1]);
      fireEvent.click(screen.getByRole('button', { name: '2층카페에서 인증하기' }));

      expect(await screen.findByText('매장 위치 확인 완료')).toBeInTheDocument();
      expect(router.state.location.search).toBe('?restaurantId=8');
      expect(screen.queryByRole('button', { name: '위치 권한 허용하기' })).not.toBeInTheDocument();
      expect(server.calls('POST /visit-verifications/location-checks')).toHaveLength(1);
      expect(server.calls('POST /visit-verifications/location-checks')[0].body).toEqual({
        restaurantId: 8,
        lat: ME.latitude,
        lng: ME.longitude,
        accuracyM: 12,
      });
    });

    it('목록을 1분 넘게 보다 고르면 그때 잰 위치는 쓰지 않고 현장인증에서 다시 잰다', async () => {
      const server = mockApi({
        'GET /map/restaurants': ok({
          items: [shop(7, '옆집국밥', 33, 0)],
          totalCount: 1,
          truncated: false,
        }),
        'GET /restaurants/:id': ok({
          restaurantId: 7,
          name: '옆집국밥',
          lat: 37.563,
          lng: 126.857,
        }),
      });
      renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      await screen.findByRole('radiogroup', { name: '지금 있는 가게' });

      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
      fireEvent.click(screen.getByRole('button', { name: '옆집국밥에서 인증하기' }));

      expect(
        await screen.findByText(
          '옆집국밥 근처에 있는지 확인할 수 있도록 위치 접근을 허용해주세요.',
        ),
      ).toBeInTheDocument();
      expect(server.calls('POST /visit-verifications/location-checks')).toHaveLength(0);
    });

    it('기기가 위치를 잰 지 1분이 넘었으면(콜백이 늦게 와도) 현장인증에서 다시 잰다', async () => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (done: (p: object) => void) =>
            done({ coords: ME, timestamp: Date.now() - 61_000 }),
        },
      });
      const server = mockApi({
        'GET /map/restaurants': ok({
          items: [shop(7, '옆집국밥', 33, 0)],
          totalCount: 1,
          truncated: false,
        }),
        'GET /restaurants/:id': ok({
          restaurantId: 7,
          name: '옆집국밥',
          lat: 37.563,
          lng: 126.857,
        }),
      });
      renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      fireEvent.click(await screen.findByRole('button', { name: '옆집국밥에서 인증하기' }));

      expect(
        await screen.findByText(
          '옆집국밥 근처에 있는지 확인할 수 있도록 위치 접근을 허용해주세요.',
        ),
      ).toBeInTheDocument();
      expect(server.calls('POST /visit-verifications/location-checks')).toHaveLength(0);
    });

    it('찾는 중에 화면을 떠나면 늦게 온 결과와 오류 안내를 버린다', async () => {
      let located: ((p: object) => void) | undefined;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition: (done: (p: object) => void) => (located = done) },
      });
      const server = mockApi({
        'GET /map/restaurants': fail(500, 'INTERNAL_ERROR', '서버 오류예요'),
      });
      const { router } = renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      await act(() => router.navigate('/visits/new'));
      expect(await screen.findByText('어떻게 방문을 인증할까요?')).toBeInTheDocument();

      act(() => located?.({ coords: ME }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(server.calls('GET /map/restaurants')).toHaveLength(0);
      expect(screen.queryByText('서버 오류예요')).not.toBeInTheDocument();
    });

    it('위치 권한을 막았으면 켜는 방법을 알려 주고 다시 시도할 수 있다', async () => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (_done: unknown, fail: (e: object) => void) =>
            fail({ code: 1, PERMISSION_DENIED: 1 }),
        },
      });
      const server = mockApi({});
      renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));

      expect(await screen.findByText('위치 권한이 꺼져 있어요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeEnabled();
      expect(server.calls('GET /map/restaurants')).toHaveLength(0);
    });

    it('가게를 못 불러오면 알려 주고 처음으로 돌아간다', async () => {
      mockApi({ 'GET /map/restaurants': fail(500, 'INTERNAL_ERROR', '서버 오류예요') });
      renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));

      expect(await screen.findByText('서버 오류예요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '위치 권한 허용하기' })).toBeEnabled();
    });

    it('시연용 가게는 100m 밖이어도 1km 안이면 근처 가게에 보여 준다', async () => {
      mockApi({
        'GET /map/restaurants': ok({
          items: [
            { ...shop(9, '캡스톤 시연용 가짜 가게', 600, 0), isDemo: true },
            shop(8, '먼국밥', 600, 0),
          ],
          totalCount: 2,
          truncated: false,
        }),
      });
      renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      const list = await screen.findByRole('radiogroup', { name: '지금 있는 가게' });
      expect(list).toHaveTextContent('캡스톤 시연용 가짜 가게');
      expect(list).not.toHaveTextContent('먼국밥');
    });

    it('100m 안에 가게가 없으면 알려 주고 다시 찾거나 검색할 수 있다', async () => {
      mockApi({ 'GET /map/restaurants': ok({ items: [], totalCount: 0, truncated: false }) });
      renderRoute('/visits/new/on-site');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));

      expect(await screen.findByText('100m 안에서 가게를 찾지 못했어요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '다시 찾기' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /검색해서 직접 찾기/ })).toHaveAttribute(
        'href',
        '/search',
      );
    });
  });

  it('영수증을 찍어 올리면 읽는 중 → 인증 성공 → 별점 화면', async () => {
    let reads = 0;
    const server = mockApi({
      ...UPLOAD,
      'POST /visit-verifications/receipt': ok({ verificationId: 31, status: 'READING' }),
      'GET /visit-verifications/:id': () => {
        reads += 1;
        return ok(verification(reads === 1 ? { status: 'READING', restaurant: null } : {}));
      },
    });
    const { router } = renderRoute('/visits/new/receipt?restaurantId=7');

    fireEvent.change(await screen.findByLabelText('촬영'), { target: { files: [photo()] } });
    expect(await screen.findByText('글자가 잘 보이나요?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '이 사진으로 인증하기' }));

    expect(await screen.findByText('영수증을 읽고 있어요')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/visits/31');
    expect(server.calls('POST /uploads/signed-url')[0].body).toEqual({
      purpose: 'RECEIPT',
      contentType: 'image/jpeg',
      fileSize: 4,
    });
    expect(server.calls('POST /visit-verifications/receipt')[0].body).toEqual({
      restaurantId: 7,
      receiptImageKey: 'receipt/1/a.jpg',
    });

    // 1.5초 뒤 다시 물어보면 인증 완료 → 먹깨비 따라가기 (움직임 줄이기면 바로 도착)
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(await screen.findByText('새맛집 도착!', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/visits/31/follow');
    expect(screen.getByText('영수증 인증 완료')).toBeInTheDocument();
    expect(screen.getByText('12,000원')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '별점 남기고 정복하기' }));
    expect(router.state.location.pathname).toBe('/visits/31/rating');
  });

  it('먹깨비 따라가기: 마지막으로 정복한 가게에서 출발해 걷고, 도착하면 아래에 버튼이 나온다', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    mockApi({
      'GET /visit-verifications/:id': ok(verification({ verificationId: 40, method: 'ON_SITE' })),
      'GET /characters/me': ok({
        level: 3,
        stage: 'BABY',
        equipped: { hat: null, face: null, prop: null, skin: null, club: null },
        currentRestaurant: { restaurantId: 3, name: '등촌칼국수', lat: 37.56, lng: 126.85 },
      }),
    });
    const { router } = renderRoute('/visits/40/follow');

    expect(await screen.findByText('새맛집까지 이동 중')).toBeInTheDocument();
    expect(await screen.findByText('등촌칼국수에서 출발했어요')).toBeInTheDocument();
    expect(screen.getByText('현장 인증 완료')).toBeInTheDocument();
    // 걷는 동안에는 버튼이 없다
    expect(screen.queryByRole('button', { name: '별점 남기고 정복하기' })).toBeNull();

    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByText('새맛집 도착!')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '인증한 가게' })).toHaveTextContent('방문 날짜');
    fireEvent.click(screen.getByRole('button', { name: '별점 남기고 정복하기' }));
    expect(router.state.location.pathname).toBe('/visits/40/rating');
  });

  it('홈에서 찍은 영수증은 "이 가게가 맞나요?"에서 고른다 (VISIT-05)', async () => {
    let confirmed = false;
    const server = mockApi({
      'GET /visit-verifications/:id': () =>
        ok(
          confirmed
            ? verification()
            : verification({
                status: 'RESTAURANT_CHECK',
                restaurant: null,
                canRate: false,
                candidates: [
                  {
                    restaurantId: 7,
                    name: '새맛집',
                    categoryName: '한식',
                    roadAddress: '가양로 45',
                    distanceM: 120,
                    matchedBy: 'BUSINESS_NO',
                  },
                  {
                    restaurantId: 8,
                    name: '새맛집 마곡점',
                    categoryName: '한식',
                    roadAddress: null,
                    distanceM: 1800,
                    matchedBy: 'NAME',
                  },
                ],
              }),
        ),
      'POST /visit-verifications/:id/restaurant': () => {
        confirmed = true;
        return ok({ verificationId: 31, status: 'VERIFIED' });
      },
    });
    setMyCoordsForTest({ lat: 37.56, lng: 126.85 });
    renderRoute('/visits/31');

    // 결과는 위치 없이 먼저 묻고, 가게를 고를 때 위치로 다시 물어 가까운 순으로 받는다
    await waitFor(() =>
      expect(server.calls('GET /visit-verifications/:id').at(-1)?.query.get('lat')).toBe('37.56'),
    );
    expect(server.calls('GET /visit-verifications/:id')[0].query.get('lat')).toBeNull();
    expect(await screen.findByText('이 가게가 맞나요?')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /새맛집.*사업자번호 일치/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /새맛집 마곡점/ }));
    fireEvent.click(screen.getByRole('button', { name: '새맛집 마곡점이 맞아요' }));

    // 고르면 인증 완료 → 먹깨비 따라가기
    expect(await screen.findByText('새맛집까지 이동 중')).toBeInTheDocument();
    expect(server.calls('POST /visit-verifications/:id/restaurant')[0].body).toEqual({
      restaurantId: 8,
    });
  });

  it('영수증을 1분 넘게 읽으면 그만 묻고 다시 시도를 보여 준다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = mockApi({
      'GET /visit-verifications/:id': ok(verification({ status: 'READING', restaurant: null })),
    });
    renderRoute('/visits/31');
    expect(await screen.findByText('영수증을 읽고 있어요')).toBeInTheDocument();
    for (let i = 0; i < 40; i++) await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(await screen.findByText('영수증을 읽는 데 시간이 오래 걸려요')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(server.calls('GET /visit-verifications/:id')).toHaveLength(41);
    vi.useRealTimers();
  });

  it('이미 인증한 영수증이면 이유와 다음 행동을 알려 준다', async () => {
    mockApi({
      'GET /visit-verifications/:id': ok(
        verification({ status: 'FAILED', failReason: 'DUPLICATE', canRate: false }),
      ),
    });
    const { router } = renderRoute('/visits/31');
    expect(await screen.findByText('이미 인증한 영수증이에요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다른 영수증 촬영하기' }));
    expect(router.state.location.pathname + router.state.location.search).toBe(
      '/visits/new/receipt?restaurantId=7',
    );
  });

  it('홈에서 찍은 영수증이 실패하면 다시 찍기는 바로 영수증 촬영으로', async () => {
    mockApi({
      'GET /visit-verifications/:id': ok(
        verification({
          status: 'FAILED',
          failReason: 'DUPLICATE',
          canRate: false,
          restaurant: null,
        }),
      ),
    });
    const { router } = renderRoute('/visits/31');
    fireEvent.click(await screen.findByRole('button', { name: '다른 영수증 촬영하기' }));
    expect(router.state.location.pathname + router.state.location.search).toBe(
      '/visits/new/receipt',
    );
  });

  describe('화면 안 카메라', () => {
    /** 브라우저 카메라 흉내: 권한 상태와 getUserMedia 결과 */
    function fakeCamera(permission: PermissionState, getUserMedia: () => Promise<MediaStream>) {
      const media = { getUserMedia: vi.fn(getUserMedia) };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: { query: () => Promise.resolve({ state: permission }) },
      });
      return media;
    }
    const blocked = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'mediaDevices');
      Reflect.deleteProperty(navigator, 'permissions');
    });

    it('처음이면 권한 안내 → 막히면 꺼짐 안내, 다시 시도해도 막혀 있으면 알려 준다', async () => {
      const media = fakeCamera('prompt', blocked);
      renderRoute('/visits/new/receipt?restaurantId=7');

      expect(await screen.findByText('카메라를 켜도 될까요?')).toBeInTheDocument();
      expect(screen.getByText('가게명·날짜·금액만 확인해요')).toBeInTheDocument();
      expect(media.getUserMedia).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '카메라 허용하기' }));

      expect(await screen.findByText('카메라 권한이 꺼져 있어요')).toBeInTheDocument();
      expect(screen.getByText('2. 카메라를 ‘허용’으로 바꾸기')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
      expect(await screen.findByText('아직 카메라가 꺼져 있어요')).toBeInTheDocument();
      expect(media.getUserMedia).toHaveBeenCalledTimes(2);

      // 앨범에서 고르면 그대로 촬영 확인으로
      fireEvent.change(screen.getByLabelText('앨범에서 사진 고르기'), {
        target: { files: [photo()] },
      });
      expect(await screen.findByText('글자가 잘 보이나요?')).toBeInTheDocument();
    });

    it('이미 허용했으면 바로 카메라를 켜고, 화면을 떠나면 끈다', async () => {
      const stop = vi.fn();
      const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
      const media = fakeCamera('granted', () => Promise.resolve(stream));
      const { unmount } = renderRoute('/visits/new/receipt?restaurantId=7');

      expect(await screen.findByRole('button', { name: '촬영' })).toBeEnabled();
      expect(screen.getByLabelText('카메라 화면')).toBeInTheDocument();
      expect(media.getUserMedia).toHaveBeenCalledWith(
        expect.objectContaining({ video: expect.objectContaining({ facingMode: 'environment' }) }),
      );
      unmount();
      expect(stop).toHaveBeenCalled();
    });

    it('권한을 확인하는 중에 앨범에서 고르면 카메라를 켜지 않고, 다시 촬영하면 권한 확인부터 다시 한다', async () => {
      let answer: (state: PermissionState) => void = () => undefined;
      const stream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
      const media = { getUserMedia: vi.fn(() => Promise.resolve(stream)) };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media });
      const query = vi.fn(
        () =>
          new Promise<{ state: PermissionState }>((resolve) => {
            answer = (state) => resolve({ state });
          }),
      );
      Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
      renderRoute('/visits/new/receipt?restaurantId=7');

      fireEvent.change(await screen.findByLabelText('앨범'), { target: { files: [photo()] } });
      expect(await screen.findByText('글자가 잘 보이나요?')).toBeInTheDocument();
      await act(async () => answer('granted'));
      expect(media.getUserMedia).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: '다시 촬영' }));
      await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
      await act(async () => answer('granted'));
      expect(await screen.findByRole('button', { name: '촬영' })).toBeEnabled();
      expect(media.getUserMedia).toHaveBeenCalledTimes(1);
    });

    it('켜는 중에 앨범에서 고르면 늦게 켜진 카메라는 바로 끄고, 다시 촬영하면 새로 켠다', async () => {
      const stop = vi.fn();
      const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
      let turnOn: (s: MediaStream) => void = () => undefined;
      const media = fakeCamera(
        'granted',
        () =>
          new Promise<MediaStream>((resolve) => {
            turnOn = resolve;
          }),
      );
      renderRoute('/visits/new/receipt?restaurantId=7');

      expect(await screen.findByRole('button', { name: '카메라를 켜는 중…' })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('앨범'), { target: { files: [photo()] } });
      expect(await screen.findByText('글자가 잘 보이나요?')).toBeInTheDocument();

      await act(async () => turnOn(stream));
      expect(stop).toHaveBeenCalled();
      expect(screen.getByText('글자가 잘 보이나요?')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '다시 촬영' }));
      await waitFor(() => expect(media.getUserMedia).toHaveBeenCalledTimes(2));
    });
  });

  it('현장인증: 위치 확인 → 음식 사진 → 정복하기 → 먹깨비 따라가기', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (done: (p: object) => void) =>
          done({ coords: { latitude: 37.5627, longitude: 126.8572, accuracy: 12 } }),
      },
    });
    const server = mockApi({
      ...UPLOAD,
      'GET /restaurants/:id': ok({
        restaurantId: 7,
        name: '새맛집',
        categoryName: '한식',
        dongName: '가양동',
        lat: 37.5628,
        lng: 126.8571,
      }),
      'POST /visit-verifications/location-checks': ok({
        verificationId: 40,
        restaurantId: 7,
        distanceM: 42,
        allowedM: 100,
        expiresAt: '2026-09-25T12:50:00+09:00',
      }),
      'POST /visit-verifications/:id/on-site': ok({
        verificationId: 40,
        status: 'VERIFIED',
        restaurant: { restaurantId: 7, name: '새맛집' },
        reward: { point: 50, levelUp: null },
        dish: '김치찌개',
        menuMatched: true,
      }),
      'GET /visit-verifications/:id': ok(verification({ verificationId: 40, method: 'ON_SITE' })),
    });
    const { router } = renderRoute('/visits/new/on-site?restaurantId=7');

    fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
    expect(await screen.findByText('매장 위치 확인 완료')).toBeInTheDocument();
    expect(screen.getByText('매장에서 42m · 인증 범위 100m 이내')).toBeInTheDocument();
    expect(server.calls('POST /visit-verifications/location-checks')[0].body).toEqual({
      restaurantId: 7,
      lat: 37.5627,
      lng: 126.8572,
      accuracyM: 12,
    });
    fireEvent.click(screen.getByRole('button', { name: '위치 확인하고 다음으로' }));

    fireEvent.change(screen.getByLabelText('음식 사진 찍기'), { target: { files: [photo()] } });
    fireEvent.click(await screen.findByRole('button', { name: '이 사진 사용하기' }));
    fireEvent.click(await screen.findByRole('button', { name: '새맛집 정복하기' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/visits/40/follow'));
    // AI가 본 음식 이름과, 검색으로 가게 메뉴에서 찾았는지 알려 준다
    expect(
      await screen.findByText('김치찌개 · 가게 메뉴 확인 · 방문 인증 +50P'),
    ).toBeInTheDocument();
    // 정복 준비가 끝나면 이어서 하기에서 지운다
    expect(localStorage.getItem('mk:pending-onsite')).toBeNull();
    // 앱 카메라로 찍은 순간 내 위치를 같이 보낸다
    expect(server.calls('POST /visit-verifications/:id/on-site')[0].body).toEqual({
      sitePhotoKey: 'receipt/1/a.jpg',
      captureLat: 37.5627,
      captureLng: 126.8572,
      captureAccuracyM: 12,
    });
    expect(await screen.findByText(/새맛집까지 이동 중|새맛집 도착!/)).toBeInTheDocument();
  });

  it('현장인증: 카메라로 찍으면 찍은 순간 내 위치를 같이 보내고, 멀면(PHOTO_TOO_FAR) 다시 찍게 한다', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (done: (p: object) => void) =>
          done({ coords: { latitude: 37.5627, longitude: 126.8572, accuracy: 12 } }),
      },
    });
    const server = mockApi({
      ...UPLOAD,
      'GET /restaurants/:id': ok({
        restaurantId: 7,
        name: '새맛집',
        categoryName: '한식',
        dongName: '가양동',
        lat: 37.5628,
        lng: 126.8571,
      }),
      'POST /visit-verifications/location-checks': ok({
        verificationId: 40,
        restaurantId: 7,
        distanceM: 42,
        allowedM: 100,
        expiresAt: '2099-09-25T12:50:00+09:00',
      }),
      'POST /visit-verifications/:id/on-site': fail(
        400,
        'PHOTO_TOO_FAR',
        '사진을 찍은 곳이 가게에서 너무 멀어요. 가게에서 찍어 주세요.',
      ),
    });
    renderRoute('/visits/new/on-site?restaurantId=7');
    fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
    fireEvent.click(await screen.findByRole('button', { name: '위치 확인하고 다음으로' }));
    fireEvent.change(screen.getByLabelText('음식 사진 찍기'), { target: { files: [photo()] } });
    fireEvent.click(await screen.findByRole('button', { name: '이 사진 사용하기' }));
    fireEvent.click(await screen.findByRole('button', { name: '새맛집 정복하기' }));

    expect(
      await screen.findByText('사진을 찍은 곳이 가게에서 너무 멀어요. 가게에서 찍어 주세요.'),
    ).toBeInTheDocument();
    expect(server.calls('POST /visit-verifications/:id/on-site')[0].body).toEqual({
      sitePhotoKey: 'receipt/1/a.jpg',
      captureLat: 37.5627,
      captureLng: 126.8572,
      captureAccuracyM: 12,
    });
    expect(screen.getByLabelText('음식 사진 찍기')).toBeInTheDocument();
  });

  it('현장인증: 음식이 안 보이는 사진(PHOTO_UNCLEAR)이면 알리고 다른 사진을 고르게 한다', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (done: (p: object) => void) =>
          done({ coords: { latitude: 37.5627, longitude: 126.8572, accuracy: 12 } }),
      },
    });
    mockApi({
      ...UPLOAD,
      'GET /restaurants/:id': ok({
        restaurantId: 7,
        name: '새맛집',
        categoryName: '한식',
        dongName: '가양동',
        lat: 37.5628,
        lng: 126.8571,
      }),
      'POST /visit-verifications/location-checks': ok({
        verificationId: 40,
        restaurantId: 7,
        distanceM: 42,
        allowedM: 100,
        expiresAt: '2099-09-25T12:50:00+09:00',
      }),
      'POST /visit-verifications/:id/on-site': fail(
        422,
        'PHOTO_UNCLEAR',
        '음식이 보이지 않는 사진이에요. 음식이나 식사 장면이 보이게 찍어 주세요.',
      ),
    });
    renderRoute('/visits/new/on-site?restaurantId=7');
    fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
    fireEvent.click(await screen.findByRole('button', { name: '위치 확인하고 다음으로' }));
    fireEvent.change(screen.getByLabelText('음식 사진 찍기'), { target: { files: [photo()] } });
    fireEvent.click(await screen.findByRole('button', { name: '이 사진 사용하기' }));
    fireEvent.click(await screen.findByRole('button', { name: '새맛집 정복하기' }));

    expect(
      await screen.findByText(
        '음식이 보이지 않는 사진이에요. 음식이나 식사 장면이 보이게 찍어 주세요.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('음식 사진 찍기')).toBeInTheDocument();
  });

  describe('위치만 확인해 두고 나중에 사진 올리기', () => {
    /** 지금부터 minutes 뒤 (KST ISO, 서버 expiresAt 모양) */
    const kstAfter = (minutes: number) =>
      new Date(Date.now() + (9 * 60 + minutes) * 60_000).toISOString().replace(/\.\d+Z$/, '+09:00');
    const onSiteApi = (expiresAt: string) => ({
      'GET /restaurants/:id': ok({
        restaurantId: 7,
        name: '새맛집',
        categoryName: '한식',
        dongName: '가양동',
        lat: 37.5628,
        lng: 126.8571,
      }),
      'POST /visit-verifications/location-checks': ok({
        verificationId: 40,
        restaurantId: 7,
        distanceM: 42,
        allowedM: 100,
        expiresAt,
      }),
    });

    beforeEach(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (done: (p: object) => void) =>
            done({ coords: { latitude: 37.5627, longitude: 126.8572, accuracy: 12 } }),
        },
      });
    });

    it('나갔다 다시 오면 인증 방식 화면에서 이어 하고, 위치 확인 없이 음식 사진부터', async () => {
      const expiresAt = kstAfter(120);
      const server = mockApi(onSiteApi(expiresAt));
      const { router } = renderRoute('/visits/new/on-site?restaurantId=7');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      expect(await screen.findByText('매장 위치 확인 완료')).toBeInTheDocument();

      // 식사하러 나갔다가 홈 → 정복하기로 다시 온다
      await act(() => router.navigate('/visits/new'));
      const resume = await screen.findByRole('link', { name: /새맛집 이어서 인증하기/ });
      expect(resume).toHaveTextContent(`${expiresAt.slice(11, 16)}까지 음식 사진만 올리면 돼요`);
      fireEvent.click(resume);

      expect(
        await screen.findByText(/위치 확인 완료 · .*까지 인증할 수 있어요/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('음식 사진 찍기')).toBeInTheDocument();
      // 갤러리에서 고르기는 없다
      expect(screen.queryByLabelText('음식 사진 고르기')).not.toBeInTheDocument();
      expect(server.calls('POST /visit-verifications/location-checks')).toHaveLength(1);
    });

    it('다른 기기에서 이미 인증을 마친 위치 확인이면 사진 전에 처음부터 한다', async () => {
      mockApi({
        ...onSiteApi(kstAfter(120)),
        'GET /visit-verifications/:id': ok(
          verification({ verificationId: 40, status: 'VERIFIED' }),
        ),
      });
      const { router } = renderRoute('/visits/new/on-site?restaurantId=7');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      await screen.findByText('매장 위치 확인 완료');

      await act(() => router.navigate('/visits/new/on-site?restaurantId=8'));
      await act(() => router.navigate('/visits/new/on-site?restaurantId=7'));
      expect(await screen.findByRole('button', { name: '위치 권한 허용하기' })).toBeInTheDocument();
      expect(localStorage.getItem('mk:pending-onsite')).toBeNull();
    });

    it('지울 때 그사이 다른 탭이 저장한 새 위치 확인은 남겨 둔다', async () => {
      const saved = (verificationId: number) =>
        JSON.stringify({
          owner: '',
          restaurantId: 7,
          restaurantName: '새맛집',
          check: {
            verificationId,
            distanceM: 42,
            allowedM: 100,
            expiresAt: kstAfter(120),
            me: { lat: 37.5627, lng: 126.8572 },
          },
        });
      localStorage.setItem('mk:pending-onsite', saved(40));
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      mockApi({
        ...onSiteApi(kstAfter(120)),
        'GET /visit-verifications/:id': async () => {
          await held;
          return ok(verification({ verificationId: 40, status: 'VERIFIED' }));
        },
      });
      renderRoute('/visits/new/on-site?restaurantId=7');
      expect(
        await screen.findByText(/위치 확인 완료 · .*까지 인증할 수 있어요/),
      ).toBeInTheDocument();

      localStorage.setItem('mk:pending-onsite', saved(41)); // 다른 탭이 새로 확인
      release();
      expect(await screen.findByRole('button', { name: '위치 권한 허용하기' })).toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem('mk:pending-onsite')!).check.verificationId).toBe(41);
    });

    it('위치 확인 뒤 10분 동안은 타이머만 보이고 사진을 못 고르며, 다시 열면 서버 기준 남은 시간', async () => {
      const server = mockApi({
        ...onSiteApi(kstAfter(120)),
        'POST /visit-verifications/location-checks': ok({
          verificationId: 40,
          restaurantId: 7,
          distanceM: 42,
          allowedM: 100,
          expiresAt: kstAfter(120),
          photoAvailableAt: kstAfter(10),
          stayRemainingSec: 600,
        }),
        // 앱을 껐다 켜 다시 열면: 서버의 위치 확인 시각 기준 3분 남음
        'GET /visit-verifications/:id': ok(
          verification({
            verificationId: 40,
            status: 'LOCATION_CHECKED',
            isExpired: false,
            onSite: {
              distanceM: 42,
              allowedM: 100,
              checkedAt: null,
              photoAvailableAt: kstAfter(3),
              stayRemainingSec: 180,
            },
          }),
        ),
      });
      const { router } = renderRoute('/visits/new/on-site?restaurantId=7');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      expect(
        await screen.findByText(/10분 뒤부터 음식 사진으로 인증할 수 있어요/),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '위치 확인하고 다음으로' }));

      const timer = screen.getByRole('timer', { name: '사진 인증까지 남은 시간' });
      expect(timer).toHaveTextContent('10:00');
      expect(timer).toHaveTextContent('식사 후 10분 뒤에 인증할 수 있어요');
      // 카메라로 바로 찍기를 막고, 열리면 카메라(capture)로 연다
      expect(screen.getByLabelText('음식 사진 찍기')).toBeDisabled();
      expect(screen.getByLabelText('음식 사진 찍기')).toHaveAttribute('capture', 'environment');

      // 나갔다 오면 처음(10:00)부터가 아니라 서버가 준 남은 시간
      await act(() => router.navigate('/visits/new'));
      expect(await screen.findByRole('link', { name: /새맛집 이어서 인증하기/ })).toHaveTextContent(
        /분 뒤부터 음식 사진으로 인증할 수 있어요/,
      );
      await act(() => router.navigate('/visits/new/on-site?restaurantId=7'));
      await waitFor(() =>
        expect(screen.getByRole('timer', { name: '사진 인증까지 남은 시간' })).toHaveTextContent(
          '03:00',
        ),
      );
      expect(server.calls('GET /visit-verifications/:id')).toHaveLength(1);

      // 시간이 지나면 찍을 수 있다
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 181_000);
      await waitFor(() => expect(screen.getByLabelText('음식 사진 찍기')).not.toBeDisabled(), {
        timeout: 2500,
      });
      expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    });

    it('2시간이 지난 위치 확인은 잊고 처음부터 한다', async () => {
      mockApi(onSiteApi(kstAfter(-1)));
      const { router } = renderRoute('/visits/new/on-site?restaurantId=7');
      fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
      await screen.findByText('매장 위치 확인 완료');

      await act(() => router.navigate('/visits/new'));
      expect(await screen.findByText('어떻게 방문을 인증할까요?')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /이어서 인증하기/ })).not.toBeInTheDocument();
      await act(() => router.navigate('/visits/new/on-site?restaurantId=7'));
      expect(await screen.findByRole('button', { name: '위치 권한 허용하기' })).toBeInTheDocument();
    });
  });

  it('매장에서 멀면 거리를 알려 주고 다시 확인할 수 있다', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (done: (p: object) => void) =>
          done({ coords: { latitude: 37.56, longitude: 126.85, accuracy: 20 } }),
      },
    });
    mockApi({
      'GET /restaurants/:id': ok({ restaurantId: 7, name: '새맛집', lat: 37.5, lng: 126.8 }),
      'POST /visit-verifications/location-checks': fail(422, 'VISIT_TOO_FAR', '멀어요', {
        distanceM: 180,
        allowedM: 100,
      }),
    });
    renderRoute('/visits/new/on-site?restaurantId=7');
    fireEvent.click(await screen.findByRole('button', { name: '위치 권한 허용하기' }));
    expect(await screen.findByText('아직 매장 근처가 아니에요')).toBeInTheDocument();
    expect(screen.getByText(/현재 180m · 매장 100m 이내에서/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '매장 위치 다시 확인' })).toBeInTheDocument();
  });
});

describe('별점 → 정복 → 세부평가 → 적립', () => {
  it('맞춤 퀘스트를 깼으면 퀘스트 완료 화면부터 보여 준다', async () => {
    mockApi({
      'GET /visit-verifications/:id': ok(verification()),
      'POST /visits/:id/rating': ok({
        reviewId: 50,
        visitId: 31,
        overallScore: 4,
        restaurant: { restaurantId: 7, name: '새맛집' },
        conquest: {
          isNewConquest: true,
          isFirstEver: true,
          sigunguId: 3,
          sigunguName: '강서구',
          conquestCount: 1,
          rank: 1,
          previousRank: null,
          topPercent: 100,
          tier: 'MUKJJANG',
          tierTitle: '강서구의 먹짱',
          nextTier: null,
        },
        rewards: { point: 100, levelUp: null },
        celebrations: { tierUp: null, backgroundUnlocked: null, achievements: [] },
        nextReward: null,
        quest: {
          completed: [
            {
              questId: 21,
              typeName: '첫 평가자',
              levelName: '쉬움',
              title: '새맛집 첫 평가자 되기',
              rewardPoint: 50,
              isBonus: false,
            },
          ],
          week: { baseCount: 2, doneCount: 1, boxId: null, streak: 0 },
          bonusQuest: null,
          achievements: [],
        },
      }),
    });
    const { router } = renderRoute('/visits/31/rating');
    fireEvent.click(await screen.findByRole('button', { name: '4점' }));
    fireEvent.click(screen.getByRole('button', { name: '이 별점으로 정복하기' }));
    expect(await screen.findByText('첫 평가자 성공!')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/visits/31/quest');
  });

  it('모임원과 함께 정복했으면 함께 정복 완료 화면부터 보여 준다', async () => {
    mockApi({
      'GET /visit-verifications/:id': ok(verification()),
      'POST /visits/:id/rating': ok({
        reviewId: 50,
        visitId: 31,
        overallScore: 4,
        restaurant: { restaurantId: 7, name: '새맛집' },
        conquest: {
          isNewConquest: true,
          isFirstEver: true,
          sigunguId: 3,
          sigunguName: '강서구',
          conquestCount: 1,
          rank: 1,
          previousRank: null,
          topPercent: 100,
          tier: 'MUKJJANG',
          tierTitle: '강서구의 먹짱',
          nextTier: null,
        },
        rewards: { point: 100, levelUp: null },
        celebrations: { tierUp: null, backgroundUnlocked: null, achievements: [] },
        nextReward: null,
        quest: null,
        crew: {
          together: [
            {
              crewId: 9,
              crewName: '우리 과 동기',
              partners: ['준호'],
              restaurantName: '새맛집',
              conquestCount: 1,
              badges: [],
              rewardPoint: 0,
            },
          ],
        },
      }),
    });
    const { router } = renderRoute('/visits/31/rating');
    fireEvent.click(await screen.findByRole('button', { name: '4점' }));
    fireEvent.click(screen.getByRole('button', { name: '이 별점으로 정복하기' }));
    expect(await screen.findByText('준호와 새맛집을 정복했어요')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/visits/31/together');
  });

  it('맛 별점을 고르면 정복하고, 세부평가를 남기면 포인트를 받는다', async () => {
    let rated = false;
    const server = mockApi({
      'GET /visit-verifications/:id': () =>
        ok(verification(rated ? { status: 'CONQUERED', canRate: false, reviewId: 50 } : {})),
      'POST /visits/:id/rating': () => {
        rated = true;
        return ok({
          reviewId: 50,
          visitId: 31,
          overallScore: 4.5,
          restaurant: { restaurantId: 7, name: '새맛집' },
          conquest: {
            isNewConquest: true,
            isFirstEver: true,
            sigunguId: 3,
            sigunguName: '강서구',
            conquestCount: 8,
            rank: 7,
            previousRank: 8,
            topPercent: 11,
            tier: 'REGULAR',
            tierTitle: '강서구 단골',
            nextTier: { tierName: '미식가', remaining: 12 },
          },
          rewards: { point: 100, levelUp: { from: 6, to: 7, itemBoxCount: 1 } },
          celebrations: {
            tierUp: { from: 'BEGINNER', to: 'REGULAR', tierTitle: '강서구 단골' },
            backgroundUnlocked: null,
            achievements: [],
          },
          nextReward: {
            achievementId: 10,
            name: '한 시즌 30곳 정복',
            conditionType: 'SEASON_CONQUEST',
            current: 8,
            target: 30,
            remaining: 22,
            rewardPoint: 300,
            rewardItems: [{ itemId: 28, code: 'CLUB_GOLD', name: '황금 방망이' }],
          },
        });
      },
      'GET /reviews/:id': ok(review({ isMine: true })),
      'GET /review-aspects': ok({
        items: [
          { aspectId: 1, code: 'TASTE', name: '맛' },
          { aspectId: 7, code: 'WAIT', name: '대기시간' },
        ],
      }),
      'POST /visits/:id/review': ok({
        review: review(),
        rewards: { point: 50, levelUp: null },
        achievements: [],
      }),
      'GET /points/me': ok({ pointBalance: 1330, monthEarned: 300, monthSpent: 0 }),
    });
    const { router } = renderRoute('/visits/31/rating');

    expect(await screen.findByText('음식 맛은 어땠나요?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이 별점으로 정복하기' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '4.5점' }));
    expect(screen.getByText('4.5 · 기다릴 가치가 있는 곳')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '맛 기준표 보기 ›' }));
    expect(
      within(screen.getByRole('dialog', { name: '먹장깨기 별점 기준' })).getByText(
        '2.5↑ 다시 갈 의향 · 2.0↓ 식당의 문제 · 취향 차이는 2.5까지',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '확인했어요' }));
    fireEvent.click(screen.getByRole('button', { name: '이 별점으로 정복하기' }));

    expect(await screen.findByText('새맛집, 정복 완료!')).toBeInTheDocument();
    expect(server.calls('POST /visits/:id/rating')[0].body).toEqual({ overallScore: 4.5 });
    expect(screen.getByText('강서구 8위 → 7위 · 미식가까지 12곳')).toBeInTheDocument();
    const next = screen.getByRole('region', { name: '다음 정복 보상' });
    expect(within(next).getByText('황금 방망이')).toBeInTheDocument();
    expect(within(next).getByText('22곳만 더 정복하면 내 것이 돼요!')).toBeInTheDocument();
    expect(within(next).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '8');
    expect(within(next).getByText('한 시즌에 정복 8곳')).toBeInTheDocument();
    expect(within(next).getByText('30곳 달성 시 해금')).toBeInTheDocument();
    expect(screen.getByText('강서구 단골이 됐어요')).toBeInTheDocument();
    expect(screen.getByText('먹깨비 Lv.6 → Lv.7')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '세부평가 남기고 포인트 쌓기' }));

    expect(await screen.findByText('맛 말고 다른 점도 알려주세요')).toBeInTheDocument();
    expect(screen.getByText('새맛집 · 가양동 한식 · 맛 4.5')).toBeInTheDocument();
    // 세부 별점을 일부만 고르면 등록할 수 없다
    fireEvent.click(
      within(screen.getByRole('slider', { name: '청결 별점' })).getByRole('button', {
        name: '4점',
      }),
    );
    expect(screen.getByText('세부 별점은 네 항목을 모두 골라 주세요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '등록하고 포인트 적립' })).toBeDisabled();
    for (const label of ['양 별점', '서비스 별점', '가격 만족도 별점']) {
      fireEvent.click(
        within(screen.getByRole('slider', { name: label })).getByRole('button', { name: '5점' }),
      );
    }
    // 점수마다 설명이 별 아래에 나온다
    expect(screen.getByText('전체적으로 깔끔해서 기분 좋았어요')).toBeInTheDocument();
    expect(screen.getByText('둘이 나눠 먹어도 될 만큼 푸짐했어요')).toBeInTheDocument();
    // 좋았던 점 줄 · 아쉬웠던 점 줄에서 각각 고른다 (한 항목은 둘 중 하나: 다른 줄에서 누르면 옮긴다)
    const good = within(screen.getByRole('group', { name: '좋았던 점' }));
    const bad = within(screen.getByRole('group', { name: '아쉬웠던 점' }));
    fireEvent.click(good.getByRole('button', { name: '맛' }));
    fireEvent.click(good.getByRole('button', { name: '대기시간' }));
    fireEvent.click(bad.getByRole('button', { name: '대기시간' }));
    expect(good.getByRole('button', { name: '맛' })).toHaveAttribute('aria-pressed', 'true');
    expect(good.getByRole('button', { name: '대기시간' })).toHaveAttribute('aria-pressed', 'false');
    expect(bad.getByRole('button', { name: '대기시간' })).toHaveAttribute('aria-pressed', 'true');
    // 세부 리뷰는 20자 이상 꼭 써야 한다
    fireEvent.change(screen.getByRole('textbox', { name: '세부 리뷰' }), {
      target: { value: '국물이 진하고 양이 넉넉했어요.' },
    });
    expect(screen.getByText('17 / 300')).toBeInTheDocument();
    expect(screen.getByText('세부 리뷰를 20자 이상 써 주세요 (지금 17자)')).toBeInTheDocument();
    expect(screen.getByText('20자 이상 써 주세요 · 3자 더')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '등록하고 포인트 적립' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: '세부 리뷰' }), {
      target: { value: '국물이 진하고 양이 넉넉했어요. 또 올게요' },
    });
    expect(screen.getByText('사진은 선택이에요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '등록하고 포인트 적립' }));

    expect(await screen.findByText('먹포인트 +50P 받았어요!')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/visits/31/reward');
    expect(server.calls('POST /visits/:id/review')[0].body).toEqual({
      detailScores: { cleanliness: 4, portion: 5, service: 5, price: 5 },
      aspects: [
        { aspectId: 1, polarity: 'G' },
        { aspectId: 7, polarity: 'B' },
      ],
      content: '국물이 진하고 양이 넉넉했어요. 또 올게요',
    });
    expect(await screen.findByText('1,280P → 1,330P')).toBeInTheDocument();
  });
});

describe('리뷰', () => {
  it('가게 리뷰 목록에서 도움돼요를 누르고 다시 누르면 취소한다', async () => {
    const server = mockApi({
      'GET /restaurants/:id': fail(500, 'X'),
      'GET /restaurants/:id/reviews': ok({
        items: [
          review({
            detailScores: { cleanliness: 4, portion: 5, service: 5, price: 4 },
            content: '정식이 든든해요.',
          }),
          review({
            reviewId: 51,
            author: { ...review().author, userId: 3, nickname: '여행탐험가', isLocal: false },
          }),
        ],
        page: 1,
        size: 10,
        totalCount: 2,
        hasNext: false,
      }),
      'PUT /reviews/:id/reaction': ok({ reviewId: 50, myReaction: 'HELPFUL', helpfulCount: 13 }),
      'DELETE /reviews/:id/reaction': ok({ reviewId: 50, myReaction: null, helpfulCount: 12 }),
    });
    renderRoute('/restaurants/7/reviews');

    const card = await screen.findByRole('article', { name: '동네탐험가의 리뷰' });
    expect(card).toHaveTextContent('청결 4 · 양 5 · 서비스 5 · 가격 4');
    expect(card).toHaveTextContent('재방문 의사 있음');
    // 로컬인지 외부 방문인지는 닉네임(프로필) 옆에
    const nameRow = within(card).getByRole('link', { name: '동네탐험가' }).parentElement!;
    expect(nameRow).toHaveTextContent('동네탐험가로컬');
    const visitor = screen.getByRole('article', { name: '여행탐험가의 리뷰' });
    expect(
      within(visitor).getByRole('link', { name: '여행탐험가' }).parentElement,
    ).toHaveTextContent('여행탐험가외부 방문');
    fireEvent.click(within(card).getByRole('button', { name: '도움돼요 12' }));
    expect(await within(card).findByRole('button', { name: '도움돼요 13' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(server.calls('PUT /reviews/:id/reaction')[0].body).toEqual({ type: 'HELPFUL' });
    fireEvent.click(within(card).getByRole('button', { name: '도움돼요 13' }));
    expect(await within(card).findByRole('button', { name: '도움돼요 12' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.change(screen.getByRole('combobox', { name: '정렬' }), {
      target: { value: 'SCORE_LOW' },
    });
    await waitFor(() =>
      expect(server.calls('GET /restaurants/:id/reviews').at(-1)?.query.get('sort')).toBe(
        'SCORE_LOW',
      ),
    );

    // 재방문 의사 있음 = 맛 별점 2.5 이상만
    fireEvent.click(screen.getByRole('radio', { name: '재방문 의사 있음' }));
    await waitFor(() =>
      expect(server.calls('GET /restaurants/:id/reviews').at(-1)?.query.get('revisitOnly')).toBe(
        'true',
      ),
    );
  });

  it('내 리뷰를 고치면 바뀐 별점과 사진을 보내고, 삭제하면 세부평가만 지운다', async () => {
    const mine = review({
      isMine: true,
      detailScores: { cleanliness: 4, portion: 4, service: 5, price: 4 },
      content: '맛있어요',
      imageUrls: ['https://img.test/review/1/a.jpg'],
      imageCount: 1,
    });
    const server = mockApi({
      'GET /reviews/:id': ok(mine),
      'GET /review-aspects': ok({ items: [] }),
      'PATCH /reviews/:id': ok({ review: mine, rewards: { point: 0, levelUp: null } }),
      'DELETE /reviews/:id': ok({ reviewId: 50, overallScore: 4.5, detailDeleted: true }),
    });
    const { router } = renderRoute('/reviews/50/edit');

    fireEvent.click(
      within(await screen.findByRole('slider', { name: '맛 별점' })).getByRole('button', {
        name: '3.5점',
      }),
    );
    // 예전 리뷰라 글이 20자가 안 되면 늘려야 고칠 수 있다
    expect(screen.getByText('세부 리뷰를 20자 이상 써 주세요 (지금 4자)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '수정 완료' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: '세부 리뷰' }), {
      target: { value: '맛있어요. 다시 가도 국물이 진하고 좋았어요' },
    });
    fireEvent.click(screen.getByRole('button', { name: '수정 완료' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/reviews/50'));
    expect(server.calls('PATCH /reviews/:id')[0].body).toEqual({
      overallScore: 3.5,
      detailScores: { cleanliness: 4, portion: 4, service: 5, price: 4 },
      aspects: [],
      content: '맛있어요. 다시 가도 국물이 진하고 좋았어요',
    });

    await router.navigate('/reviews/50/edit');
    fireEvent.click(await screen.findByRole('button', { name: '사진 1 빼기' }));
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog', { name: '리뷰를 삭제할까요?' })).getByRole('button', {
        name: '삭제',
      }),
    );
    await waitFor(() => expect(server.calls('DELETE /reviews/:id')).toHaveLength(1));
  });
});

describe('내 취향 설정', () => {
  it('보통·중요·아주 중요를 고르면 비중을 바로 보여 주고 저장한다', async () => {
    const server = mockApi({
      'GET /users/me/taste-weights': ok({
        items: ['taste', 'cleanliness', 'portion', 'service', 'price'].map((key) => ({
          key,
          level: 'NORMAL',
          weightPercent: 20,
        })),
      }),
      'PUT /users/me/taste-weights': ok({ items: [] }, '내 취향을 저장했어요.'),
    });
    renderRoute('/me/taste');
    const save = await screen.findByRole('button', { name: '저장하기' });
    expect(save).toBeDisabled();
    for (const [item, level] of [
      ['맛', '아주 중요'],
      ['청결', '아주 중요'],
      ['가격', '중요'],
    ]) {
      fireEvent.click(
        within(screen.getByRole('radiogroup', { name: `${item} 중요도` })).getByRole('radio', {
          name: level,
        }),
      );
    }
    expect(
      screen.getByText('맛 30% · 청결 30% · 가격 20% · 양 10% · 서비스 10%'),
    ).toBeInTheDocument();
    expect(screen.getByText('예) 새맛집 — 맛 별점 4.4 → 내 종합 4.3')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(server.calls('PUT /users/me/taste-weights')).toHaveLength(1));
    expect(server.calls('PUT /users/me/taste-weights')[0].body).toEqual({
      taste: 'VERY',
      cleanliness: 'VERY',
      portion: 'NORMAL',
      service: 'NORMAL',
      price: 'IMPORTANT',
    });
  });
});
