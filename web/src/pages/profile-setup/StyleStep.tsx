import { Button } from '../../components/Button';
import { RecoStyleForm } from '../../components/RecoStyleForm';
import { Screen } from '../../components/Screen';
import type { RecoStyle } from '../../lib/taste';
import { StepHeader } from './StepHeader';
import styles from './ProfileSetup.module.css';

type Props = {
  value: RecoStyle;
  onChange: (value: RecoStyle) => void;
  onNext: () => void;
};

/** S-05-3 맛집 다니는 스타일 (새로운 곳 vs 가던 곳, 얼마나 멀리까지) — 맞춤 퀘스트·추천에 반영 */
export function StyleStep({ value, onChange, onNext }: Props) {
  return (
    <Screen footer={<Button onClick={onNext}>다음</Button>}>
      <StepHeader
        step={2}
        name="맛집 스타일"
        title={'맛집은 어떻게\n다니세요?'}
        description="처음 추천은 이 답으로 하고, 앱을 쓸수록 기록에 맞춰 바뀌어요 · 내 정보에서 바꿀 수 있어요"
      />
      <div className={styles.content} data-gap="choices">
        <RecoStyleForm value={value} onChange={onChange} />
      </div>
    </Screen>
  );
}
