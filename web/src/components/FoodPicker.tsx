import check from '../assets/icons/check.svg';
import choice from './ChoiceGroup.module.css';

/** 음식 종류 12개 (서버 prisma/seed-data.ts의 category id 순서 = 칩 순서) */
const FOOD_CATEGORIES = [
  { categoryId: 1, name: '한식' },
  { categoryId: 2, name: '중식' },
  { categoryId: 3, name: '일식' },
  { categoryId: 4, name: '양식' },
  { categoryId: 5, name: '분식' },
  { categoryId: 6, name: '고깃집' },
  { categoryId: 7, name: '해산물' },
  { categoryId: 8, name: '치킨' },
  { categoryId: 9, name: '패스트푸드' },
  { categoryId: 10, name: '아시안' },
  { categoryId: 11, name: '카페·디저트' },
  { categoryId: 12, name: '기타' },
] as const;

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
