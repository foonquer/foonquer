import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RestaurantDetail } from '../api/restaurants';
import { OnSiteMap } from '../pages/visit/OnSiteMap';

// 카카오 지도 키가 있는 것으로 두고, SDK는 아래 가짜로 대신한다
vi.mock('../lib/config', () => ({ API_BASE_URL: '', API_PREFIX: '/api/v1', KAKAO_MAP_KEY: 'k' }));

const SHOP = { lat: 37.5052, lng: 126.9571 };

function fakeKakao() {
  const seen = {
    circles: [] as { center: number[]; radius: number }[],
    overlays: [] as { position: number[]; content: HTMLElement }[],
    fits: [] as number[][][],
  };
  class LatLng {
    lat: number;
    lng: number;
    constructor(lat: number, lng: number) {
      this.lat = lat;
      this.lng = lng;
    }
    getLat = () => this.lat;
    getLng = () => this.lng;
  }
  class LatLngBounds {
    points: number[][] = [];
    extend(p: LatLng) {
      this.points.push([p.lat, p.lng]);
    }
  }
  class FakeMap {
    setBounds(b: LatLngBounds) {
      seen.fits.push(b.points);
    }
  }
  class Circle {
    constructor(o: { center: LatLng; radius: number }) {
      seen.circles.push({ center: [o.center.lat, o.center.lng], radius: o.radius });
    }
    setMap() {}
  }
  class CustomOverlay {
    constructor(o: { position: LatLng; content: HTMLElement }) {
      seen.overlays.push({ position: [o.position.lat, o.position.lng], content: o.content });
    }
    setMap() {}
  }
  window.kakao = {
    maps: {
      LatLng,
      LatLngBounds,
      Map: FakeMap,
      Circle,
      CustomOverlay,
      event: { addListener() {}, removeListener() {} },
      load: (done: () => void) => done(),
    } as unknown as NonNullable<Window['kakao']>['maps'],
  };
  return seen;
}

describe('현장인증 위치 확인 지도', () => {
  it('카카오 지도에 가게 핀·인증 범위 원·내 위치를 놓고, 원이 다 보이게 맞춘다', async () => {
    const seen = fakeKakao();
    const me = { lat: SHOP.lat + 0.00005, lng: SHOP.lng };
    render(
      <OnSiteMap
        r={
          {
            ...SHOP,
            name: '우동키노야 중앙대점',
            my: { conquestState: 'NOT_CONQUERED' },
          } as RestaurantDetail
        }
        me={me}
        allowedM={100}
      />,
    );

    await waitFor(() => expect(seen.circles).toHaveLength(1));
    expect(seen.circles[0]).toEqual({ center: [SHOP.lat, SHOP.lng], radius: 100 });
    const [shop, mine] = seen.overlays;
    expect(shop.position).toEqual([SHOP.lat, SHOP.lng]);
    expect(shop.content).toHaveTextContent('우동키노야 중앙대점');
    expect(mine.position).toEqual([me.lat, me.lng]);
    expect(mine.content).toHaveTextContent('내 위치');
    // 원의 위·아래·오른쪽·왼쪽 끝(약 100m)과 내 위치
    const points = seen.fits[0];
    expect(points).toHaveLength(5);
    expect((points[0][0] - SHOP.lat) * 110_540).toBeCloseTo(100, 0);
    expect(points[4]).toEqual([me.lat, me.lng]);
  });
});
