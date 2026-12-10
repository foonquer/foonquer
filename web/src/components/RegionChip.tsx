import chevronDown from '../assets/icons/chevron-down.svg';
import locationIcon from '../assets/icons/location.svg';
import { regionLabel, type ViewRegion } from '../lib/region';
import styles from './RegionChip.module.css';

type Props = {
  region: ViewRegion | null;
  onClick: () => void;
  /** map: 지도 위 (그림자, 테두리 없음) / page: 검색·추천 화면 (테두리) */
  variant?: 'map' | 'page';
  /** 동네를 고르지 않았을 때 글자 (기본 "지역 고르기", 홈 지도는 "내 위치") */
  emptyLabel?: string;
};

/** "📍 강서구 · 가양동 ⌄" 지역 선택 버튼 */
export function RegionChip({
  region,
  onClick,
  variant = 'page',
  emptyLabel = '지역 고르기',
}: Props) {
  return (
    <button
      type="button"
      className={styles.chip}
      data-variant={variant}
      onClick={onClick}
      aria-label={`지역 바꾸기 (지금: ${region ? regionLabel(region) : emptyLabel})`}
    >
      <img src={locationIcon} alt="" width={12} height={15} />
      <span className={styles.label}>{region ? regionLabel(region) : emptyLabel}</span>
      <img src={chevronDown} alt="" width={9} height={5} />
    </button>
  );
}
