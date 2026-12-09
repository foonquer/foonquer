import check from '../assets/icons/check.svg';
import { FOOD_CATEGORIES } from '../lib/foodCategories';
import choice from './ChoiceGroup.module.css';

/** 좋아하는 음식 고르기 (여러 개, 가입 S-05-1 · 내 정보 → 추천 설문) */
export function FoodPicker({
  value,
  onChange,
}: {
  value: number[];
  onChange: (categoryIds: number[]) => void;
}) {
  const toggle = (id: number) =>
    onChange(
      value.includes(id)
        ? value.filter((c) => c !== id)
        : // 칩 순서대로 둔다
          FOOD_CATEGORIES.map((c) => c.categoryId).filter((c) => c === id || value.includes(c)),
    );

  return (
    <fieldset className={choice.group}>
      <legend className={choice.legend}>음식 종류 · 여러 개 선택</legend>
      <div className={choice.grid} style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {FOOD_CATEGORIES.map(({ categoryId, name }) => {
          const selected = value.includes(categoryId);
          return (
            <button
              key={categoryId}
              type="button"
              role="checkbox"
              aria-checked={selected}
              className={choice.option}
              style={{ height: 48 }}
              onClick={() => toggle(categoryId)}
            >
              {selected && <img src={check} alt="" width={18} height={18} />}
              {name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
