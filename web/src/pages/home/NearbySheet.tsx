import type { NearbyPlace } from '../../api/restaurants';
import { BottomSheet } from '../../components/BottomSheet';
import { MenuList } from '../../components/MenuList';
import styles from './NearbySheet.module.css';

type Props = {
  /** 누른 자리 근처 음식점 (가까운 순). null이면 닫힘 */
  places: NearbyPlace[] | null;
  onPick: (restaurantId: number) => void;
  /** 먹장깨기에 없는 가게를 누르면 가게 정보 제보로 */
  onRequest: (place: NearbyPlace) => void;
  onClose: () => void;
};

/** 지도를 누른 자리 근처 음식점 중에서 고르는 시트. 먹장깨기에 없는 가게는 회색으로, 누르면 정보를 알려 줄 수 있다 */
export function NearbySheet({ places, onPick, onRequest, onClose }: Props) {
  return (
    <BottomSheet open={places !== null} onClose={onClose} label="이 근처 음식점" dim="light">
      <h2 className={styles.title}>이 근처 음식점</h2>
      <MenuList
        label="이 근처 음식점"
        items={(places ?? []).map((place) =>
          place.restaurantId === null
            ? {
                label: place.name,
                value: '먹장깨기에 없어요 · 알려주기',
                muted: true,
                onClick: () => onRequest(place),
              }
            : {
                label: place.name,
                value: place.categoryName ?? undefined,
                onClick: () => onPick(place.restaurantId as number),
              },
        )}
      />
    </BottomSheet>
  );
}
