import type { DistancePref, ExplorePref } from '../api/users';
import type { RecoStyle } from '../lib/taste';
import { ChoiceGroup } from './ChoiceGroup';

const EXPLORE = [
  { value: 'NEW', label: '새로운 곳' },
  { value: 'BOTH', label: '반반' },
  { value: 'FAMILIAR', label: '가던 곳' },
] as const satisfies readonly { value: ExplorePref; label: string }[];

const DISTANCE = [
  { value: 'WALK', label: '걸어서 10분' },
  { value: 'DONG', label: '동네 안' },
  { value: 'GU', label: '구 전체' },
] as const satisfies readonly { value: DistancePref; label: string }[];

/** 추천 설문 두 문항: 새로운 곳 vs 가던 곳, 얼마나 멀리까지 (가입 S-05-3 · 내 정보 → 추천 설문) */
export function RecoStyleForm({
  value,
  onChange,
  size = 'lg',
}: {
  value: RecoStyle;
  onChange: (value: RecoStyle) => void;
  size?: 'lg' | 'sm';
}) {
  const height = size === 'lg' ? 52 : 46;
  return (
    <>
      <ChoiceGroup
        label="맛집은 주로"
        options={EXPLORE}
        value={value.explorePref}
        onChange={(explorePref) => onChange({ ...value, explorePref })}
        columns={3}
        height={height}
        size={size}
        withCheck={size === 'lg'}
      />
      <ChoiceGroup
        label="얼마나 멀리까지 가세요?"
        options={DISTANCE}
        value={value.distancePref}
        onChange={(distancePref) => onChange({ ...value, distancePref })}
        columns={3}
        height={height}
        size={size}
        withCheck={size === 'lg'}
      />
    </>
  );
}
