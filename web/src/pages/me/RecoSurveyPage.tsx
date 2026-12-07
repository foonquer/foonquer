import { useState } from 'react';
import { useNavigate } from 'react-router';
import { getRecoSurvey, saveRecoSurvey, type RecoSurvey } from '../../api/users';
import { AppHeader } from '../../components/AppHeader';
import { Button } from '../../components/Button';
import { FoodPicker } from '../../components/FoodPicker';
import { PageTitle } from '../../components/PageTitle';
import { RecoStyleForm } from '../../components/RecoStyleForm';
import { Screen } from '../../components/Screen';
import { EmptyState, Loading } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import styles from './TasteWeightsPage.module.css';

/** 추천 설문 /me/reco-survey (USER-11·12): 좋아하는 음식 · 새로운 곳 vs 가던 곳 · 얼마나 멀리까지 */
export function RecoSurveyPage() {
  const { data, error, reload } = useAsync(getRecoSurvey, []);
  if (!data) {
    return (
      <Screen>
        <AppHeader title="추천 설문" />
        {error ? <EmptyState title={errorMessage(error)} onRetry={reload} /> : <Loading />}
      </Screen>
    );
  }
  return <Form initial={data} />;
}

function Form({ initial }: { initial: RecoSurvey }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [foods, setFoods] = useState(initial.preferredCategories.map((c) => c.categoryId));
  const [style, setStyle] = useState({
    explorePref: initial.explorePref,
    distancePref: initial.distancePref,
  });
  const [saving, setSaving] = useState(false);
  const changed =
    foods.join() !== initial.preferredCategories.map((c) => c.categoryId).join() ||
    style.explorePref !== initial.explorePref ||
    style.distancePref !== initial.distancePref;

  const save = async () => {
    setSaving(true);
    try {
      const { message } = await saveRecoSurvey({ preferredCategoryIds: foods, ...style });
      toast({ message, check: true });
      navigate(-1);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen
      footer={
        <Button onClick={save} disabled={!changed || foods.length === 0 || saving}>
          저장하기
        </Button>
      }
    >
      <AppHeader title="추천 설문" />
      <div className={styles.content}>
        <PageTitle
          className={styles.title}
          title={'나에게 맞는 맛집을\n추천해 드릴게요'}
          description="처음에는 이 답으로 추천하고, 정복할수록 실제로 간 곳에 맞춰 바뀌어요."
        />
        <FoodPicker value={foods} onChange={setFoods} />
        <RecoStyleForm value={style} onChange={setStyle} size="sm" />
      </div>
    </Screen>
  );
}
