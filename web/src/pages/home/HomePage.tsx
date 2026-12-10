import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { getHomeSummary } from '../../api/home';
import { getCurrentQuests } from '../../api/quests';
import {
  getMapRestaurants,
  getNearbyPlaces,
  type Bounds,
  type MapRestaurant,
  type NearbyPlace,
} from '../../api/restaurants';
import { getMe } from '../../api/users';
import flagIcon from '../../assets/icons/flag.svg';
import gearIcon from '../../assets/icons/gear.svg';
import locateIcon from '../../assets/icons/locate.svg';
import searchIcon from '../../assets/icons/search.svg';
import { MapView } from '../../components/MapView';
import { MukkaebiAvatar } from '../../components/Mukkaebi';
import { MyLocationMarker } from '../../components/MyLocationMarker';
import { NotificationBell } from '../../components/NotificationBell';
import { RegionChip } from '../../components/RegionChip';
import { RegionSelectSheet } from '../../components/RegionSelectSheet';
import { EmptyState, Loading } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiError, errorMessage } from '../../lib/api';
import { metersBetween } from '../../lib/geo';
import type { Coords } from '../../lib/geolocation';
import { clearHomeRegion, SEOUL_CENTER, useHomeFollowMe, useViewRegion } from '../../lib/region';
import { useAsync } from '../../lib/useAsync';
import { useMyCoords } from '../../lib/useMyCoords';
import { useMyLook } from '../../lib/myLook';
import { geolocationGranted, useWatchedCoords } from '../../lib/useWatchedCoords';
import { wearingOf } from '../../lib/wearing';
import { NearbySheet } from './NearbySheet';
import { PendingOnSiteChip } from './PendingOnSiteChip';
import { PreviewSheet } from './PreviewSheet';
import { markQuestsSeen } from '../../lib/quest';
import type { RestaurantRequestState } from '../../lib/restaurantRequest';
import { QuestButton, QuestSheet } from './QuestSheet';
import styles from './HomePage.module.css';

/** 지도를 멈추고 이만큼 기다렸다가 가게를 다시 불러온다 (ms) */
const FETCH_DELAY_MS = 300;
/**
 * 지도를 누른 자리에서 가게를 찾는 반경 = 보이는 지도 가로의 8%.
 * 카카오는 가게 이름 글자를 장소 좌표에서 조금 떨어진 곳에 그리고, 목록에서 고르므로 넉넉하게 잡는다
 */
const TAP_RADIUS_RATIO = 0.08;
/** 반경 범위 (m). 서버 MAP-03은 10~100m를 받는다 */
const TAP_RADIUS_MIN_M = 30;
const TAP_RADIUS_MAX_M = 100;

/** 지금 보이는 지도에 맞춘 누르기 반경 (m). 아직 영역을 모르면 30m */
function tapRadius(bounds: Bounds | undefined) {
  if (!bounds) return 30;
  const lat = (bounds.swLat + bounds.neLat) / 2;
  const widthM = metersBetween({ lat, lng: bounds.swLng }, { lat, lng: bounds.neLng });
  return Math.min(
    TAP_RADIUS_MAX_M,
    Math.max(TAP_RADIUS_MIN_M, Math.round(widthM * TAP_RADIUS_RATIO)),
  );
}

/** 홈: 프로필 줄(HOME-01) + 음식점 검색 + 지도(MAP-01) + 가게 미리보기(MAP-02). 지도의 빈 곳을 누르면 그 자리 가게를 찾는다 */
/** 홈 지도가 보는 것: 내 위치('me') 또는 고른 동네 id */
type View = 'me' | number | undefined;

