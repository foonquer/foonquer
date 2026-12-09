import { z } from 'zod';
import { env } from '../../config/env';
import { readObjectHead } from '../../lib/storage';
import { UPLOAD_MAX_BYTES, UPLOAD_PURPOSES } from '../upload/upload-purpose';

// 현장 인증 음식 사진 확인 (Gemini, 2026-12-09).
// 1) 사진에 음식이나 식사 장면이 보이는지, 2) 무슨 음식인지 알아보고 3) 그 가게 종류(한식·중식…)에서 나올 만한 음식인지.
// 가게 메뉴 데이터는 없어서 가게 종류로만 본다. 한식집 돈가스처럼 겹치는 메뉴가 많아서 "분명히 안 맞을 때"만 막는다.
// 키가 없거나 Gemini가 잠깐 안 될 때는 막지 않는다(위치 확인 + 대기 시간 + EXIF로 이미 거른다).
// https://ai.google.dev/gemini-api/docs/image-understanding

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** 가게 종류를 보지 않는 카테고리 (기타 = 술집·뷔페·퓨전 등 무엇이든 나올 수 있다) */
const ANY_FOOD_CATEGORY = '기타';

export type FoodPhotoShop = {
  name: string;
  categoryName: string | null;
  categoryDetail: string | null;
};

const kindOf = (shop: FoodPhotoShop | null) =>
  shop?.categoryName && shop.categoryName !== ANY_FOOD_CATEGORY
    ? `${shop.categoryName}${shop.categoryDetail ? ` (${shop.categoryDetail})` : ''}`
    : null;

function promptFor(shop: FoodPhotoShop | null) {
  const kind = kindOf(shop);
  return [
    '너는 맛집 방문 인증 앱의 사진 검수 도우미다. 가게에서 찍은 음식 인증 사진 한 장을 본다.',
    'isFood = true: 음식·음료·디저트가 보이는 사진, 식탁 위 식사 장면, 먹는 중이거나 다 먹은 그릇·접시가 보이는 사진.',
    'isFood = false: 음식이 전혀 없는 사진 — 사람·셀카만, 풍경·건물·간판만, 메뉴판·영수증·화면 캡처, 물건, 동물, 빈 책상, 까만 화면 등.',
    '애매하면(음식이 작게라도 분명히 보이면) isFood = true.',
    'dish에는 사진 속 대표 음식 이름을 한국어로 짧게 쓴다 (예: 김치찌개, 짜장면, 아메리카노). 음식이 없거나 모르겠으면 null.',
    kind
      ? `가게: "${shop?.name}" · 가게 종류: ${kind}. categoryFit은 이 종류의 가게에서 이 음식이 나올 만한지다.`
      : '가게 종류는 정해지지 않았다. categoryFit은 항상 FITS.',
    'categoryFit = FITS: 이 종류 가게에서 흔히 파는 음식, 또는 음료·반찬·디저트처럼 어느 가게에서나 나올 수 있는 것.',
    'categoryFit = UNSURE: 잘 모르겠거나 이 종류 가게에서 가끔 파는 메뉴 (예: 한식집의 돈가스, 분식집의 김치찌개). 애매하면 UNSURE.',
    'categoryFit = MISMATCH: 이 종류 가게에서 나올 수 없다는 것이 분명할 때만 (예: 치킨집에서 초밥, 카페에서 삼겹살 구이, 중식집에서 피자).',
    'reason에는 판단 근거를 한국어 한 문장으로 쓴다.',
  ].join('\n');
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    isFood: { type: 'BOOLEAN' },
    dish: { type: 'STRING', nullable: true },
    categoryFit: { type: 'STRING', enum: ['FITS', 'UNSURE', 'MISMATCH'] },
    reason: { type: 'STRING' },
  },
  required: ['isFood', 'dish', 'categoryFit', 'reason'],
};

const answerSchema = z.object({
  isFood: z.boolean(),
  dish: z
    .string()
    .nullable()
    .transform((v) => v?.trim().slice(0, 30) || null),
  categoryFit: z.enum(['FITS', 'UNSURE', 'MISMATCH']),
  reason: z.string(),
});

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

/**
 * FOOD 통과 / NOT_FOOD 음식 아님 / WRONG_FOOD 이 가게 종류 음식이 분명히 아님 / SKIPPED 확인하지 못함(키 없음·호출 실패).
 * dish는 AI가 본 음식 이름 (있을 때)
 */
export type FoodPhotoCheck = {
  verdict: 'FOOD' | 'NOT_FOOD' | 'WRONG_FOOD' | 'SKIPPED';
  dish: string | null;
  /** 이 가게 종류에서 흔히 파는 음식이라고 본 경우 (categoryFit = FITS) */
  fitsCategory: boolean;
};

const skipped: FoodPhotoCheck = { verdict: 'SKIPPED', dish: null, fitsCategory: false };

