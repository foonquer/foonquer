import { useEffect, useRef, useState } from 'react';
import type { RestaurantDetail } from '../../api/restaurants';
import pinConquered from '../../assets/illust/pin-conquered.svg';
import pinUnconquered from '../../assets/illust/pin-unconquered.svg';
import { KAKAO_MAP_KEY } from '../../lib/config';
import type { Coords } from '../../lib/geolocation';
import { loadKakaoMaps, type KakaoMaps } from '../../lib/kakaoMaps';
import styles from './Visit.module.css';

type Props = { r: RestaurantDetail; me: Coords; allowedM: number };

/**
 * 현장인증 위치 확인 지도: 카카오 지도 위에 가게 핀·인증 범위 원·내 위치.
 * 카카오 지도 키가 없거나 불러오지 못하면 그림 지도로 보여 준다
 */
export function OnSiteMap(props: Props) {
  const [maps, setMaps] = useState<KakaoMaps | 'failed' | null>(KAKAO_MAP_KEY ? null : 'failed');
  useEffect(() => {
    if (!KAKAO_MAP_KEY) return;
    let alive = true;
    loadKakaoMaps(KAKAO_MAP_KEY).then(
      (m) => alive && setMaps(m),
      () => alive && setMaps('failed'),
    );
    return () => {
      alive = false;
    };
  }, []);
  if (maps === 'failed') return <DrawnMap {...props} />;
  return <KakaoNearMap {...props} maps={maps} />;
}

/** 위도·경도 1도가 몇 m인지 (가까운 거리라 평면으로 본다) */
const M_PER_LAT = 110_540;
const mPerLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

function KakaoNearMap({ r, me, allowedM, maps }: Props & { maps: KakaoMaps | null }) {
  const box = useRef<HTMLDivElement>(null);
  const conquered = r.my.conquestState === 'CONQUERED';
  useEffect(() => {
    const el = box.current;
    if (!maps || !el) return;
    const shop = new maps.LatLng(r.lat, r.lng);
    const map = new maps.Map(el, { center: shop, level: 3 });
    const circle = new maps.Circle({
      center: shop,
      radius: allowedM,
      strokeWeight: 1.5,
      strokeColor: '#59a864',
      strokeOpacity: 0.9,
      fillColor: '#59a864',
      fillOpacity: 0.2,
    });
    circle.setMap(map);

    // 가게: 이름표 + 핀 (핀 끝이 가게 자리), 내 위치: 점 + 아래 "내 위치" (가까워도 이름이 겹치지 않게 위아래로)
    const shopEl = document.createElement('span');
    shopEl.className = styles.kakaoShop;
    const name = document.createElement('span');
    name.className = styles.kakaoShopName;
    name.textContent = r.name;
    const pin = document.createElement('img');
    pin.src = conquered ? pinConquered : pinUnconquered;
    pin.alt = '';
    pin.className = styles.kakaoShopPin;
    shopEl.append(name, pin);
    const meEl = document.createElement('span');
    meEl.className = styles.kakaoMe;
    meEl.textContent = '내 위치';
    const overlays = [
      new maps.CustomOverlay({ position: shop, content: shopEl, yAnchor: 1, zIndex: 1 }),
      new maps.CustomOverlay({
        position: new maps.LatLng(me.lat, me.lng),
        content: meEl,
        yAnchor: 0,
        zIndex: 2,
      }),
    ];
    overlays.forEach((o) => o.setMap(map));

    // 인증 범위 원과 내 위치가 다 보이게
    const dLat = allowedM / M_PER_LAT;
    const dLng = allowedM / mPerLng(r.lat);
    const bounds = new maps.LatLngBounds();
    [
      [r.lat + dLat, r.lng],
      [r.lat - dLat, r.lng],
      [r.lat, r.lng + dLng],
      [r.lat, r.lng - dLng],
      [me.lat, me.lng],
    ].forEach(([lat, lng]) => bounds.extend(new maps.LatLng(lat, lng)));
    map.setBounds(bounds, 28, 16, 16, 16);

    return () => {
      circle.setMap(null);
      overlays.forEach((o) => o.setMap(null));
      el.replaceChildren();
    };
  }, [maps, r.lat, r.lng, r.name, conquered, me.lat, me.lng, allowedM]);
  return (
    <div
      ref={box}
      className={styles.kakaoMap}
      aria-hidden="true"
      aria-busy={maps === null || undefined}
    />
  );
}

/** 그림 지도: 매장 반경(인증 범위) 안의 내 위치. 반경 원 지름 120px = allowedM × 2 */
function DrawnMap({ r, me, allowedM }: Props) {
  const scale = 60 / allowedM;
  const dx = (me.lng - r.lng) * mPerLng(r.lat) * scale;
  const dy = (r.lat - me.lat) * M_PER_LAT * scale;
  const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
  return (
    <div className={styles.map} aria-hidden="true">
      <span className={styles.radius} />
      <span className={styles.shopPin}>{r.name}</span>
      <span
        className={styles.me}
        style={{ left: `calc(50% + ${clamp(dx, 140)}px)`, top: `calc(50% + ${clamp(dy, 80)}px)` }}
      >
        내 위치
      </span>
      {KAKAO_MAP_KEY && (
        <span className={styles.mapNotice}>카카오 지도를 불러오지 못해 그림으로 보여 드려요</span>
      )}
    </div>
  );
}