export function HomePage() {
  const toast = useToast();
  const me = useAsync(getMe, []);
  // 레벨·칭호 — 못 받아도 홈은 그대로 쓴다
  const summary = useAsync(getHomeSummary, []);
  // 다른 앱에 갔다가 돌아오면 안 읽은 알림 수·레벨을 다시 받는다 (reload 중에는 이전 값을 그대로 보여 준다)
  const reloadSummary = summary.reload;
  // 이번 주 맞춤 퀘스트 (피그마 Q1·Q2) — 못 받아도 홈은 그대로 쓴다
  const quests = useAsync(getCurrentQuests, []);
  const reloadQuests = quests.reload;
  // 퀘스트 완료 화면의 "남은 퀘스트 보기"로 오면 시트를 열어 둔다
  const location = useLocation();
  const [questOpen, setQuestOpen] = useState(
    () => (location.state as { openQuests?: boolean } | null)?.openQuests === true,
  );
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      reloadSummary();
      reloadQuests();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reloadSummary, reloadQuests]);
  const title = summary.data ? (summary.data.title ?? summary.data.rank.main?.tierTitle) : null;
  const { region, error: regionError, retry } = useViewRegion();
  /** 동네를 고르지 않았으면(처음 상태) 내 위치(내 먹깨비)를 가운데로 시작한다 */
  const followMe = useHomeFollowMe();
  /** 지금 지도가 무엇을 보고 있는지 — 이게 바뀌면 내 위치 버튼으로 옮긴 곳은 잊는다 */
  const view = followMe ? 'me' : region?.regionId;
  const { coords } = useMyCoords();
  const [pins, setPins] = useState<MapRestaurant[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** 지도를 누른 자리 근처 음식점 (고르는 시트). null이면 닫힘 */
  const [nearby, setNearby] = useState<NearbyPlace[] | null>(null);
  const [regionOpen, setRegionOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef<AbortController>(undefined);
  const tapRequest = useRef<AbortController>(undefined);
  /** 마지막으로 누른 자리 (가게 정보 제보 좌표) */
  const tapPoint = useRef<Coords | null>(null);
  const navigate = useNavigate();
  const viewBounds = useRef<Bounds>(undefined);

  // 내 위치 먹깨비: 권한을 이미 허용했으면 바로, 아니면 내 위치 버튼을 누르면 위치를 계속 받는다
  const [watching, setWatching] = useState(false);
  /** 내 위치로 옮기려고 첫 위치를 기다리는 중이면 그때 보던 것. quiet면 실패해도 알리지 않는다 */
  const wantFocus = useRef<{ view: View; quiet?: boolean } | null>(null);
  /** 내 위치로 옮긴 곳. 그 뒤 동네를 바꾸면 동네 중심으로 돌아간다 */
  const [focus, setFocus] = useState<{ coords: Coords; view: View; key: number } | null>(null);
  const focusOn = useCallback((coords: Coords, view: View) => {
    setFocus((f) => ({ coords, view, key: (f?.key ?? 0) + 1 }));
  }, []);
  const live = useWatchedCoords(watching, {
    onFix: (c) => {
      if (!wantFocus.current) return;
      focusOn(c, wantFocus.current.view);
      wantFocus.current = null;
    },
    onError: (error) => {
      // 권한을 막으면 브라우저가 감시를 멈추므로 꺼 둔다 → 허용한 뒤 버튼을 다시 누르면 새로 시작
      if (error === 'DENIED') setWatching(false);
      // 버튼을 눌렀을 때만 알린다 (자동으로 켠 경우는 조용히)
      const quiet = !wantFocus.current || wantFocus.current.quiet;
      wantFocus.current = null;
      if (quiet) return;
      toast(
        error === 'DENIED'
          ? '위치 권한이 꺼져 있어요. 주소창 왼쪽 자물쇠에서 위치를 허용해 주세요'
          : '지금 위치를 찾지 못했어요. 잠시 후 다시 시도해 주세요',
      );
    },
  });
  useEffect(() => {
    let alive = true;
    void geolocationGranted().then((granted) => alive && granted && setWatching(true));
    return () => {
      alive = false;
    };
  }, []);
  // 동네를 고르지 않았으면 내 위치를 가운데로 시작한다. 위치를 못 받으면 내 동네 중심 그대로
  const liveRef = useRef<Coords | null>(null);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);
  useEffect(() => {
    if (!followMe || !('geolocation' in navigator)) return;
    if (liveRef.current) {
      focusOn(liveRef.current, 'me');
      return;
    }
    wantFocus.current = { view: 'me', quiet: true };
    setWatching(true);
  }, [followMe, focusOn]);
  const locate = () => {
    if (!('geolocation' in navigator)) {
      toast('이 브라우저에서는 위치를 쓸 수 없어요');
      return;
    }
    if (live) {
      focusOn(live, view);
      return;
    }
    wantFocus.current = { view };
    setWatching(true);
  };

  const loadPins = useCallback(
    (bounds: Bounds) => {
      viewBounds.current = bounds;
      clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        try {
          // 홈 지도는 내가 찜한 곳·정복한 곳만 (다른 가게는 검색으로 찾는다)
          const result = await getMapRestaurants({ ...bounds, mineOnly: true }, controller.signal);
          setPins(result.items);
          setNotice(
            result.truncated
              ? '가게가 많아 일부만 보여요. 지도를 확대해 보세요'
              : result.items.length === 0
                ? '찜하거나 정복한 가게가 지도에 표시돼요'
                : null,
          );
        } catch (err) {
          if (controller.signal.aborted) return;
          if (err instanceof ApiError && err.code === 'MAP_BOUNDS_TOO_LARGE') {
            setPins([]);
            setNotice('지도를 더 확대해 주세요');
          } else {
            toast(errorMessage(err));
          }
        }
      }, FETCH_DELAY_MS);
    },
    [toast],
  );

  // 핀이 아닌 곳을 누르면 그 자리 근처 음식점(찜·정복 여부와 상관없이)을 띄워 고르게 한다. 1곳이면 바로 미리보기.
  // 카카오 지도에 그려진 가게 이름은 카카오 좌표에 있어서 서버가 카카오 음식점 기준으로 찾는다 (MAP-03)
  const findAt = useCallback(
    async (point: Coords) => {
      tapRequest.current?.abort();
      const controller = new AbortController();
      tapRequest.current = controller;
      try {
        const { items } = await getNearbyPlaces(
          { ...point, radiusM: tapRadius(viewBounds.current) },
          controller.signal,
        );
        // 응답이 이미 와 있던 이전 요청은 abort로 못 막으니 결과를 버린다
        if (controller.signal.aborted) return;
        const [only] = items;
        tapPoint.current = point;
        if (!only) toast('이 자리에서 가게를 찾지 못했어요');
        else if (only.restaurantId !== null && items.length === 1) setSelectedId(only.restaurantId);
        // 먹장깨기에 없는 가게 하나만 있어도 시트를 띄워 정보를 알려 줄 수 있게 한다
        else setNearby(items);
      } catch (err) {
        if (!controller.signal.aborted) toast(errorMessage(err));
      }
    },
    [toast],
  );

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      request.current?.abort();
      tapRequest.current?.abort();
    },
    [],
  );

  const closePreview = useCallback(() => setSelectedId(null), []);
  const closeNearby = useCallback(() => setNearby(null), []);
  const requestNearby = useCallback(
    (place: NearbyPlace) => {
      setNearby(null);
      const at = tapPoint.current;
      if (!at) return;
      navigate('/restaurants/request', {
        state: {
          name: place.name,
          kakaoPlaceId: place.kakaoPlaceId,
          lat: at.lat,
          lng: at.lng,
        } satisfies RestaurantRequestState,
      });
    },
    [navigate],
  );
  const pickNearby = useCallback((restaurantId: number) => {
    setNearby(null);
    setSelectedId(restaurantId);
  }, []);
  // 핀을 고르거나 지역 시트를 열면, 아직 오는 중인 지도 누르기 결과는 버린다
  const pickRestaurant = useCallback((restaurantId: number) => {
    tapRequest.current?.abort();
    setSelectedId(restaurantId);
  }, []);
  const openRegion = useCallback(() => {
    tapRequest.current?.abort();
    setRegionOpen(true);
  }, []);
  const regionCenter =
    region?.lat && region.lng ? { lat: region.lat, lng: region.lng } : SEOUL_CENTER;
  const focused = focus && focus.view === view ? focus : null;
  const center = focused?.coords ?? regionCenter;
  const myMukkaebi = useMyLook(summary.data?.mukkaebi);

  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <div className={styles.profileRow}>
          <MukkaebiAvatar
            size={54}
            stage={myMukkaebi?.stage}
            wearing={myMukkaebi ? wearingOf(myMukkaebi) : undefined}
            pending={!myMukkaebi && !summary.error}
          />
          <div className={styles.profileText}>
            {summary.data && <span className={styles.level}>LV.{summary.data.mukkaebi.level}</span>}
            <p className={styles.nameRow}>
              <span className={styles.nickname}>{me.data?.nickname ?? ''}</span>
              {title && <span className={styles.title}>{title}</span>}
            </p>
          </div>
          <NotificationBell
            unread={summary.data?.unreadNotificationCount ?? 0}
            className={styles.iconButton}
          />
          <Link to="/me/settings" className={styles.iconButton} aria-label="설정">
            <img src={gearIcon} alt="" width={24} height={23} />
          </Link>
        </div>
        <Link to="/search" state={{ focusSearch: true }} className={styles.search}>
          <img src={searchIcon} alt="" width={16} height={16} />
          음식점 검색
        </Link>
      </header>

      <section className={styles.mapArea} aria-label="동네 지도">
        {region ? (
          <MapView
            center={center}
            pins={pins}
            selectedId={selectedId}
            onPinClick={pickRestaurant}
            onMapClick={findAt}
            onBoundsChange={loadPins}
            recenterKey={focused?.key}
            me={
              live && {
                coords: live,
                marker: (
                  <MyLocationMarker
                    wearing={myMukkaebi ? wearingOf(myMukkaebi) : {}}
                    stage={myMukkaebi?.stage}
                  />
                ),
              }
            }
          />
        ) : regionError ? (
          <EmptyState title="내 동네를 불러오지 못했어요" onRetry={retry} />
        ) : (
          <Loading label="지도를 준비하는 중" />
        )}

        <div className={styles.overlayTop}>
          <RegionChip
            region={followMe ? null : region}
            emptyLabel={followMe ? '내 위치' : undefined}
            variant="map"
            onClick={openRegion}
          />
          <p className={styles.legend}>
            <span className={styles.legendConquered}>● 정복 완료</span>
            <span className={styles.legendUnconquered}>● 미정복</span>
          </p>
        </div>
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}

        {quests.data && (
          <QuestButton
            data={quests.data}
            onClick={() => {
              tapRequest.current?.abort();
              if (quests.data) markQuestsSeen(quests.data);
              setQuestOpen(true);
            }}
          />
        )}

        {region && (
          <button
            type="button"
            className={styles.locate}
            aria-label="내 위치로 이동"
            data-on={Boolean(live)}
            onClick={locate}
          >
            <img src={locateIcon} alt="" width={22} height={22} />
          </button>
        )}

        <PendingOnSiteChip />

        <Link to="/visits/new" className={styles.fab}>
          <img src={flagIcon} alt="" width={22} height={22} />
          정복하기
        </Link>
      </section>

      <NearbySheet
        places={nearby}
        onPick={pickNearby}
        onRequest={requestNearby}
        onClose={closeNearby}
      />
      <PreviewSheet restaurantId={selectedId} coords={live ?? coords} onClose={closePreview} />
      <RegionSelectSheet
        open={regionOpen}
        onClose={() => setRegionOpen(false)}
        onNone={clearHomeRegion}
      />
      {quests.data && (
        <QuestSheet data={quests.data} open={questOpen} onClose={() => setQuestOpen(false)} />
      )}
    </div>
  );
}
