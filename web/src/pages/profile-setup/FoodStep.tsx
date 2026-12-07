import { Button } from '../../components/Button';
import { Screen } from '../../components/Screen';
import { FoodPicker } from '../../components/FoodPicker';
import { StepHeader } from './StepHeader';
import styles from './ProfileSetup.module.css';

type Props = {
  categoryIds: number[];
  onChange: (categoryIds: number[]) => void;
  onNext: () => void;
};

/** S-05-1 좋아하는 음식 (여러 개 고르기, 첫 추천 맛집에 반영) */
export function FoodStep({ categoryIds, onChange, onNext }: Props) {
  return (
    <Screen
      footer={
        <Button onClick={onNext} disabled={categoryIds.length === 0}>
          다음
        </Button>
      }
    >
      <StepHeader
        step={2}
        name="좋아하는 음식"
        title={'좋아하는 음식을\n골라 주세요'}
        description="여러 개 골라도 돼요 · 추천 맛집과 퀘스트에 반영돼요"
      />
      <div className={styles.content}>
        <FoodPicker value={categoryIds} onChange={onChange} />
      </div>
    </Screen>
  );
}