type GenerateResponse = { candidates?: { content?: { parts?: { text?: string }[] } }[] };

/** 현장 사진(SITE_PHOTO key)을 가게 종류와 함께 확인한다. 테스트에서는 fetch와 storage를 바꿔 끼운다 */
export async function checkFoodPhoto(
  key: string,
  shop: FoodPhotoShop | null = null,
): Promise<FoodPhotoCheck> {
  if (!env.GEMINI_API_KEY) return skipped;
  const mime = MIME[key.split('.').pop() as keyof typeof MIME];
  if (!mime) return skipped;
  try {
    const image = await readObjectHead(key, UPLOAD_MAX_BYTES, UPLOAD_PURPOSES.SITE_PHOTO.bucket);
    if (!image || image.length === 0) return skipped;
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { inline_data: { mime_type: mime, data: image.toString('base64') } },
              { text: promptFor(shop) },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.error(`Gemini 음식 사진 확인 실패: ${res.status}`);
      return skipped;
    }
    const body = (await res.json()) as GenerateResponse;
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text;
    const answer = answerSchema.safeParse(text ? JSON.parse(text) : null);
    if (!answer.success) {
      console.error('Gemini 음식 사진 확인 응답을 읽지 못했어요');
      return skipped;
    }
    const { isFood, dish, categoryFit, reason } = answer.data;
    if (!isFood) {
      console.info(`음식 아님 ${key}: ${reason}`);
      return { verdict: 'NOT_FOOD', dish: null, fitsCategory: false };
    }
    if (categoryFit === 'MISMATCH' && kindOf(shop)) {
      console.info(`가게 종류와 다른 음식 ${key} (${shop?.categoryName}, ${dish}): ${reason}`);
      return { verdict: 'WRONG_FOOD', dish, fitsCategory: false };
    }
    return { verdict: 'FOOD', dish, fitsCategory: categoryFit === 'FITS' };
  } catch (err) {
    console.error('Gemini 음식 사진 확인 호출 실패', err);
    return skipped;
  }
}

// ── 가게 메뉴 확인 (Gemini + 구글 검색, 2026-12-09) ─────────────────────────────
// 사진에서 본 음식이 이 가게 메뉴에 있는지 구글 검색으로 찾아본다. "메뉴 확인됨"을 보여 주는 데만 쓰고 막는 데는 쓰지 않는다
// (작은 가게는 메뉴가 안 나오고, 동명 가게·오래된 메뉴로 틀릴 수 있어서). 검색 결과는 저장하지 않는다.
// https://ai.google.dev/gemini-api/docs/google-search

export type MenuShop = { name: string; roadAddress: string | null; regionName: string | null };

const menuAnswerSchema = z.object({
  menuFound: z.boolean(),
  dishOnMenu: z.enum(['YES', 'NO', 'UNKNOWN']),
});

/** 답 글에서 첫 JSON 객체를 꺼낸다 (검색 도구를 켜면 JSON 스키마를 같이 못 써서 글로 받는다) */
function firstJson(text: string | undefined): unknown {
  const match = text?.match(/\{[\s\S]*?\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

/** 이 가게 메뉴에 dish가 있다고 검색으로 확인되면 true. 못 찾았거나 모르겠거나 실패하면 false */
export async function isDishOnMenu(shop: MenuShop, dish: string): Promise<boolean> {
  if (!env.GEMINI_API_KEY) return false;
  const where = shop.roadAddress ?? shop.regionName ?? '서울';
  const prompt = [
    `구글 검색으로 이 음식점의 메뉴를 찾아라. 가게: "${shop.name}", 주소: ${where}.`,
    `손님이 이 가게에서 찍은 음식 사진에는 "${dish}"가 보인다. 이 음식이 이 가게 메뉴에 있는지 판단한다.`,
    '같은 이름의 다른 지점·다른 가게 정보밖에 없으면 menuFound는 false.',
    '이름이 조금 달라도 같은 음식이면(예: 김치찌개 ↔ 김치찌개 정식, 짜장면 ↔ 간짜장) YES.',
    '메뉴를 찾았는데 그 음식이 분명히 없으면 NO, 모르겠으면 UNKNOWN.',
    '답은 다른 말 없이 JSON 한 줄로만: {"menuFound": true 또는 false, "dishOnMenu": "YES" 또는 "NO" 또는 "UNKNOWN"}',
  ].join('\n');
  try {
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
      }),
      // 인증을 오래 붙잡지 않는다 (넘으면 메뉴 확인 없이 인증)
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`Gemini 메뉴 확인 실패: ${res.status}`);
      return false;
    }
    const body = (await res.json()) as GenerateResponse;
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    const answer = menuAnswerSchema.safeParse(firstJson(text));
    return answer.success && answer.data.menuFound && answer.data.dishOnMenu === 'YES';
  } catch (err) {
    console.error('Gemini 메뉴 확인 호출 실패', err);
    return false;
  }
}
