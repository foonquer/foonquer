/** 음식 종류 12개 (서버 prisma/seed-data.ts의 category id 순서 = 칩 순서) */
export const FOOD_CATEGORIES = [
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
